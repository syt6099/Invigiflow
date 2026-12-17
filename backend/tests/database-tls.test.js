'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {rootCertificates} = require('node:tls');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {tlsOptions,describeFailure} = require('../database-tls');

test('Render CA file, CA bundles, inline PEM and verification defaults',t => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(),'invigiflow-ca-'));
    const pem = path.join(temp,'ca.pem');
    t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
    assert.deepEqual(tlsOptions({},pem), {rejectUnauthorized:true});
    const roots = rootCertificates.slice(0,2).map(x=>x.trim()).join('\n');
    fs.writeFileSync(pem,roots);
    assert.deepEqual(tlsOptions({},pem),{ca:roots,rejectUnauthorized:true});
    assert.equal(tlsOptions({DATABASE_CA_CERT:roots.replaceAll('\n','\\r\\n')}).ca,roots);
    assert.equal(tlsOptions({DATABASE_CA_FILE:pem,DATABASE_CA_CERT:'invalid'}).ca,roots);
    assert.throws(()=>tlsOptions({DATABASE_CA_FILE:path.join(temp,'absent')}),{code:'DB_CA_UNREADABLE'});
    assert.throws(()=>tlsOptions({DATABASE_CA_CERT:'not a PEM'}),{code:'DB_CA_INVALID'});
    fs.writeFileSync(pem,'');
    assert.throws(()=>tlsOptions({},pem),{code:'DB_CA_INVALID'});
});
test('Certificate errors identify the setting without exposing its value',() => {
    const env = {DATABASE_CA_CERT:'private test value',DATABASE_URL:'sensitive URL'};
    const text = describeFailure({code:'SELF_SIGNED_CERT_IN_CHAIN'},env);
    assert.match(text,/DATABASE_CA_CERT/);
    assert.match(text,/\/etc\/secrets\/ca.pem/);
    assert.ok(!text.includes(env.DATABASE_URL) && !text.includes(env.DATABASE_CA_CERT));
});
