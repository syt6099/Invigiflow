'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID,randomBytes} = require('node:crypto');
const bcrypt = require('bcryptjs');
const DB = require('../db');
const {convert} = require('../legacy');
const {serve,skip} = require('./postgres');
const secret = () => randomBytes(20).toString('hex');

function browser(site) {
    let cookie = '', owner, received;
    const request = async (path,fields,status=200,extra={}) => {
        const res = await fetch(site.base()+'/api/'+path,{
            method:fields ? 'POST':'GET',headers:{'Content-Type':'application/json','X-Invigiflow':'2',
                'X-Workspace-Owner':owner || '',Cookie:cookie,...extra},
            body:fields && JSON.stringify(fields)
        });
        received = res.headers.get('set-cookie');
        if (received) cookie = received.split(';')[0];
        assert.equal(res.status,status,path);
        const data = await res.json();
        if (data.user) owner = data.user.id;
        return data;
    };
    return {request,get cookie(){return cookie;},get issued(){return received;}};
}

function sample(tid) {
    const exam = {id:randomUUID(),subject:'Science',studentCount:22,startTime:'2026-08-24 08:00',endTime:'2026-08-24 09:00'};
    return {name:'Past week',startDate:'2026-08-24',endDate:'2026-08-25',timezone:'UTC+8',exams:[exam],
        finalAllocations:{sections:[{...exam,originalId:exam.id}],assignments:{[exam.id]:[tid]}}};
}

test('Legacy IDs, CSV row numbers, incomplete rows and conflicting duties are handled explicitly',() => {
    const tid = randomUUID();
    const old = sample(tid);
    delete old.exams[0].id;
    const raw = {teachers:[{id:tid,name:'Staff',subjects:'["Math"]'}],weeks:[{id:randomUUID(),week_data:old}]};
    old.finalAllocations.sections = [{...old.exams[0]}];
    old.finalAllocations.assignments = {'0':[tid]};
    const copy = convert(raw);
    assert.equal(copy.weeks[0].allocation.final,true);
    assert.deepEqual(copy.teachers[0].subjects,['Math']);
    old.finalAllocations.assignments['0'] = [randomUUID()];
    const conflict = convert(raw);
    assert.ok(conflict.legacy.warnings.length);
    assert.equal(conflict.weeks[0].allocation,null);
    old.exams.push({startTime:'broken'});
    assert.equal(convert(raw).weeks[0].exams.length,1);
    assert.equal(old.exams.length,2);
});

test('Database TLS cannot be disabled by URL options',() => {
    const uri = new URL('postgresql://role@host.invalid/school');
    uri.searchParams.set('sslmode','disable');
    const ca = require('node:tls').rootCertificates[0].trim();
    const opts = DB.config({DATABASE_URL:uri.href,DATABASE_CA_CERT:ca.replaceAll('\n','\\n')});
    assert.equal(opts.ssl.rejectUnauthorized,true);
    assert.equal(opts.ssl.ca,ca);
    assert.equal(opts.connectionString,undefined);
    assert.throws(()=>DB.config({}));
});

test('Legacy bcrypt, first visit race, independent browsers, restart, logout and reset', {skip},async t => {
    let delivered;
    const site = await serve(t, async (email,code)=>{ delivered={email,code}; });
    const a = browser(site), b = browser(site);
    const uid = randomUUID(), tid = randomUUID(), wid = randomUUID();
    const db = site.pool;
    const email = uid+'@example.test', password = secret();
    const encoded = await bcrypt.hash(password,10);
    await db.query('INSERT INTO users(id,username,email,password_hash) VALUES ($1,$2,$3,$4)',[uid,'Test',email,encoded]);
    await db.query(`INSERT INTO teachers(id,user_id,name,subjects,years_at_school,teaching_hours)
        VALUES ($1,$2,'Example',$3,6,14.5)`,[tid,uid,JSON.stringify(['Math'])]);
    const raw = sample(tid);
    await db.query('INSERT INTO exam_weeks(id,user_id,week_data) VALUES ($1,$2,$3)',[wid,uid,raw]);
    const login = {email:email.toUpperCase(),password};
    await a.request('auth/login',{...login,password:secret()},401);
    await a.request('auth/signup',{...login,username:'Other'},409);
    await a.request('auth/login',login);
    assert.match(a.issued,/HttpOnly/);
    assert.match(a.issued,/SameSite=Lax/);
    await b.request('auth/login',login);
    assert.notEqual(a.cookie,b.cookie);
    const [one,two] = await Promise.all([a.request('workspace'),b.request('workspace')]);
    assert.deepEqual(one,two);
    assert.equal(one.state.weeks[0].id,wid);
    assert.equal(one.state.teachers[0].teachingHours,14.5);
    assert.equal(one.state.weeks[0].allocation.final,true);
    assert.deepEqual(Object.values(one.state.weeks[0].allocation.assignments),[[tid]]);
    assert.equal(one.state.legacy.warnings.length,0);
    const fields = {revision:0,teachers:[{name:'New staff'}]};
    await a.request('teachers',fields,409,{'X-Workspace-Owner':randomUUID()});
    await b.request('teachers',fields,403,{'sec-fetch-site':'cross-site'});
    const statuses = await Promise.all([a,b].map(async client => {
        const res = await fetch(site.base()+'/api/teachers',{method:'POST',
            headers:{'Content-Type':'application/json','X-Workspace-Owner':uid,'X-Invigiflow':'2',Cookie:client.cookie},
            body:JSON.stringify(fields)});
        return res.status;
    }));
    assert.deepEqual(statuses.sort(),[200,409]);
    await site.restart();
    const {state} = await b.request('workspace');
    assert.equal(state.revision,1);
    assert.equal(state.teachers.length,2);
    assert.equal(state.weeks[0].allocation.final,true);
    assert.deepEqual((await a.request('workspace')).state,state);
    const original = await a.request('original/'+uid);
    assert.equal(original.teachers.length,1);
    assert.deepEqual(original.weeks[0].week_data,raw);
    assert.equal((await db.query('SELECT password_hash FROM users WHERE id=$1',[uid])).rows[0].password_hash,encoded);
    const old = a.cookie;
    await a.request('auth/logout',{});
    await a.request('workspace',null,401,{Cookie:old});
    await a.request('auth/forgot-password',{email});
    assert.equal(delivered.email,email);
    const reset = {email,newPassword:secret(),code:delivered.code};
    await a.request('auth/reset-password',{...reset,code:'000000'},400);
    await a.request('auth/reset-password',reset);
    await a.request('auth/reset-password',reset,400);
    await b.request('workspace',null,401);
    await b.request('auth/login',login,401);
    await b.request('auth/login',{email,password:reset.newPassword});
    assert.deepEqual((await b.request('workspace')).state,state);
});
