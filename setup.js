'use strict';
const stages = [
    ['settings','Week settings'], ['timetable','Timetable'], ['availability','Availability'],
    ['upload','Exam sessions'], ['parse-confirm','Review exams'], ['allocation','Allocations'], ['final','Final schedule']
];
const stageIndex = stages.findIndex(([name]) => name === page);
const stageURL = stage => weekLink(stage, weekId);
const schoolOnly = page === 'timetable' && query.has('school');
const cycleName = index => 'Week ' + String.fromCharCode(65+index);
let saveStage = async () => {};

function initSetup() {
    if (weekId && !currentWeek()) throw new Error('This exam week could not be found.');
    if (!weekId && page !== 'settings' && !schoolOnly) {
        throw new Error('Choose an exam week from the dashboard first.');
    }
    if (!schoolOnly) {
        const week = currentWeek();
        $('app').classList.add('setup');
        main.insertAdjacentHTML('beforebegin', `<aside>
            <p class="eyebrow">Exam week</p>
            <h3>${week ? esc(labelWeek(week)) : 'New exam week'}</h3>
            ${week?.startDate ? `<p class="date">${week.startDate} – ${week.endDate}</p>` : ''}
            <div class="steps-label">Step ${stageIndex + 1} of ${stages.length}</div>
            <progress max="${stages.length}" value="${stageIndex+1}" aria-label="Current setup stage"></progress>
            <nav aria-label="Exam week setup">${stages.map(([name,label], i) => `
                <a href="${stageURL(name)}" ${i === stageIndex ? 'aria-current="step"' : ''} class="${i < stageIndex ? 'past' : ''}">
                    <span>${i+1}</span>${label}
                </a>`).join('')}</nav>
        </aside>`);
        main.querySelectorAll('a[href]').forEach(a => {
            const stage = a.getAttribute('href').split('.')[0];
            if (stages.some(([name]) => name === stage)) a.href = stageURL(stage);
        });
        $('app').addEventListener('click', e => {
            const a = e.target.closest('a');
            if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
            const dest = a.pathname.split('/').pop().split('.')[0];
            if (!stages.some(([name]) => name === dest)) return;
            e.preventDefault();
            if (dest !== page) perform(async () => {
                await saveStage();
                go(stageURL(dest));
            });
        });
    }
    ({settings:initSettings, timetable:initTimetable, availability:initAvailability, upload:initUpload,
        'parse-confirm':initReview, allocation:initAllocation, final:initAllocation})[page]();
}

function initSettings() {
    const w = currentWeek();
    if (w) {
        $('ew-name').value = w.name;
        $('ew-start').value = w.startDate;
        $('ew-end').value = w.endDate;
        $('ew-timezone').value = w.timezone;
    }
    saveStage = async () => {
        const fields = {name:value('ew-name'), startDate:value('ew-start'), endDate:value('ew-end'), timezone:value('ew-timezone')};
        if (w && Object.keys(fields).every(k => fields[k] === w[k])) return;
        weekId = await change(w ? '/exam-weeks/' + weekId : '/exam-weeks', w ? 'PUT' : 'POST',fields);
        history.replaceState(null,'',stageURL('settings'));
    };
    on('exam-settings-form', async () => {
        check(value('ew-name'), 'Name this exam week.');
        await saveStage();
        go(stageURL('timetable'), 'Exam week saved.');
    }, 'submit');
}

function initTimetable() {
    const cycle = structuredClone(state.cycle);
    let week = 0, day = 0, copyIndex;
    let first = currentWeek()?.cycleIndex || 0;
    let dirty = false;
    const selected = () => cycle[week][day];
    if (schoolOnly) {
        $('week-options').hidden = true;
        $('save-timetable').textContent = 'Save timetable';
        $('timetable-back').href = 'dashboard.html';
    }
    $('align').checked = !!currentWeek()?.align;
    $('align').onchange = () => dirty = true;
    $('start-cycle').onchange = e => { dirty = true; first = Number(e.target.value); };
    function render() {
        const options = cycle.map((_,i) => `<option value="${i}">${cycleName(i)}</option>`).join('');
        $('cycle-week').innerHTML = $('start-cycle').innerHTML = options;
        $('cycle-week').value = week;
        $('start-cycle').value = first;
        $('remove-week').hidden = cycle.length === 1;
        $('add-week').disabled = cycle.length === 26;
        $('day-tabs').innerHTML = cycle[week].map((d,i) => `
            <button aria-pressed="${i===day}" data-day="${i}">${Schedule.days[i].slice(0,3)}
                <small>${esc(d.code)} · ${count(d.periods.length,'period')}</small>
            </button>`).join('');
        const {code, periods} = selected();
        $('day-code').value = code;
        $('copy-day').disabled = !periods.length;
        $('period-list').innerHTML = periods.length ? `<div class="period-row period-label" aria-hidden="true">
                <span>Period</span><span>Start</span><span>End</span><span></span></div>` +
            periods.map(({start,end},i) => `<div class="period-row" data-index="${i}">
                <strong class="period-code">${i+1}(${esc(code)})</strong>
                <input type="time" value="${start}" data-field="start" aria-label="Period ${i+1} start">
                <input type="time" value="${end}" data-field="end" aria-label="Period ${i+1} end">
                <div class="inline-flex gap-2">
                    <button class="link" data-copy="${i}" aria-label="Copy period ${i+1}">Copy…</button>
                    <button class="delete" data-remove="${i}" aria-label="Remove period ${i+1}">${icon('delete')}</button>
                </div></div>`).join('') :
            `<p class="placeholder">No lessons set for ${Schedule.days[day]}. Add a period or copy another day here.</p>`;
    }
    $('day-code').oninput = e => {
        dirty = true;
        const code = selected().code = e.target.value.trim().toUpperCase();
        document.querySelectorAll('.period-code').forEach((el,i) => el.textContent = `${i+1}(${code})`);
        $('day-tabs').children[day].lastElementChild.textContent = code + ' · ' + count(selected().periods.length,'period');
    };
    $('cycle-week').onchange = e => { week = Number(e.target.value); render(); };
    $('day-tabs').onclick = e => {
        const b = e.target.closest('button');
        if (b) { day = Number(b.dataset.day); render(); }
    };
    $('add-week').onclick = () => {
        dirty = true;
        week = cycle.length;
        cycle.push(Schedule.newCycleWeek(week));
        render();
    };
    $('remove-week').onclick = () => {
        if (!confirm(`Remove ${cycleName(cycle.length-1)}? Exam weeks starting there will start in Week A.`)) return;
        dirty = true;
        cycle.pop();
        week = Math.min(week,cycle.length - 1);
        if (first >= cycle.length) first = 0;
        render();
    };
    $('add-period').onclick = () => {
        const periods = selected().periods;
        const start = periods.at(-1)?.end || '08:00';
        if (start === '23:59') return toast('There is no time left in this day.');
        const [h,m] = start.split(':').map(Number);
        const end = new Date(Math.min(1439, h*60+m+50)*60000).toISOString().slice(11,16);
        dirty = true;
        periods.push({start,end});
        render();
    };
    $('period-list').oninput = e => {
        dirty = true;
        selected().periods[e.target.closest('[data-index]').dataset.index][e.target.dataset.field] = e.target.value;
    };
    $('period-list').onclick = e => {
        const button = e.target.closest('button');
        if (!button) return;
        if (button.hasAttribute('data-copy')) openCopy(Number(button.dataset.copy));
        else { dirty = true; selected().periods.splice(Number(button.dataset.remove),1); render(); }
    };
    $('copy-day').onclick = () => openCopy(null);
    function openCopy(index) {
        copyIndex = index;
        const whole = index === null;
        $('copy-title').textContent = whole ? 'Copy ' + Schedule.days[day] : `Copy ${index+1}(${selected().code})`;
        $('copy-hint').textContent = whole ? 'Replace all periods on selected days. Each day keeps its own code.' :
            'Insert this lesson by time, replacing a single overlapping lesson. Periods are numbered in time order.';
        $('copy-error').hidden = true;
        $('copy-all').checked = false;
        $('copy-all').indeterminate = false;
        $('copy-targets').innerHTML = cycle.map((days,w) => `<h3>${cycleName(w)}</h3><div class="flex gap-3">${
            days.map(({code},d) => `<label class="check"><input type="checkbox" data-week="${w}" data-day="${d}"
                ${week === w && day === d ? 'disabled' : ''}>${Schedule.days[d].slice(0,3)} (${esc(code)})</label>`).join('')}</div>`).join('');
        $('copy-dialog').showModal();
    }
    $('copy-targets').onchange = () => {
        const boxes = [...document.querySelectorAll('#copy-targets input:enabled')];
        $('copy-all').checked = boxes.every(el => el.checked);
        $('copy-all').indeterminate = !$('copy-all').checked && boxes.some(el => el.checked);
    };
    $('copy-all').onchange = e => document.querySelectorAll('#copy-targets input:enabled').forEach(b => b.checked = e.target.checked);
    $('cancel-copy').onclick = () => $('copy-dialog').close();
    $('apply-copy').onclick = () => {
        try {
            const targets = [...document.querySelectorAll('#copy-targets input:checked')];
            check(targets.length,'Select at least one day.');
            const updates = targets.map(({dataset}) => {
                const dest = cycle[dataset.week][dataset.day];
                if (copyIndex === null) return [dest, structuredClone(selected().periods)];
                const period = selected().periods[copyIndex];
                const keep = dest.periods.filter(p => !Schedule.overlap(p, period));
                check(keep.length >= dest.periods.length-1, `This period overlaps multiple lessons on ${dest.code}. Edit that day first.`);
                return [dest, [...keep,{...period}].sort((a,b) => a.start.localeCompare(b.start))];
            });
            updates.forEach(([dest,periods]) => dest.periods = periods);
            dirty = true;
            $('copy-dialog').close();
            render();
            toast(`Copied to ${count(targets.length,'day')}. Save to apply changes.`);
        } catch (err) {
            $('copy-error').textContent = err.message;
            $('copy-error').hidden = false;
        }
    };
    saveStage = async () => {
        if (!dirty) return;
        await change('/timetable','PUT',{cycle: Schedule.validateTimetable(cycle),weekId,cycleIndex:first,align:$('align').checked});
        dirty = false;
    };
    on('save-timetable', async () => {
        await saveStage();
        go(schoolOnly ? 'dashboard.html' : stageURL('availability'), 'Timetable saved.');
    });
    render();
}

function classWarnings() {
    const codes = new Set(state.cycle.flat().flatMap(day => day.periods.map((_,i) => `${i+1}(${day.code})`)));
    const emails = new Set(state.teachers.map(t => t.email));
    const unknown = new Set(), missing = new Set();
    for (const row of state.classes) {
        if (!emails.has(row.email)) unknown.add(row.email);
        for (const code of row.codes) if (!codes.has(code)) missing.add(code);
    }
    const warnings = [];
    const sample = set => [...set].slice(0,5).join(', ') + (set.size > 5 ? '…' : '');
    if (unknown.size) warnings.push(`Unmatched teacher emails — ${sample(unknown)}.`);
    if (missing.size) warnings.push(`Periods missing from the timetable — ${sample(missing)}.`);
    return warnings.length ? warnings.join(' ') + ' Unmatched entries cannot block assignments.' : '';
}

function initAvailability() {
    const rules = () => currentWeek().rules;
    const option = t => `<option value="${t.id}">${esc(t.name)} ${t.email ? '· ' + esc(t.email) : ''}</option>`;
    $('manage-teachers').href = stageURL('database');
    $('avail-teacher-select').innerHTML = '<option value="">Select teacher</option>' + state.teachers.map(option).join('');
    on('class-template', () => downloadCSV('class_availability',
        'Class code,year group,teacher email,period codes\nEconomics,Y12,jane@example.org,"1(TA,THA,TB,THB) 2(WA) 5(MA,FB) 7(MB,WB)"'));
    on('import-classes', async () => {
        const csv = await readCSV('class-file');
        const rows = Schedule.parseClasses(csv);
        if (state.classes.length && !confirm(`Replace all imported classes with ${count(rows.length,'row')} and reset year-group selections in all weeks? Manual time off and teacher overrides will stay.`)) {
            toast('Import cancelled.');
            return;
        }
        toast('Generating class availability…', 65);
        await change('/classes','PUT',{csv});
        $('class-file').value = '';
        renderClasses();
        toast(`Replaced class availability with ${count(rows.length,'row')}.`);
    });

    function renderClasses() {
        const warnings = classWarnings();
        const rows = state.classes;
        $('class-info').innerHTML = `<p class="text-muted mt-3 mb-3">${rows.length ? count(rows.length,'class row') + ' imported' : 'No class timetable imported yet.'}</p>
            ${warnings ? `<p class="warning">${esc(warnings)}</p>` : ''}`;
        $('class-preview').innerHTML = rows.length ? `<table><thead><tr><th>Class</th><th>Year</th><th>Teacher email</th><th>Expanded period codes</th></tr></thead>
            <tbody>${rows.map(row => `<tr><td>${esc(row.name)}</td><td>${esc(row.year)}</td><td>${esc(row.email)}</td>
                <td>${row.codes.map(code => `<span class="code ${rules().excluded.includes(Schedule.expression(row.year,code)) ? 'cancelled':''}">${esc(code)}</span>`).join(' ')}</td></tr>`).join('')}</tbody></table>` : '';
        $('grade-card').hidden = !rows.length;
        const groups = new Map();
        for (const row of rows) {
            if (!groups.has(row.year)) groups.set(row.year,new Set());
            row.codes.forEach(code => groups.get(row.year).add(code));
        }
        const expanded = new Set([...document.querySelectorAll('#grades details[open]')].map(el => el.dataset.year));
        $('grades').innerHTML = [...groups].map(([year,codes]) => {
            const active = [...codes].filter(code => !rules().excluded.includes(Schedule.expression(year,code)));
            return `<div class="grade">
                <label class="check"><input type="checkbox" data-year="${esc(year)}" ${checked(active.length === codes.size)}
                    data-part="${active.length > 0 && active.length < codes.size}">${esc(year)}</label>
                <details data-year="${esc(year)}" ${expanded.has(year) ? 'open' : ''}>
                    <summary>${active.length ? `${active.length} of ${codes.size} periods running` : 'Classes cancelled'}</summary>
                    <div class="flex gap-3">${[...codes].map(code => `<label class="check">
                        <input type="checkbox" data-key="${esc(Schedule.expression(year,code))}" ${checked(active.includes(code))}>${esc(code)}</label>`).join('')}</div>
                </details></div>`;
        }).join('');
        document.querySelectorAll('[data-part=true]').forEach(input => input.indeterminate = true);
    }
    async function update(changes) {
        try {
            await change('/exam-weeks/' + weekId + '/availability','PUT',{rules:{...rules(),...changes}});
            toast('Availability saved.');
        } finally {
            if (changes.excluded) renderClasses();
            renderTeachers();
        }
    }
    $('grades').onchange = e => perform(() => {
        const input = e.target;
        const keys = input.dataset.key ? [input.dataset.key] :
            [...input.closest('.grade').querySelectorAll('[data-key]')].map(el => el.dataset.key);
        const excluded = new Set(rules().excluded);
        for (const key of keys) input.checked ? excluded.delete(key) : excluded.add(key);
        return update({excluded:[...excluded]});
    });
    on('restore-classes', () => update({excluded:[]}));
    function renderTeachers() {
        const {forced,allAvailable,slots} = rules();
        $('all-available').checked = allAvailable;
        const term = value('teacher-filter').toLowerCase();
        $('force-list').innerHTML = state.teachers.filter(t => (t.name+' '+t.email).toLowerCase().includes(term)).map(t => `
            <label class="teacher-line">
                <span>${esc(t.name)} <small>${esc(t.email)}</small></span>
                <span class="check"><input type="checkbox" value="${t.id}" ${checked(allAvailable || forced.includes(t.id))}
                    ${allAvailable ? 'disabled' : ''}>Force available</span>
            </label>`).join('') || `<p class="text-muted mt-3">${term ? 'No teachers found.' : 'Add teachers in the teacher database first.'}</p>`;
        $('avail-list').innerHTML = slots.map((slot,i) => `<div class="teacher-line">
            <span>${esc(teacher(slot.teacherId).name)} · ${formatTime(slot.start)} – ${formatTime(slot.end)}</span>
            <button data-slot="${i}" class="link">Remove</button></div>`).join('');
    }
    $('teacher-filter').oninput = renderTeachers;
    $('all-available').onchange = e => perform(() => update({allAvailable:e.target.checked}));
    $('force-list').onchange = e => perform(() => {
        const forced = new Set(rules().forced);
        e.target.checked ? forced.add(e.target.value) : forced.delete(e.target.value);
        return update({forced:[...forced]});
    });
    on('add-avail-btn', async () => {
        const teacherId = value('avail-teacher-select'), start = value('avail-start'), end = value('avail-end');
        check(teacherId && start && start < end, 'Select a teacher and a valid time range.');
        await update({slots:[...rules().slots,{teacherId,start,end}]});
        $('avail-start').value = $('avail-end').value = '';
    });
    $('avail-list').onclick = e => {
        if (e.target.hasAttribute('data-slot')) perform(() => update({
            slots:rules().slots.filter((_,i) => i !== Number(e.target.dataset.slot))
        }));
    };
    renderClasses();
    renderTeachers();
}

function subjectOptions(id) {
    const subjects = new Set(state.teachers.flatMap(t => t.subjects));
    $(id).innerHTML = [...subjects].sort().map(subject => `<option value="${esc(subject)}"></option>`).join('');
}
function examFromForm(prefix) {
    const read = field => value(prefix + field);
    return Schedule.normalizeExam({name:read('name'), subject:read('subject'),studentCount:read('students'),
        type:read('type'),start:read('start'),end:read('end')});
}
function clearExam(prefix) {
    for (const field of ['name','subject','students','start','end']) $(prefix + field).value = '';
}
async function saveExams(exams) {
    await change('/exam-weeks/' + weekId + '/exams','PUT',{exams});
}
function initUpload() {
    subjectOptions('subject-list');
    document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => {
        for (const btn of document.querySelectorAll('[data-tab]')) {
            btn.classList.toggle('active',btn === button);
            $('upload-' + btn.dataset.tab).classList.toggle('hidden',btn !== button);
        }
    });
    function render() {
        const exams = currentWeek().exams;
        $('manual-exam-list').innerHTML = exams.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Exam</th><th>Subject</th><th>Students</th><th>Time</th><th></th></tr></thead><tbody>
            ${exams.map((exam,i) => `<tr><td>${esc(exam.name)}</td><td>${esc(exam.subject)}</td>
                <td>${exam.studentCount}</td><td>${timeRange(exam)}</td><td><button class="link" data-remove="${i}">Remove</button></td></tr>`).join('')}
            </tbody></table></div>` : '<p class="text-muted">No exams added yet.</p>';
    }
    render();
    on('download-template-btn', () => {
        const date = currentWeek().startDate || new Date().toISOString().slice(0,10);
        downloadCSV('exam_template', `Subject,ExamName,Type,StudentCount,StartTime,EndTime\nMathematics,Math Final,internal,45,${date} 09:00,${date} 11:00\nPhysics,Physics Midterm,external,32,${date} 13:00,${date} 15:00`);
    });
    on('parse-csv-btn', async () => {
        const rows = Schedule.csvTable(await readCSV('csv-file'), ['subject']);
        const exams = rows.map((row,i) => {
            try {
                return Schedule.normalizeExam({
                    subject:row.subject, name:row.examname || row['exam name'] || row.name, type:row.type?.toLowerCase(),
                    studentCount:row.studentcount || row['student count'] || row.students || row.count,
                    start:row.starttime || row['start time'] || row.start, end:row.endtime || row['end time'] || row.end
                });
            } catch (err) { throw new Error(`Row ${i+2} — ${err.message}`); }
        });
        await saveExams([...currentWeek().exams,...exams]);
        go(stageURL('parse-confirm'), `Added ${count(exams.length,'exam')}.`);
    });
    on('add-manual-btn', async () => {
        await saveExams([...currentWeek().exams, examFromForm('manual-')]);
        clearExam('manual-');
        render();
        toast('Exam saved.');
    });
    $('manual-exam-list').onclick = e => {
        if (e.target.hasAttribute('data-remove')) perform(async () => {
            await saveExams(currentWeek().exams.filter((_,i) => i !== Number(e.target.dataset.remove)));
            render();
            toast('Exam removed.');
        });
    };
    on('confirm-upload-btn', () => {
        check(currentWeek().exams.length, 'Add or import exams first.');
        go(stageURL('parse-confirm'));
    });
}

function initReview() {
    subjectOptions('subject-list-parse');
    let exams = structuredClone(currentWeek().exams);
    let dirty = false;
    function preview() {
        const week = currentWeek();
        const warnings = classWarnings();
        const sections = Schedule.sectionsFor({...week, exams:exams.map(e => ({...e,...Schedule.normalizeExam(e)}))},state.cycle);
        $('block-preview').innerHTML = `<div class="preview">
            <strong>${count(sections.length,'invigilation block')}</strong> · ${week.align ? 'Aligned with lessons' : 'Standard blocks'}
            <a class="back-link" href="${stageURL('timetable')}">Change</a>
            <p>${sections.length ? sections.slice(0,5).map(s => `${esc(s.name)} · ${timeRange(s)} ${s.codes.join(' ')}`).join('<br>') : 'Add an exam to see the blocks.'}
            ${sections.length > 5 ? `<br>+ ${sections.length-5} more` : ''}</p></div>
            ${warnings ? `<p class="warning">${esc(warnings)}</p>` : ''}`;
    }
    function render() {
        $('parse-table-body').innerHTML = exams.map((e,i) => {
            const field = (key,type,label,extra='') => `<td><input type="${type}" data-field="${key}" value="${esc(e[key])}"
                aria-label="Exam ${i+1} ${label}" ${extra}></td>`;
            return `<tr data-index="${i}"><td>${i+1}</td>
                ${field('subject','text','subject','list="subject-list-parse"')}${field('name','text','name')}
                <td><select data-field="type" aria-label="Exam ${i+1} type"><option value="internal">Internal</option>
                    <option value="external" ${e.type === 'external' ? 'selected' : ''}>External</option></select></td>
                ${field('studentCount','number','students','min="1"')}
                ${field('start','datetime-local','start')}${field('end','datetime-local','end')}
                <td><button data-remove="${i}" class="delete" aria-label="Remove exam ${i+1}">${icon('delete')}</button></td></tr>`;
        }).join('') || '<tr><td colspan="8">No exams yet. Add one below or upload a CSV.</td></tr>';
        try { preview(); } catch (err) { $('block-preview').textContent = err.message; }
        $('confirm-parse-btn').textContent = currentWeek().allocation ? 'Regenerate allocations →' : 'Generate allocations →';
    }
    render();
    $('parse-table-body').oninput = e => {
        const input = e.target;
        if (!input.dataset.field) return;
        exams[input.closest('tr').dataset.index][input.dataset.field] = input.value;
        dirty = true;
        try { preview(); } catch (err) { $('block-preview').textContent = err.message; }
    };
    saveStage = async () => {
        if (!dirty) return;
        await saveExams(exams);
        exams = structuredClone(currentWeek().exams);
        dirty = false;
        render();
    };
    $('parse-table-body').onclick = e => {
        const btn = e.target.closest('[data-remove]');
        if (btn) perform(async () => {
            const next = exams.filter((_,i) => i !== Number(btn.dataset.remove));
            await saveExams(next);
            exams = structuredClone(currentWeek().exams);
            dirty = false;
            render();
            toast('Exam removed.');
        });
    };
    on('parse-add-exam-btn', async () => {
        await saveExams([...exams,examFromForm('parse-add-')]);
        exams = structuredClone(currentWeek().exams);
        dirty = false;
        clearExam('parse-add-');
        render();
        toast('Exam saved.');
    });
    on('save-exams', async () => { await saveStage(); toast('Exams saved.'); });
    on('confirm-parse-btn', async () => {
        check(exams.length, 'Add at least one exam.');
        check(state.teachers.length, 'Add teachers in the teacher database first.');
        check(currentWeek().name && currentWeek().startDate && currentWeek().endDate, 'Complete the week settings first.');
        if (currentWeek().allocation && !confirm('Generate a new allocation? This will replace the current assignments, including manual edits.')) return;
        await saveStage();
        const startedAt = performance.now();
        toast('Generating allocations…', 0);
        await frame();
        let assignments, last = performance.now();
        for (const step of Schedule.generate(state,currentWeek())) {
            assignments = step.assignments;
            if (performance.now()-last > 32 || step.done === step.total) {
                toast(`Generating allocations · ${step.done} of ${step.total} blocks`, step.done/step.total*90);
                await frame();
                last = performance.now();
            }
        }
        await saveAssignments(assignments,false);
        toast('Allocations saved', 100);
        // Give the progress bar time to paint even on a one-block run.
        const remaining = 450 - (performance.now() - startedAt);
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
        go(stageURL('allocation'),'Allocations generated and saved.');
    });
}

async function saveAssignments(assignments,final) {
    await change('/allocations','POST',{examWeekId:weekId,assignments,final});
}

function initAllocation() {
    main.insertAdjacentHTML('afterbegin', '<h1 class="print-heading">' + esc(labelWeek(currentWeek())) + ' · ' + esc(currentWeek().timezone) + '</h1>');
    const finalPage = page === 'final';
    const prefix = finalPage ? 'final' : 'alloc';
    const info = $('allocation-info');
    let editing = !finalPage && query.has('edit');
    const allocation = () => currentWeek().allocation;
    if (!allocation()) {
        $('allocation-content').hidden = true;
        $('alloc-status').hidden = true;
        info.innerHTML = `<p class="text-muted">This week has no allocations yet.</p>
            <a class="btn btn-primary mt-4" href="${stageURL('parse-confirm')}">Review exams &amp; generate →</a>`;
        return;
    }
    function setMode(teachers) {
        $(prefix + '-exam-view').classList.toggle('hidden',teachers);
        $(prefix + '-teacher-view').classList.toggle('hidden',!teachers);
        document.querySelectorAll('.mode-toggle button').forEach((btn,i) => {
            btn.classList.toggle('active', Boolean(i) === teachers);
            btn.setAttribute('aria-pressed', Boolean(i) === teachers);
        });
    }
    document.querySelectorAll('.mode-toggle button').forEach((btn,i) => btn.onclick = () => setMode(Boolean(i)));
    function render() {
        const {sections,assignments,final} = allocation();
        $('alloc-status').textContent = final ? 'Confirmed' : 'Draft';
        const totals = new Map(state.teachers.map(t => [t.id,{...t,hours:0,sessions:[]}]));
        const {conflict,book} = Schedule.constraints(state,currentWeek());
        for (const section of sections) {
            for (const id of assignments[section.id]) {
                const row = totals.get(id);
                row.hours += Schedule.hours(section);
                row.sessions.push(`${esc(section.name)} · ${timeRange(section)}`);
                book(id, section, 'Already assigned');
            }
        }
        let shortage = 0;
        $(prefix + '-exam-body').innerHTML = sections.map((s,i) => {
            const ids = assignments[s.id];
            const missing = Math.max(0,Schedule.required(s)-ids.length);
            shortage += missing;
            const names = ids.map(id => `<span class="avail-tag">${esc(teacher(id).name)}
                ${editing ? `<button class="remove" data-remove="${id}" aria-label="Remove ${esc(teacher(id).name)}">×</button>` : ''}</span>`).join(' ');
            const options = editing ? state.teachers.filter(t => !conflict(t,s)) : [];
            return `<tr data-index="${i}">
                <td><strong>${esc(s.name)}</strong><small>${esc(s.subject)} · ${s.type}</small></td>
                <td class="block-time">${s.start.slice(0,10)}<small>${s.start.slice(11)} – ${s.end.slice(11)}</small></td>
                <td>${s.codes.join(', ') || '—'}</td><td>${s.studentCount}</td>
                <td class="alloc-tags">${names}${missing ? `<small class="short">${missing} still needed</small>` : ''}
                ${editing ? `<select class="add-teacher-select" aria-label="Add teacher to block ${i+1}" ${options.length ? '' : 'disabled'}>
                    <option value="">${options.length ? 'Add teacher…' : 'No eligible teachers'}</option>
                    ${options.map(t => `<option value="${t.id}">${esc(t.name)} ${t.email ? '· ' + esc(t.email) : ''}</option>`).join('')}</select>` : ''}</td>
            </tr>`;
        }).join('');
        const teachers = [...totals.values()].sort((a,b) => b.hours-a.hours);
        $(prefix + '-teacher-body').innerHTML = teachers.map(t =>
            `<tr><td>${esc(t.name)}</td><td>${t.hours.toFixed(2)}</td><td>${t.sessions.join('<br>') || '—'}</td></tr>`).join('');
        const max = Math.max(1,...teachers.map(t => t.hours));
        $('bar-chart').innerHTML = teachers.map(t => `<div class="bar-row"><span class="label">${esc(t.name)}</span>
            <div class="track"><div class="fill" style="width:${100*t.hours/max}%"></div></div>
            <span class="hours">${t.hours.toFixed(2)}</span></div>`).join('');
        info.innerHTML = `${finalPage && !final ? `<p class="preview">This is a draft. <a class="back-link" href="${stageURL('allocation')}">Review and confirm →</a></p>` : ''}
            ${shortage ? `<p class="warning">${count(shortage,'invigilator slot')} unfilled. Review availability or add teachers.</p>` : ''}
            ${editing ? '<p class="text-muted mb-3">Only eligible teachers are listed. Each edit saves immediately.</p>' : ''}`;
        if (!finalPage) $('edit-alloc-btn').textContent = editing ? 'Done editing' : 'Edit allocations';
    }
    render();
    if (finalPage) {
        $('edit-final-btn').onclick = () => go(stageURL('allocation') + '&edit=1');
        on('print-exam-btn', () => { setMode(false); return printSchedule(); });
        on('print-teacher-btn', () => { setMode(true); return printSchedule(); });
        on('email-alloc-btn', async () => {
            toast('Generating email preview…', null);
            await frame();
            const {assignments, sections} = allocation();
            const assigned = new Set(sections.flatMap(section => assignments[section.id]));
            check(assigned.size, 'Assign a teacher before previewing messages.');
            const select = $('email-teacher');
            select.innerHTML = [...assigned].map(id => {
                const t = teacher(id);
                return `<option value="${id}">${esc(t.name)} · ${esc(t.email || 'No email')}</option>`;
            }).join('');
            function preview() {
                const lines = sections.filter(s => assignments[s.id].includes(select.value))
                    .map(s => `${timeRange(s)} · ${esc(s.name)}`).join('<br>');
                $('email-message').innerHTML = `<strong>Invigilation duties · ${esc(labelWeek(currentWeek()))}</strong>
                    <p>Dear ${esc(teacher(select.value).name)},</p>
                    <p>Your assigned sessions are listed below in school time (${esc(currentWeek().timezone)}).</p>
                    <p>${lines}</p><p>Thank you,<br>Exams Office</p>`;
            }
            select.onchange = preview;
            preview();
            $('close-email').onclick = () => $('email-preview').close();
            $('toast').classList.remove('show');
            $('email-preview').showModal();
        });
        return;
    }
    $('edit-alloc-btn').onclick = () => {
        editing = !editing;
        setMode(false);
        render();
    };
    function edit(target, id, add) {
        if (!editing || !id) return;
        const {sections,assignments} = allocation();
        const section = sections[target.closest('tr').dataset.index];
        const next = structuredClone(assignments);
        if (add) next[section.id].push(id);
        else next[section.id] = next[section.id].filter(t => t !== id);
        perform(async () => {
            try {
                await saveAssignments(next,false);
                toast('Allocation saved.');
            } finally { render(); }
        });
    }
    $('alloc-exam-body').onchange = e => edit(e.target,e.target.value,true);
    $('alloc-exam-body').onclick = e => edit(e.target,e.target.dataset.remove,false);
    on('final-confirm-btn', async () => {
        if (document.querySelector('.short') && !confirm('Some invigilator slots are empty. Confirm this incomplete schedule?')) return;
        await saveAssignments(allocation().assignments,true);
        go(stageURL('final'),'Allocations confirmed.');
    });
}
