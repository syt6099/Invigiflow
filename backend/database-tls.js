'use strict';
const {existsSync,readFileSync} = require('node:fs');
const {X509Certificate} = require('node:crypto');
const path = require('node:path');

const renderFile = '/etc/secrets/ca.pem';
function failure(code) {
    return Object.assign(new Error(code),{code});
}

function readCA(env,defaultFile=renderFile) {
    // An explicit file is also a way to supersede a stale inline environment variable.
    const file = env.DATABASE_CA_FILE?.trim();
    if (file) {
        const absolute = path.isAbsolute(file) ? file : path.resolve(__dirname,'..',file);
        return {source:'DATABASE_CA_FILE',file:absolute};
    }
    if (env.DATABASE_CA_CERT?.trim()) return {source:'DATABASE_CA_CERT',inline:env.DATABASE_CA_CERT};
    if (existsSync(defaultFile)) return {source:'Render Secret File ca.pem',file:defaultFile};
    return {source:'Node default CA store'};
}

function tlsOptions(env,defaultFile) {
    const ca = readCA(env,defaultFile);
    const ssl = {rejectUnauthorized:true};
    if (ca.file || ca.inline) {
        let data;
        try { data = ca.file ? readFileSync(ca.file,'utf8') : ca.inline; }
        catch { throw failure('DB_CA_UNREADABLE'); }
        const pem = data.trim().replace(/\\r\\n|\\n|\r\n/g,'\n');
        // Keep all roots in a provider's CA rotation bundle.
        const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
        if (!blocks?.length || /PRIVATE KEY/.test(pem)) throw failure('DB_CA_INVALID');
        try {
            for (const cert of blocks) {
                if (!new X509Certificate(cert).ca) throw failure('DB_CA_INVALID');
            }
        } catch { throw failure('DB_CA_INVALID'); }
        ssl.ca = blocks.join('\n');
    }
    return ssl;
}

function describeFailure(err,env=process.env) {
    const code = String(err?.code || 'CONFIG');
    if (code === 'DB_CA_UNREADABLE')
        return 'Cannot read DATABASE_CA_FILE. Check the Render secret filename and absolute path /etc/secrets/ca.pem.';
    if (code === 'DB_CA_INVALID')
        return 'Invalid database CA. Use the full PEM CA certificate bundle from the PostgreSQL provider.';
    if (['SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE',
         'UNABLE_TO_GET_ISSUER_CERT_LOCALLY','UNABLE_TO_GET_ISSUER_CERT','CERT_UNTRUSTED'].includes(code)) {
        const source = readCA(env).source;
        return code + '. PostgreSQL could not verify the server certificate. Current trust source: ' + source +
            '. Install the current CA for this database project in Render Secret Files as ca.pem and set DATABASE_CA_FILE to /etc/secrets/ca.pem.';
    }
    if (code === 'ERR_TLS_CERT_ALTNAME_INVALID')
        return 'Database certificate hostname mismatch. Use the provider hostname in DATABASE_URL.';
    if (code === 'CERT_HAS_EXPIRED' || code === 'CERT_NOT_YET_VALID')
        return code + '. Check the provider certificate and download the latest CA bundle.';
    if (code === '28P01') return 'PostgreSQL authentication failed. Check the username and password in Render DATABASE_URL.';
    if (code === '42501') return 'PostgreSQL permission denied. Check table, schema and REFERENCES privileges.';
    if (code === '42P01' || code === '42703')
        return code + '. The original database tables or columns are missing. Check the database and schema.';
    if (!env.DATABASE_URL) return 'Set DATABASE_URL on the Render web service.';
    return 'Check DATABASE_URL and PostgreSQL connectivity. ' + (/^[A-Z0-9_]{1,48}$/.test(code) ? code : 'CONFIG');
}
module.exports = {tlsOptions,describeFailure};
