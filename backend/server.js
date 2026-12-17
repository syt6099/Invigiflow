'use strict';
const {join} = require('node:path');
const {once} = require('node:events');
const express = require('express');
const DB = require('./db');
const S = require('../schedule');
const W = require('./workspace');
const auth = require('./auth');

// HTML and browser assets live at the repository root. Never expose the whole repository.
const siteRoot = join(__dirname, '..');
const publicPaths = new Set([
    '/allocation.html', '/app.js', '/availability.html', '/brand.svg',
    '/dashboard.html', '/database-edit.html', '/database-upload.html', '/database.html',
    '/examples/availability.csv', '/examples/exams.csv', '/examples/teachers.csv', '/final.html',
    '/forgot-password.html', '/login.html', '/parse-confirm.html', '/schedule.js',
    '/settings.html', '/setup.js', '/signup.html', '/style.css',
    '/timetable.html', '/upload.html'
]);

function createApp(pool, mail) {
    const app = express();
    app.disable('x-powered-by');
    if (process.env.RENDER === 'true') app.set('trust proxy',1);
    app.use((req,res,next) => {
        res.set({
            'Cache-Control':'no-store',
            'Content-Security-Policy':"default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'",
            'X-Content-Type-Options':'nosniff',
            'Referrer-Policy':'same-origin'
        });
        next();
    });
    app.get(['/','/index.html'],(req,res) => res.redirect('/login.html'));
    app.use((req,res,next) => {
        if (!['GET','HEAD'].includes(req.method) || !publicPaths.has(req.path)) return next();
        res.sendFile(req.path.slice(1),{root:siteRoot,cacheControl:false});
    });
    app.get('/api/health',async (req,res) => {
        // The public status check is the only cross-origin call. Never allow credentials here.
        res.set('Access-Control-Allow-Origin','https://syt6099.github.io');
        try {
            await pool.query('SELECT 1');
            res.json({service:'invigiflow',apiVersion:2,loginPage:'/login.html'});
        } catch {
            res.status(503).json({error:'Database unavailable.'});
        }
    });
    app.use('/api',(req,res,next) => {
        if (!['GET','HEAD'].includes(req.method)) {
            const site = req.get('sec-fetch-site');
            if ((site && site!=='same-origin') || !req.is('application/json') || req.get('X-Invigiflow')!=='2')
                return res.status(403).json({error:'Use the Invigiflow site to make changes.'});
        }
        next();
    }, express.json({limit:'12mb'}));
    auth.routes(app,pool,mail);
    app.get('/api/workspace', async (req, res) => {
        const state = await DB.transaction(pool, db => DB.workspace(db,req.user.id));
        res.json({user:req.user,state});
    });
    app.get('/api/original/:id', async (req,res) => {
        if (req.params.id !== req.user.id) return res.sendStatus(403);
        const original = await DB.legacyRows(pool,req.user.id);
        res.attachment('invigiflow-original.json').json(original);
    });
    function change(method,route,apply) {
        app[method]('/api'+route,async (req,res) => {
            if (req.get('X-Workspace-Owner') !== req.user.id)
                return res.status(409).json({error:'Your account changed. Reload this page.'});
            const [status,body] = await DB.transaction(pool,async db => {
                const state = await DB.workspace(db,req.user.id,true);
                if (req.body.revision !== state.revision)
                    return [409,{error:'Someone updated this workspace. Reload to get the latest changes.'}];
                let result;
                try {
                    result = apply(state,req.body,req.params);
                    const removed = W.reconcile(state);
                    if (removed && req.body.acceptRemoval !== true) return [409,{confirmRemoval:true,
                        error:`This change would remove ${removed} scheduled teacher assignment(s) that no longer fit. Continue?`}];
                } catch (err) {
                    return [400,{error:err instanceof TypeError ? 'Invalid data.' : err.message}];
                }
                state.revision++;
                await DB.save(db,req.user.id,state);
                return [200,{state,result}];
            });
            res.status(status).json(body);
        });
    }

    change('post', '/teachers', (state, body) => {
      for (const fields of body.teachers) W.saveTeacher(state, fields);
    });
    change('put', '/teachers', (state, body) => {
      const ids = new Set(state.teachers.map(t => t.id));
      S.check(ids.size === body.teachers.length, 'Missing teacher records.');
      state.teachers = [];
      for (const fields of body.teachers) {
        S.check(ids.delete(fields.id), 'Invalid teacher record.');
        W.saveTeacher(state, fields, fields.id);
      }
    });
    change('delete', '/teachers/:id', (state, body, {id}) => {
      state.teachers = state.teachers.filter(t => t.id !== id);
      for (const {rules} of state.weeks) {
        rules.forced = rules.forced.filter(t => t !== id);
        rules.slots = rules.slots.filter(s => s.teacherId !== id);
      }
    });
    change('post', '/exam-weeks', (state, body) => W.saveSettings(state, body).id);
    change('put', '/exam-weeks/:id', (state, body, {id}) => W.saveSettings(state, body, id).id);
    change('delete', '/exam-weeks/:id', (state, body, {id}) => {
      state.weeks = state.weeks.filter(w => w.id !== id);
    });
    change('put', '/timetable', (state, body) => {
      state.cycle = S.validateTimetable(body.cycle);
      for (const week of state.weeks) {
        if (week.cycleIndex >= state.cycle.length) week.cycleIndex = 0;
      }
      if (body.weekId) {
        const week = W.findWeek(state, body.weekId);
        S.check(Number.isInteger(body.cycleIndex) && state.cycle[body.cycleIndex], 'Invalid starting week.');
        week.cycleIndex = body.cycleIndex;
        week.align = body.align === true;
      }
    });
    change('put', '/classes', (state, body) => {
      state.classes = S.parseClasses(body.csv);
      for (const {rules} of state.weeks) rules.excluded = [];
    });
    change('put', '/exam-weeks/:id/availability', (state, body, {id}) => W.saveRules(state, W.findWeek(state, id), body.rules));
    change('put', '/exam-weeks/:id/exams', (state, body, {id}) => W.saveExams(W.findWeek(state, id), body.exams));
    change('post', '/allocations', (state, body) => W.saveAllocation(state, W.findWeek(state, body.examWeekId), body));

    app.use('/api',(req,res) => res.status(404).json({error:'Unknown API endpoint.'}));
    app.use((err,req,res,next) => {
        if (res.headersSent) return next(err);
        if (err.status===404) return res.status(404).json({error:'File not found.'});
        if (err.status===413) return res.status(413).json({error:'Use a file under 12 MB.'});
        if (err.status===400) return res.status(400).json({error:'Invalid request.'});
        console.error('Request failed',err.code || 'INTERNAL_ERROR');
        res.status(500).json({error:'Could not complete this request. Please try again.'});
    });
    return app;
}

async function start() {
    const pool = DB.open();
    try {
        await DB.initialize(pool);
        const app = createApp(pool);
        const server = app.listen(Number(process.env.PORT || 5397),DB.production ? '0.0.0.0' : '127.0.0.1');
        await once(server,'listening');
        console.log('Invigiflow ready on port',server.address().port);
        const stop = () => server.close(() => pool.end());
        process.once('SIGTERM',stop);
        process.once('SIGINT',stop);
    } catch(e) {
        await pool.end();
        throw e;
    }
}
if (require.main === module) start().catch(err => {
    console.error('Startup failed. Check DATABASE_URL, CA certificate and database schema permissions.',err.code || 'CONFIG');
    process.exitCode = 1;
});
module.exports = {createApp};
