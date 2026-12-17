'use strict';
const {randomUUID} = require('node:crypto');
const S = require('./public/schedule');
const W = require('./workspace');

function parse(value) {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return value; }
}
function identifier(value) {
    const id = value == null ? '' : String(value);
    return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id) ? id : randomUUID();
}
function migrateDuty(state, week, old, final) {
    const assigned = old.assignments;
    S.check(assigned && typeof assigned === 'object', 'Unknown duties');
    const previous = old.sections || [];
    const blocks = S.sectionsFor(week, state.cycle);
    const assignments = {};
    const used = new Set();
    for (const b of blocks) {
        // Older versions kept an unsplit exam's ID and used the array index for some CSV imports.
        const candidates = previous.map((s,i) => ({s,i})).filter(({s,i}) =>
            !used.has(String(s.id || i)) &&
            S.dateTime(s.startTime || s.start) === b.start && S.dateTime(s.endTime || s.end) === b.end);
        const match = candidates.find(({s}) => [s.id, s.originalId, s.examId].some(id => id && [b.examId,b.id].includes(String(id))))
            || candidates.find(({s}) => (s.name || s.subject) === b.name && s.subject === b.subject);
        if (previous.length) S.check(match,'Could not match the original time block');
        const keys = [b.id, b.examId];
        if (match) keys.unshift(String(match.s.id || match.i));
        const key = keys.find(k => !used.has(k) && Object.hasOwn(assigned,k));
        S.check(key && Array.isArray(assigned[key]), 'Unmatched assignments');
        used.add(key);
        assignments[b.id] = assigned[key].map(String);
    }
    S.check(used.size === Object.keys(assigned).length,'Unmatched assignment list');
    W.saveAllocation(state,week,{assignments,final});
}
function convert({teachers,weeks}) {
    const state = W.emptyWorkspace();
    const warnings = [];
    for (const row of teachers) {
        try {
            const subjects = parse(row.subjects) || [];
            W.saveTeacher(state,{name:row.name, email:row.email,
                subjects:Array.isArray(subjects) ? subjects : String(subjects).split(/[,;]/),
                yearsAtSchool:row.years_at_school, teachingHours:row.teaching_hours}, identifier(row.id));
        } catch {
            warnings.push('A teacher record could not be converted. Check the original list for invalid or duplicate entries.');
        }
    }
    for (const row of weeks) {
        const data = parse(row.week_data);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            warnings.push('An exam week could not be decoded.');
            continue;
        }
        const name = String(data.name || 'Untitled exam week');
        let week;
        try {
            week = W.saveSettings(state,{name,startDate:data.startDate || '',endDate:data.endDate || '',
                timezone:data.timezone || 'UTC+0'});
        } catch {
            week = W.saveSettings(state,{name});
            warnings.push(name + ' — review the dates and timezone.');
        }
        week.id = identifier(row.id);
        let complete = Array.isArray(data.exams) || data.exams == null;
        const seen = new Set();
        for (const e of Array.isArray(data.exams) ? data.exams : []) {
            try {
                const id = identifier(e.id);
                const exam = S.normalizeExam({...e,subject:e.subject || e.name,type:String(e.type || 'internal').toLowerCase()});
                week.exams.push({...exam, id:seen.has(id) ? randomUUID() : id});
                seen.add(id);
                if (!e.subject) warnings.push(name + ' — verify the subject for ' + exam.name + '.');
            } catch { complete = false; }
        }
        const duties = data.finalAllocations || data.allocations;
        if (!complete) warnings.push(name + ' — one or more sessions need review. Check the original before allocating.');
        else if (duties) {
            try { migrateDuty(state,week,duties,Boolean(data.finalAllocations)); }
            catch { warnings.push(name + ' — original duties need review. This week has been kept as a draft.'); }
        }
    }
    state.weeks.reverse();
    if (teachers.length || weeks.length) state.legacy = {warnings:[...new Set(warnings)]};
    return state;
}
module.exports = {convert};
