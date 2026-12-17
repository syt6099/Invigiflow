'use strict';
const {Pool} = require('pg');
const {readFileSync,existsSync} = require('node:fs');
const {convert} = require('./legacy');

const production = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';

function config(env = process.env) {
    if (!production && env.TEST_PG_SOCKET && !env.DATABASE_URL && env.TEST_PG_SOCKET.startsWith('/')) {
        return {host:env.TEST_PG_SOCKET, user:'invigi_test', database:'postgres', port:54831, ssl:false};
    }
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL required');
    const url = new URL(env.DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2)
        throw new Error('Invalid PostgreSQL configuration');
    // Do not let sslmode=require or other URI parameters replace our CA or disable verification.
    const ssl = {rejectUnauthorized:true};
    if (env.DATABASE_CA_CERT) ssl.ca = env.DATABASE_CA_CERT.replace(/\\n/g, '\n').trim();
    else if (env.DATABASE_CA_FILE) ssl.ca = readFileSync(env.DATABASE_CA_FILE, 'utf8');
    else if (env.RENDER === 'true' && existsSync('/etc/secrets/ca.pem'))
        ssl.ca = readFileSync('/etc/secrets/ca.pem','utf8');
    return {host:url.hostname.replace(/^\[|\]$/g,''), port:Number(url.port || 5432),
        user:decodeURIComponent(url.username), password:decodeURIComponent(url.password),
        database:decodeURIComponent(url.pathname.slice(1)), ssl};
}

function open(options = config()) {
    const db = new Pool({...options, max:5, application_name:'invigiflow-v2',
        connectionTimeoutMillis:12000, idleTimeoutMillis:15000, statement_timeout:15000});
    db.on('error', err => console.error('Idle connection ended', err.code || 'PG_ERROR'));
    return db;
}
async function transaction(pool, task) {
    const db = await pool.connect();
    let failed = false;
    try {
        await db.query('BEGIN');
        const result = await task(db);
        await db.query('COMMIT');
        return result;
    } catch (err) {
        try { await db.query('ROLLBACK'); } catch { failed = true; }
        throw err;
    } finally {
        db.release(failed);
    }
}

// Refuse an empty or incompatible database rather than silently creating a parallel set of users.
async function inspect(db) {
    const login = await db.query('SELECT id, email, username, password_hash, created_at FROM users LIMIT 0');
    await db.query('SELECT id, user_id, name, email, subjects, years_at_school, teaching_hours FROM teachers LIMIT 0');
    await db.query('SELECT id, user_id, week_data, created_at FROM exam_weeks LIMIT 0');
    const type = {2950:'uuid',25:'text',1043:'varchar'}[login.fields[0].dataTypeID];
    if (!type) throw new Error('Unsupported users.id type');
    return type;
}
async function initialize(pool) {
    return transaction(pool, async db => {
        await db.query('SELECT pg_advisory_xact_lock(528111792, 2)');
        const type = await inspect(db);
        // type is selected from the fixed list above, never supplied by an HTTP request.
        await db.query(`
            CREATE TABLE IF NOT EXISTS invigiflow_v2_workspaces (
                user_id ${type} PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                state jsonb NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS invigiflow_v2_sessions (
                token_hash text PRIMARY KEY,
                user_id ${type} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at timestamptz NOT NULL
            );
            CREATE TABLE IF NOT EXISTS invigiflow_v2_resets (
                user_id ${type} PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                code_hash text NOT NULL,
                attempts integer NOT NULL DEFAULT 0,
                expires_at timestamptz NOT NULL
            );
        `);
        await db.query('SELECT user_id, state, updated_at FROM invigiflow_v2_workspaces LIMIT 0');
        await db.query('SELECT token_hash, user_id, expires_at FROM invigiflow_v2_sessions LIMIT 0');
        await db.query('SELECT user_id, code_hash, attempts, expires_at FROM invigiflow_v2_resets LIMIT 0');
    });
}
async function legacyRows(db, user) {
    const {rows:teachers} = await db.query(`SELECT id, name, email, subjects,
        years_at_school, teaching_hours FROM teachers WHERE user_id=$1 ORDER BY id`, [user]);
    const {rows:weeks} = await db.query(`SELECT id, week_data FROM exam_weeks
        WHERE user_id=$1 ORDER BY created_at DESC, id`, [user]);
    return {teachers,weeks};
}
async function workspace(db, user, write = false) {
    const query = 'SELECT state FROM invigiflow_v2_workspaces WHERE user_id=$1' + (write ? ' FOR UPDATE' : '');
    const saved = await db.query(query, [user]);
    if (saved.rowCount) return saved.rows[0].state;
    const state = convert(await legacyRows(db,user));
    // Concurrent first visits share a single snapshot, including all generated exam IDs.
    await db.query(`INSERT INTO invigiflow_v2_workspaces (user_id,state) VALUES ($1,$2)
        ON CONFLICT (user_id) DO NOTHING`,[user,state]);
    return (await db.query(query,[user])).rows[0].state;
}
async function save(db, user, state) {
    const result = await db.query(`UPDATE invigiflow_v2_workspaces SET state=$2,updated_at=now()
        WHERE user_id=$1`,[user,state]);
    if (result.rowCount !== 1) throw new Error('Workspace no longer available');
}
module.exports = {config, open, transaction, inspect, initialize, legacyRows, workspace, save, production};

if (require.main === module) {
    (async () => {
        const db = open();
        try {
            await inspect(db);
            console.log('PostgreSQL connected. All three legacy table layouts are readable. No data changed.');
        } finally { await db.end(); }
    })().catch(err => {
        console.error('Check DATABASE_URL, CA and original schema.',err.code || 'CONFIG');
        process.exitCode = 1;
    });
}
