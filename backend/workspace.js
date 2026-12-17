const {isDeepStrictEqual} = require('node:util');
const {randomUUID} = require('node:crypto');
const S = require('./public/schedule');
const {check} = S;

function emptyWorkspace() {
    return {revision: 0, teachers: [], cycle: [S.newCycleWeek(0)], classes: [], weeks: []};
}

function findWeek(state, id) {
    const week = state.weeks.find(w => w.id === id);
    check(week, 'Exam week not found.');
    return week;
}

function saveTeacher(state, fields, id = randomUUID()) {
    const name = String(fields.name || '').trim(), email = S.emailKey(fields.email);
    const yearsAtSchool = Number(fields.yearsAtSchool || 0), teachingHours = Number(fields.teachingHours || 0);
    check(name, 'Each teacher needs a name.');
    check(!email || /^[^\s@,]+@[^\s@,]+$/.test(email), `Invalid email for ${name}.`);
    check(!email || !state.teachers.some(t => t.id !== id && t.email === email), `${email} is already in the teacher database.`);
    check([yearsAtSchool, teachingHours].every(n => Number.isFinite(n) && n >= 0), 'Invalid teaching hours or years.');
    const subjects = (fields.subjects || []).map(s => s.trim()).filter(Boolean);
    const teacher = {id, name, email, subjects, yearsAtSchool, teachingHours};
    const index = state.teachers.findIndex(t => t.id === id);
    if (index === -1) state.teachers.push(teacher);
    else state.teachers[index] = teacher;
    return teacher;
}

function saveSettings(state, fields, id) {
    const {startDate = '', endDate = '', timezone = 'UTC+0'} = fields;
    const name = String(fields.name || '').trim();
    if (startDate) S.dateTime(startDate + 'T00:00');
    if (endDate) S.dateTime(endDate + 'T00:00');
    check(!startDate || !endDate || startDate <= endDate, 'End date must be on or after the start date.');
    check(/^UTC[+-]\d{1,2}$/.test(timezone) && Math.abs(Number(timezone.slice(3))) <= 14, 'Invalid timezone.');
    const week = id ? findWeek(state, id) : {
        id: randomUUID(), exams: [], allocation: null, cycleIndex: 0, align: false,
        rules: {allAvailable: false, forced: [], excluded: [], slots: []}
    };
    if (!id) state.weeks.unshift(week);
    Object.assign(week, {name, startDate, endDate, timezone});
    return week;
}

function saveExams(week, exams) {
    const existing = new Set(week.exams.map(e => e.id));
    week.exams = exams.map((e, i) => {
        try {
            if (e.id) check(existing.delete(e.id), 'Duplicate or unknown exam.');
            return {id: e.id || randomUUID(), ...S.normalizeExam(e)};
        } catch (err) { throw new Error(`Exam ${i + 1} — ${err.message}`); }
    });
}

function saveRules(state, week, rules) {
    const known = new Set(state.teachers.map(t => t.id));
    const keys = new Set(state.classes.flatMap(row => row.codes.map(c => S.expression(row.year, c))));
    const {allAvailable, forced, excluded, slots} = rules;
    check(typeof allAvailable === 'boolean' && forced.every(id => known.has(id)) &&
        excluded.every(key => keys.has(key)), 'Invalid availability selection.');
    week.rules = {allAvailable, forced, excluded, slots: slots.map(slot => {
        const start = S.dateTime(slot.start), end = S.dateTime(slot.end);
        check(known.has(slot.teacherId) && start < end, 'Select a teacher and an increasing time range.');
        return {teacherId: slot.teacherId, start, end};
    })};
}

// Always derive blocks from the saved exams. A client cannot shorten a block to hide an overlap.
function saveAllocation(state, week, body) {
    check(week.name && week.startDate && week.endDate, 'Complete the exam week settings first.');
    check(week.exams.length, 'Add exams before generating allocations.');
    check(week.exams.every(e => e.start.slice(0,10) >= week.startDate && e.end.slice(0,10) <= week.endDate),
        'Some exams fall outside this week. Check the exam dates or change the dates in Settings.');
    const sections = S.sectionsFor(week, state.cycle);
    const assignments = body.assignments || body.allocations;
    check(assignments && Object.keys(assignments).length === sections.length, 'Expected one assignment list per block.');
    const teachers = new Map(state.teachers.map(t => [t.id, t]));
    const {conflict, book} = S.constraints(state, week);
    for (const section of sections) {
        const ids = assignments[section.id];
        check(Array.isArray(ids), 'Missing block assignments. Reload the page.');
        for (const id of ids) {
            const teacher = teachers.get(id);
            check(teacher, 'Unknown teacher.');
            const reason = conflict(teacher, section);
            check(!reason, `${teacher.name} cannot cover ${section.name}. ${reason}`);
            book(id, section, 'Already assigned to an overlapping block.');
        }
    }
    week.allocation = {sections, assignments, final: body.final === true};
}

// Keep manual edits for unchanged time ranges. Ask before dropping any affected duty.
function reconcile(state) {
    let removed = 0;
    const teachers = new Map(state.teachers.map(t => [t.id, t]));
    const key = s => [s.examId, s.start, s.end].join('/');
    for (const week of state.weeks) {
        const old = week.allocation;
        if (!old) continue;
        const previous = new Map(old.sections.map(s => [key(s), old.assignments[s.id]]));
        const sections = S.sectionsFor(week, state.cycle);
        const {conflict, book} = S.constraints(state, week);
        const assignments = {};
        let lost = 0;
        for (const s of sections) {
            assignments[s.id] = (previous.get(key(s)) || []).filter(id => {
                const t = teachers.get(id);
                if (!t || conflict(t, s)) { lost++; return false; }
                book(id, s, 'Already assigned.');
                return true;
            });
            previous.delete(key(s));
        }
        for (const ids of previous.values()) lost += ids.length;
        const same = isDeepStrictEqual(old.sections, sections);
        week.allocation = sections.length ? {sections, assignments, final: old.final && same && !lost} : null;
        removed += lost;
    }
    return removed;
}

module.exports = {emptyWorkspace, findWeek, saveTeacher, saveSettings, saveExams, saveRules, saveAllocation, reconcile};
