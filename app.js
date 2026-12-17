'use strict';
const $ = id => document.getElementById(id);
const page = location.pathname.split('/').pop().replace('.html', '');
const query = new URLSearchParams(location.search);
const startMessage = 'Please try again in a moment.';
let account;
const serverError = 'Could not reach the Invigiflow server. ' + startMessage;
const {check} = Schedule;
const main = document.querySelector('main');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const checked = yes => yes ? 'checked' : '';
const value = id => $(id).value.trim();
const labelWeek = w => w?.name || 'Untitled exam week';
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const formatTime = time => time.replace('T', ' ');
const timeRange = s => `${formatTime(s.start)} – ${s.end.slice(11)}`;
const weekLink = (name, id) => name + '.html' + (id ? '?week=' + encodeURIComponent(id) : '');
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
let state, toastTimeout, working = false;
let weekId = query.get('week');
const currentWeek = () => state.weeks.find(w => w.id === weekId);
const teacher = id => state.teachers.find(t => t.id === id);

function toast(message, progress) {
    const el = $('toast');
    clearTimeout(toastTimeout);
    el.textContent = message;
    if (progress !== undefined) {
        const bar = document.createElement('progress');
        bar.max = 100;
        bar.setAttribute('aria-label', message);
        if (progress !== null) bar.value = progress;
        el.append(bar);
    } else toastTimeout = setTimeout(() => el.classList.remove('show'), 4200);
    el.classList.add('show');
}

function go(url, message) {
    if (message) sessionStorage.setItem('notice', message);
    location.assign(url);
}

// Keep navigation and form submission from racing an outstanding save.
async function perform(task) {
    if (working) return;
    working = true;
    const header = document.querySelector('.site-header');
    if (header) header.inert = true;
    $('app').inert = true;
    try { await task(); }
    catch (err) { toast(err.message || 'Could not save the change.'); }
    finally {
        if (header) header.inert = false;
        $('app').inert = false;
        working = false;
    }
}
function on(id, task, event = 'click') {
    $(id).addEventListener(event, e => {
        e.preventDefault();
        perform(() => task(e));
    });
}
async function request(path, method = 'GET', data) {
    const res = await fetch('/api' + path, {
        method, credentials:'same-origin', cache:'no-store', redirect:'error',
        headers: {'Content-Type':'application/json', 'X-Invigiflow':'2', ...(account && {'X-Workspace-Owner':account.id})},
        body: data && JSON.stringify(data)
    }).catch(() => { throw new Error(serverError); });
    if (res.status === 405) throw new Error('This website cannot process sign-in requests. Check the Render deployment.');
    const unexpected = 'Invalid server response (HTTP ' + res.status + '). ' + startMessage;
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error(unexpected);
    const response = await res.json().catch(() => null);
    if (!response || typeof response !== 'object') throw new Error(unexpected);
    if (res.status === 401 && !path.startsWith('/auth/')) {
        go('login.html', 'Your session expired. Sign in again.');
    }
    if (response.confirmRemoval && confirm(response.error)) return request(path, method, {...data, acceptRemoval:true});
    if (!res.ok) throw new Error(response.confirmRemoval ? 'Change cancelled.' : response.error || unexpected);
    return response;
}
async function change(path, method, data = {}) {
    const response = await request(path, method, {...data, revision:state.revision});
    state = response.state;
    return response.result;
}
function downloadCSV(name, text) {
    toast('Generating CSV template…');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type:'text/csv;charset=utf-8'}));
    a.download = name + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function readCSV(id) {
    const file = $(id).files[0];
    check(file, 'Choose a CSV file first.');
    toast('Reading CSV…', null);
    await frame();
    return file.text();
}
async function printSchedule() {
    toast('Preparing print view…');
    await frame();
    window.print();
}

function initAccount() {
    if (page === 'login') on('login-form', async () => {
        const {user} = await request('/auth/login', 'POST', {
            email:value('login-email'), password:$('login-password').value
        });
        check(user?.id, serverError);
        go('dashboard.html');
    }, 'submit');
    if (page === 'signup') on('signup-form', async () => {
        const password = $('signup-password').value;
        check(password === $('signup-confirm').value, 'Passwords do not match.');
        await request('/auth/signup','POST',{username:value('signup-username'), email:value('signup-email'), password});
        go('login.html', 'Account created. You can now sign in.');
    }, 'submit');
    if (page === 'forgot-password') {
        on('forgot-send-code-btn', async () => {
            check(value('forgot-email'), 'Enter your email first.');
            toast('Generating reset code…', null);
            await request('/auth/forgot-password','POST',{email:value('forgot-email')});
            toast('If registered, check your email for a reset code.');
        });
        on('forgot-form', async () => {
            const newPassword = $('forgot-new-password').value;
            check(newPassword === $('forgot-confirm').value, 'Passwords do not match.');
            await request('/auth/reset-password','POST',{email:value('forgot-email'), code:value('forgot-code'), newPassword});
            go('login.html', 'Password updated.');
        }, 'submit');
    }
}

const icons = {
    calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m-7 3h2',
    people:'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m10.5-14a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm3-3a4 4 0 0 1 0 7M18 15a5 5 0 0 1 4 5v1',
    delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7'
};
function icon(name) {
    return `<svg width="21" height="21" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${icons[name]}"/></svg>`;
}
function initDashboard() {
    $('welcome-msg').textContent = account.username ? 'Welcome back, ' + account.username : 'Welcome back';
    if (state.legacy) {
        const box = $('migration');
        box.hidden = false;
        const warnings = state.legacy.warnings;
        box.innerHTML = '<p>Your previous records were copied to this workspace. New changes are saved here.</p>' +
            warnings.map(note => '<p class="warning">' + esc(note) + '</p>').join('') +
            '<a class="back-link" href="/api/original/' + encodeURIComponent(account.id) + '">Download original records</a>';
    }
    $('teacher-count').textContent = count(state.teachers.length, 'teacher') + ' in your database';
    $('period-count').textContent = count(state.cycle.length, 'cycle week') + ' · ' +
        count(state.cycle.flat().reduce((n, day) => n + day.periods.length, 0), 'period');
    document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
    function records() {
        $('exam-count').textContent = count(state.weeks.length,'record');
        $('exam-week-list').innerHTML = state.weeks.map(w => {
            const stage = w.allocation?.final ? 'final' : w.allocation ? 'allocation' :
                w.exams.length ? 'parse-confirm' : 'settings';
            const status = w.allocation?.final ? 'Confirmed' : w.allocation ? 'Allocated' : 'Draft';
            return `<div class="exam-item">
                <a href="${weekLink(stage,w.id)}">
                    <div><strong>${esc(labelWeek(w))}</strong>
                    <div class="date">${esc(w.startDate || 'Dates pending')} ${w.endDate ? ' – ' + esc(w.endDate) : ''} · ${esc(w.timezone)}</div></div>
                    <span class="text-muted">${count(w.exams.length,'exam')}</span>
                    <span class="badge">${status}</span>
                </a>
                <button class="delete" data-delete="${w.id}" aria-label="Delete ${esc(labelWeek(w))}">${icon('delete')}</button>
            </div>`;
        }).join('') || `<div class="empty-state">${icon('calendar')}<h3>No exam weeks yet</h3>
            <p>Create an exam week to start scheduling invigilators.</p></div>`;
    }
    records();
    $('exam-week-list').addEventListener('click', e => {
        const id = e.target.closest('[data-delete]')?.dataset.delete;
        if (id && confirm('Delete this exam week and its allocations permanently?')) perform(async () => {
            await change('/exam-weeks/' + id,'DELETE');
            records();
            toast('Exam week deleted.');
        });
    });
}

function teacherRows(teachers) {
    return teachers.map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.email || '—')}</td>
        <td>${esc(t.subjects.join(', '))}</td><td>${t.yearsAtSchool}</td><td>${t.teachingHours}</td></tr>`).join('');
}
function teacherFields(name, email, subjects, years, hours) {
    check(name.trim(), 'Enter a teacher name.');
    check([years, hours].every(n => Number.isFinite(Number(n || 0)) && Number(n || 0) >= 0), 'Check teaching years and hours for ' + name + '.');
    return {name, email, subjects: (subjects || '').split(/[,;]/).map(s => s.trim()).filter(Boolean),
        yearsAtSchool:Number(years || 0), teachingHours:Number(hours || 18)};
}
function readTeacher(prefix) {
    return teacherFields(...['name','email','subjects','years','hours'].map(field => value(prefix + field)));
}
function initDatabase() {
    if (currentWeek()) {
        main.querySelectorAll('a[href^="database"]').forEach(a => a.href += '?week=' + weekId);
        if ($('db-back')) {
            $('db-back').href = weekLink('availability',weekId);
            $('db-back').textContent = '← Teacher availability';
        }
    }
    if (page === 'database') {
        $('db-table-body').innerHTML = teacherRows(state.teachers);
        $('db-empty').hidden = !!state.teachers.length;
        on('print-db-btn', printSchedule);
        return;
    }
    if (page === 'database-upload') {
        let preview = [];
        function render() {
            $('db-upload-preview').innerHTML = `<table><thead><tr><th>Name</th><th>Email</th><th>Subjects</th><th>Years</th><th>Hours</th></tr></thead>
                <tbody>${teacherRows(preview)}</tbody></table>`;
        }
        on('db-template-btn', () => downloadCSV('teacher_template',
            'Name,Email,Subjects,YearsAtSchool,TeachingHours\nJane Doe,jane@example.org,"Math, Physics",2,18\nBob Smith,bob@example.org,English,3,20'));
        on('db-parse-btn', async () => {
            const rows = Schedule.csvTable(await readCSV('db-csv'), ['name']);
            preview = rows.map(r => teacherFields(r.name,r.email,r.subjects,
                r.yearsatschool ?? r['years at school'] ?? r.years, r.teachinghours ?? r['teaching hours'] ?? r.hours));
            render();
            toast('Preview ready. Save to add these teachers.');
        });
        on('db-add-manual-btn', () => {
            preview.push(readTeacher('db-manual-'));
            document.querySelectorAll('[id^=db-manual-]').forEach(el => el.value = '');
            render();
        });
        on('db-save-btn', async () => {
            check(preview.length, 'Add teachers first.');
            await change('/teachers','POST',{teachers:preview});
            go(weekLink('database',weekId), 'Teachers added.');
        });
        return;
    }
    const list = $('db-edit-container');
    function render(teachers = state.teachers) {
        list.innerHTML = teachers.map((t,i) => `<div class="teacher-edit">
            <div class="form-row">
                <label>Name<input value="${esc(t.name)}"></label>
                <label>Email<input type="email" value="${esc(t.email)}"></label>
                <label>Subjects<input value="${esc(t.subjects.join(', '))}"></label>
                <label>Years at school<input type="number" value="${t.yearsAtSchool}"></label>
                <label>Teaching hours<input type="number" value="${t.teachingHours}"></label>
            </div><button class="btn btn-danger btn-sm" data-remove="${i}">Delete teacher</button></div>`
        ).join('') || '<p class="text-muted">No teachers yet.</p>';
    }
    render();
    list.addEventListener('click', e => {
        const i = e.target.dataset.remove;
        if (i !== undefined && confirm('Delete this teacher permanently?')) perform(async () => {
            await change('/teachers/' + state.teachers[i].id,'DELETE');
            e.target.closest('.teacher-edit').remove();
            list.querySelectorAll('[data-remove]').forEach((b,j) => b.dataset.remove = j);
        });
    });
    const editedRows = () => [...list.querySelectorAll('.teacher-edit')].map((row, i) =>
        ({...teacherFields(...[...row.querySelectorAll('input')].map(el => el.value)), id:state.teachers[i].id}));
    on('db-edit-add-btn', async () => {
        const edits = editedRows();
        await change('/teachers','POST',{teachers:[readTeacher('db-edit-')]});
        document.querySelectorAll('input[id^=db-edit-]').forEach(el => el.value = '');
        render([...edits,state.teachers.at(-1)]);
        toast('Teacher added.');
    });
    on('db-edit-save-btn', async () => {
        const teachers = editedRows();
        await change('/teachers','PUT',{teachers});
        go(weekLink('database',weekId), 'Teacher records updated.');
    });
}

// GitHub Pages is a launch point. The login form, API and HttpOnly session
// must all run on Render. Never forward fields, query parameters or fragments.
const renderOrigin = 'https://invigiflow.onrender.com';
const fromPages = location.hostname.endsWith('.github.io');
const authPage = ['login','signup','forgot-password'].includes(page);

async function checkSite() {
    if (!fromPages && !authPage) return true;
    const origin = fromPages ? renderOrigin : location.origin;
    const target = authPage ? page : 'login';
    const container = $('app');
    container.hidden = true;
    document.body.classList.add('auth');
    const card = document.createElement('section');
    card.className = 'login-box';
    card.setAttribute('aria-live','polite');
    card.innerHTML = `<img class="login-mark" src="brand.svg" alt="">
        <h1>Invigiflow</h1><p class="sub">Connecting to the school scheduler…</p>
        <progress aria-label="Connecting"></progress>`;
    document.body.append(card);
    const label = card.querySelector('p');
    const waking = setTimeout(() => {
        label.textContent = 'The scheduler is starting up. This may take a minute.';
    }, 4500);
    try {
        const r = await fetch(origin + '/api/health',{
            credentials:'omit', redirect:'error', cache:'no-store',
            referrerPolicy:'no-referrer', signal:AbortSignal.timeout(75000)
        });
        const status = r.ok && r.headers.get('content-type')?.includes('application/json') && await r.json();
        if (status?.service !== 'invigiflow' || status.apiVersion !== 2 || status.loginPage !== '/login.html')
            throw new Error('Not ready');
        if (fromPages) {
            location.replace(renderOrigin + '/' + target + '.html');
            return false;
        }
        card.remove();
        return true;
    } catch {
        label.textContent = 'Sign-in is temporarily unavailable. Try again or ask the site administrator to check the Render deployment.';
        const retry = document.createElement('button');
        retry.className = 'btn btn-primary btn-block';
        retry.textContent = 'Try again';
        retry.onclick = () => location.reload();
        card.querySelector('progress').replaceWith(retry);
        return false;
    } finally {
        clearTimeout(waking);
    }
}


document.addEventListener('DOMContentLoaded', async () => {
    document.body.append($('toast'));
    if (location.protocol === 'file:') {
        document.body.classList.add('auth');
        main.innerHTML = '<section class="login-box"><h1>Invigiflow</h1><a class="btn btn-primary btn-block mt-4" href="' + renderOrigin + '/login.html">Open the online sign-in page</a></section>';
        $('app').hidden = false;
        return;
    }
    if (!await checkSite()) return;
    // Clear the old frontend’s persistent login when the same hostname is reused.
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    const notice = sessionStorage.getItem('notice');
    if (notice) { toast(notice); sessionStorage.removeItem('notice'); }
    if (authPage) {
        document.body.classList.add('auth');
        document.querySelector('.login-box').insertAdjacentHTML('afterbegin','<img class="login-mark" src="brand.svg" alt="">');
        initAccount();
        $('app').hidden = false;
        return;
    }
    document.body.insertAdjacentHTML('afterbegin', `<header class="site-header no-print"><div>
        <a class="brand" href="dashboard.html"><img src="brand.svg" alt="">Invigiflow</a>
        <div class="flex gap-3">${page === 'dashboard' ? '' : '<a class="back-link" href="dashboard.html">Dashboard</a>'}
        <button class="btn btn-outline btn-sm" id="logout">Log out</button></div></div></header>`);
    on('logout',async () => {
        await request('/auth/logout','POST',{});
        go('login.html');
    });
    try {
        ({user:account,state} = await request('/workspace'));
        if (page === 'dashboard') initDashboard();
        else if (page.startsWith('database')) initDatabase();
        else initSetup();
    } catch (err) {
        console.error(err);
        main.innerHTML = `<section class="card"><h2>Could not open this page</h2><p>${esc(err.message)}</p>
            <a class="back-link mt-3" href="dashboard.html">Return to dashboard</a></section>`;
    }
});


// A restored page may predate the last edit made in another stage.
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
