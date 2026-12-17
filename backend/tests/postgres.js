'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {randomBytes} = require('node:crypto');
const {once} = require('node:events');
const DB = require('../db');
const {createApp} = require('../server');
const skip = !process.env.TEST_PG_SOCKET || process.env.DATABASE_URL || DB.production ?
    'Requires an isolated local PostgreSQL socket without a production URL' : false;

async function serve(t,mail = null) {
    if (skip) throw new Error('Test database not configured');
    const schema = 'fixture_' + randomBytes(12).toString('hex');
    const options = DB.config();
    const admin = DB.open(options);
    const pool = DB.open({...options,options:'-c search_path=' + schema});
    await admin.query('CREATE SCHEMA '+schema);
    t.after(async () => {
        await pool.end();
        await admin.query('DROP SCHEMA '+schema+' CASCADE');
        await admin.end();
    });
    await pool.query(readFileSync(join(__dirname,'fixture.sql'),'utf8'));
    await DB.initialize(pool);
    const listen = async () => {
        const server = createApp(pool,mail).listen(0,'127.0.0.1');
        await once(server,'listening');
        return server;
    };
    let server = await listen();
    const close = () => new Promise(resolve => server.close(resolve));
    const base = () => 'http://127.0.0.1:' + server.address().port;
    const restart = async () => {
        await close();
        await DB.initialize(pool);
        server = await listen();
    };
    t.after(async () => { if (server.listening) await close(); });
    return {base,pool,restart};
}
module.exports = {serve,skip};
