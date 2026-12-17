'use strict';
const {randomUUID, randomBytes, randomInt, createHash} = require('node:crypto');
const bcrypt = require('bcryptjs');
const {rateLimit} = require('express-rate-limit');
const {transaction,production} = require('./db');
const {emailKey} = require('./public/schedule');
const cookie = production ? '__Host-invigiflow' : 'invigiflow';
const cookieOptions = {path:'/', secure:production, httpOnly:true, sameSite:'lax'};
const hash = token => createHash('sha256').update(token).digest('hex');
const validEmail = email => email.length <= 254 && /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
const newPasswordOK = p => typeof p === 'string' && p.length >= 8 && Buffer.byteLength(p) <= 72;
const badPassword = {error:'Use at least 8 characters and no more than 72 bytes for the password.'};
const invalid = {error:'Invalid credentials'};
const sessionHash = req => {
    const part = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(cookie+'='));
    return hash(part ? part.slice(cookie.length+1) : '');
};

function resetMailer(env = process.env) {
    if (!env.EMAIL_HOST || !env.EMAIL_USER || !env.EMAIL_PASS) return null;
    const port = Number(env.EMAIL_PORT || 587);
    const transport = require('nodemailer').createTransport({
        host:env.EMAIL_HOST, port, secure:port === 465, requireTLS:true,
        auth:{user:env.EMAIL_USER,pass:env.EMAIL_PASS},
        connectionTimeout:10000, socketTimeout:15000, greetingTimeout:10000,
        disableFileAccess:true, disableUrlAccess:true
    });
    return (email,code) => transport.sendMail({
        from:{name:'Invigiflow',address:env.EMAIL_USER}, to:{address:email},
        subject:'Invigiflow password reset', text:'Your code is ' + code + '. It expires in 10 minutes.'
    });
}
function routes(app, pool, mail = resetMailer()) {
    const limit = n => rateLimit({windowMs:15*60*1000,limit:n,standardHeaders:'draft-7',legacyHeaders:false,
        message:{error:'Too many attempts. Please try again later.'}});
    const signupLimit = limit(15), resetLimit = limit(8), loginLimit = limit(40);
    app.post('/api/auth/signup',signupLimit,async (req,res) => {
        const {username,password} = req.body;
        const email = emailKey(req.body.email);
        if (typeof username !== 'string' || !username.trim() || username.length>100 || !validEmail(email))
            return res.status(400).json({error:'Enter a name and a valid email address.'});
        if (!newPasswordOK(password)) return res.status(400).json(badPassword);
        const encoded = await bcrypt.hash(password,12);
        let success;
        try {
            success = await transaction(pool,async db => {
                await db.query('SELECT pg_advisory_xact_lock(hashtext($1), 1778)',[email]);
                if ((await db.query('SELECT 1 FROM users WHERE lower(email)=$1',[email])).rowCount) return false;
                await db.query(`INSERT INTO users(id,username,email,password_hash,created_at)
                    VALUES($1,$2,$3,$4,now())`,[randomUUID(),username.trim(),email,encoded]);
                return true;
            });
        } catch (e) { if (e.code !== '23505') throw e; }
        if (!success) return res.status(409).json({error:'Email already registered.'});
        res.status(201).json({message:'Account created.'});
    });
    const find = async email => {
        const result = await pool.query(`SELECT id, username, email, password_hash FROM users
            WHERE lower(email)=$1 LIMIT 2`,[email]);
        return result.rowCount === 1 ? result.rows[0] : null;
    };
    const dummy = bcrypt.hash(randomBytes(24).toString('hex'), 12);
    app.post('/api/auth/login',loginLimit,async (req,res) => {
        const email = emailKey(req.body.email);
        const {password} = req.body;
        if (!email || typeof password !== 'string' || !password || password.length > 4096)
            return res.status(401).json(invalid);
        const user = await find(email);
        const ok = await bcrypt.compare(password,user?.password_hash || await dummy);
        if (!user || !ok) return res.status(401).json(invalid);
        const token = randomBytes(32).toString('hex');
        const saved = await transaction(pool,async db => {
            const current = await db.query('SELECT 1 FROM users WHERE id=$1 AND password_hash=$2 FOR UPDATE',
                [user.id,user.password_hash]);
            if (!current.rowCount) return false;
            await db.query('DELETE FROM invigiflow_v2_sessions WHERE expires_at <= now() OR token_hash=$1',[sessionHash(req)]);
            await db.query(`INSERT INTO invigiflow_v2_sessions(token_hash,user_id,expires_at)
                VALUES ($1,$2,now()+interval '7 days')`,[hash(token),user.id]);
            return true;
        });
        if (!saved) return res.status(401).json(invalid);
        res.cookie(cookie,token,{...cookieOptions,maxAge:7*86400000});
        res.json({user:{id:user.id,username:user.username,email:user.email}});
    });
    app.post('/api/auth/logout',async (req,res) => {
        await pool.query('DELETE FROM invigiflow_v2_sessions WHERE token_hash=$1',[sessionHash(req)]);
        res.clearCookie(cookie,cookieOptions).json({message:'Logged out.'});
    });
    app.post('/api/auth/forgot-password',resetLimit,async (req,res) => {
        if (!mail) return res.status(503).json({error:'Email reset is unavailable. Contact the site administrator.'});
        const email = emailKey(req.body.email);
        if (!validEmail(email)) return res.status(400).json({error:'Enter a valid email address.'});
        const user = await find(email);
        const code = String(randomInt(100000,1000000));
        const encoded = await bcrypt.hash(code,12);
        if (user) {
            const issued = await pool.query(`INSERT INTO invigiflow_v2_resets(user_id,code_hash,expires_at)
                VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(user_id) DO UPDATE
                SET code_hash=$2,attempts=0,expires_at=excluded.expires_at
                WHERE invigiflow_v2_resets.expires_at < now()+interval '9 minutes'`,[user.id,encoded]);
            if (issued.rowCount) {
                try { await mail(user.email,code); }
                catch {
                    await pool.query('DELETE FROM invigiflow_v2_resets WHERE user_id=$1 AND code_hash=$2',[user.id,encoded]);
                    return res.status(503).json({error:'Could not send email. Contact the site administrator.'});
                }
            }
        }
        res.json({message:'If registered, check your mailbox for a reset code.'});
    });
    app.post('/api/auth/reset-password',loginLimit,async (req,res) => {
        const {code,newPassword} = req.body;
        if (!newPasswordOK(newPassword)) return res.status(400).json(badPassword);
        const email = emailKey(req.body.email);
        const user = await find(email);
        const updated = user && typeof code === 'string' && /^\d{6}$/.test(code) &&
            await transaction(pool,async db => {
                const {rows:[record]} = await db.query(`SELECT code_hash FROM invigiflow_v2_resets
                    WHERE user_id=$1 AND expires_at>now() AND attempts<5 FOR UPDATE`,[user.id]);
                if (!record) return false;
                if (!await bcrypt.compare(code,record.code_hash)) {
                    await db.query('UPDATE invigiflow_v2_resets SET attempts=attempts+1 WHERE user_id=$1',[user.id]);
                    return false;
                }
                await db.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(newPassword,12),user.id]);
                await db.query('DELETE FROM invigiflow_v2_sessions WHERE user_id=$1',[user.id]);
                await db.query('DELETE FROM invigiflow_v2_resets WHERE user_id=$1',[user.id]);
                return true;
            });
        if (!updated) return res.status(400).json({error:'Invalid or expired code.'});
        res.json({message:'Password changed. Sign in again.'});
    });
    app.use('/api',async (req,res,next) => {
        const {rows:[user]} = await pool.query(`SELECT u.id, u.username FROM invigiflow_v2_sessions s
            JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()`,[sessionHash(req)]);
        if (!user) return res.status(401).json({error:'Sign in again.'});
        req.user = user;
        next();
    });
}
module.exports = {routes};
