const test = require('node:test');
const assert = require('node:assert/strict');
const {serve,skip} = require('./postgres');
const S = require('../../schedule');
const {randomBytes} = require('node:crypto');

test('HTTP saves persist, conflicts are atomic and accounts are independent', {skip}, async t => {
    const base = (await serve(t)).base();
    let token, revision = 0;
    async function api(route, method='GET', fields, status=200) {
        const res = await fetch(base + '/api/' + route, {
            method, headers:{'X-Invigiflow':'2',Cookie:token?.cookie || '', 'X-Workspace-Owner':token?.owner || '','Content-Type':'application/json'},
            body:fields && JSON.stringify({revision,...fields})
        });
        const payload = await res.json();
        assert.equal(res.status,status,route + ' returned ' + JSON.stringify(payload));
        if (payload.state) revision = payload.state.revision;
        if (route === 'auth/login') return {cookie:res.headers.get('set-cookie').split(';')[0],owner:payload.user.id};
        if (route === 'workspace' && payload.state) return payload.state;
        return payload;
    }
    async function signup(email) {
        const fields = {username:'Tester',email,password:randomBytes(18).toString('hex')};
        await api('auth/signup','POST',fields,201);
        return api('auth/login','POST',fields);
    }
    const health = await api('health');
    assert.equal(health.service,'invigiflow');
    assert.equal(health.apiVersion,2);
    await api('workspace','GET',undefined,401);
    token = await signup('one@example.org');
    const first = token;
    const settings = {name:'Mocks', startDate:'2026-12-14',endDate:'2026-12-25',timezone:'UTC+8'};
    const {result:id} = await api('exam-weeks','POST',settings);
    await api('exam-weeks','POST',{...settings,revision:0},409);
    const {state} = await api('teachers','POST',{teachers:[{name:'Jane',email:'jane@example.org'}]});
    const tid = state.teachers[0].id;
    state.cycle[0][0].periods = [{start:'08:00',end:'08:50'}];
    await api('timetable','PUT',{cycle:state.cycle,weekId:id,cycleIndex:0,align:true});
    const exams = ['Math','English'].map(subject => ({
        subject,studentCount:20,start:'2026-12-14T08:00',end:'2026-12-14T08:50'
    }));
    const {state:before} = await api('exam-weeks/'+id+'/exams','PUT',{exams});
    const [a,b] = S.sectionsFor(before.weeks[0],before.cycle);
    const save = assignments => ({examWeekId:id,assignments,final:true});
    await api('allocations','POST',save({[a.id]:[tid],[b.id]:[tid]}),400);
    await api('allocations','POST',save({[a.id]:[tid,tid],[b.id]:[]}),400);
    const assignments = {[a.id]:[],[b.id]:[tid]};
    await api('allocations','POST',save(assignments));
    const csv = 'Class code,year group,teacher email,period codes\nEcon,Y12,jane@example.org,1(MA)';
    const conflict = await api('classes','PUT',{csv},409);
    assert.equal(conflict.confirmRemoval,true);
    const restored = await api('workspace');
    assert.equal(restored.weeks.length,1);
    assert.deepEqual(restored.classes,[]);
    assert.equal(restored.weeks[0].allocation.final,true);
    assert.deepEqual(restored.weeks[0].allocation.assignments,assignments);
    await api('classes','PUT',{csv,acceptRemoval:true});
    await api('classes','PUT',{csv:csv + '\ninvalid'},400);
    assert.equal((await api('workspace')).classes[0].year,'Y12');
    const {state:after} = await api('classes','PUT',{csv:csv.replace('Y12','Y13')});
    assert.deepEqual(after.classes.map(r=>r.year),['Y13']);
    assert.deepEqual(after.weeks[0].allocation.assignments[b.id],[]);
    token = null;
    token = await signup('two@example.org');
    assert.deepEqual((await api('workspace')).weeks,[]);
    token = first;
    assert.equal((await api('workspace')).weeks[0].id,id);
    for (const url of ['/backend/data/users.json','/backend/server.js','/backend/.env','/.env']) {
        assert.equal((await fetch(base+url)).status,404);
    }
});

test('Root website is served without exposing repository files, and CORS is status-only', {skip}, async t => {
    const base = (await serve(t)).base();
    const headers = {Origin:'https://syt6099.github.io'};
    const health = await fetch(base+'/api/health',{headers});
    assert.equal(health.headers.get('access-control-allow-origin'),headers.Origin);
    assert.equal(health.headers.get('access-control-allow-credentials'),null);
    assert.equal((await health.json()).loginPage,'/login.html');
    const login = await fetch(base+'/api/auth/login',{method:'POST',headers:{...headers,
        'Content-Type':'application/json','X-Invigiflow':'2','Sec-Fetch-Site':'cross-site'},body:'{}'});
    assert.equal(login.status,403);
    assert.equal(login.headers.get('access-control-allow-origin'),null);
    const {readdirSync} = require('node:fs');
    const files = readdirSync(require('node:path').join(__dirname,'../..'));
    for (const file of files.filter(name=>/\.(js|html|svg|css)$/.test(name))) {
        const res = await fetch(base+'/'+file);
        assert.equal(res.status,200,file);
        await res.text();
    }
    for (const url of ['/backend/db.js','/backend/tests/fixture.sql','/.git/config','/README.md','/backend/package.json','/backend/auth.js']) {
        assert.equal((await fetch(base+url)).status,404,url);
    }
});
