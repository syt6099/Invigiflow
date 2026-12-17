// The browser and the API use the same rules and the same school-local timestamps.
const Schedule = (() => {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    const codePattern = /^[A-Z0-9_-]+$/;
    const emailKey = value => String(value || '').trim().toLowerCase();
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    const overlap = (a, b) => a.start < b.end && b.start < a.end;
    const required = section => Math.ceil(section.studentCount / 30);
    const stamp = ms => new Date(ms).toISOString().slice(0, 16);
    const ms = time => Date.parse(time + ':00Z');
    const hours = section => (ms(section.end) - ms(section.start)) / 3600000;
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    function dateTime(value) {
        const input = String(value || '').trim().replace(' ', 'T');
        const time = input.length === 19 ? input.replace(/:00$/, '') : input;
        check(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time) && Number.isFinite(ms(time)) &&
            stamp(ms(time)) === time, 'Enter a valid date and time in YYYY-MM-DD HH:mm format.');
        return time;
    }

    function newCycleWeek(index) {
        return ['M', 'T', 'W', 'TH', 'F'].map(prefix => ({
            code: prefix + String.fromCharCode(65 + index), periods: []
        }));
    }

    function validateTimetable(cycle) {
        check(Array.isArray(cycle) && cycle.length >= 1 && cycle.length <= 26, 'Use 1 to 26 cycle weeks.');
        const codes = new Set();
        return cycle.map((week, i) => {
            check(Array.isArray(week) && week.length === 5, 'Each week needs five weekdays.');
            return week.map(({code, periods}, j) => {
                code = String(code || '').trim().toUpperCase();
                const label = `Week ${i+1}, ${days[j]}`;
                check(codePattern.test(code), `${label} needs a day code using letters, numbers, hyphens or underscores.`);
                check(!codes.has(code), `${label} needs a unique day code. ${code} is already in use.`);
                codes.add(code);
                check(Array.isArray(periods), 'Invalid periods.');
                let last = '';
                return {code, periods: periods.map(({start, end}, k) => {
                    check(timePattern.test(start) && timePattern.test(end) && start < end,
                        `Check the times for ${label}, period ${k+1}.`);
                    check(last <= start, `Periods on ${label} must be in order without overlaps.`);
                    last = end;
                    return {start, end};
                })};
            });
        });
    }

    // Treat dates as wall-clock values. UTC arithmetic avoids browser DST and timezone shifts.
    function periodsOn(cycle, week, date) {
        const day = Date.parse(date) / 86400000;
        const weekday = (day + 3) % 7;
        if (weekday >= 5) return [];
        const first = Date.parse(week.startDate || date) / 86400000;
        const distance = Math.floor((day + 3) / 7) - Math.floor((first + 3) / 7);
        const index = ((distance + week.cycleIndex) % cycle.length + cycle.length) % cycle.length;
        const {code, periods} = cycle[index][weekday];
        return periods.map(({start, end}, i) => ({
            code: `${i + 1}(${code})`, start: date + 'T' + start, end: date + 'T' + end
        }));
    }

    // Quoted fields, escaped quotes, embedded line breaks, BOMs and CRLF.
    function csvTable(text, requiredHeaders) {
        const rows = [];
        let row = [], field = '', quoted = false, closed = false;
        text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (quoted) {
                if (c !== '"') field += c;
                else if (text[i + 1] === '"') { field += '"'; i++; }
                else { quoted = false; closed = true; }
            } else if (c === ',' || c === '\n') {
                row.push(field.trim());
                field = '';
                closed = false;
                if (c === '\n') {
                    if (row.some(Boolean)) rows.push(row);
                    row = [];
                }
            } else if (c === '"' && !field.trim() && !closed) {
                quoted = true;
            } else {
                check(c !== '"' && (!closed || /\s/.test(c)), `Invalid CSV quoting near row ${rows.length+1}.`);
                field += c;
            }
        }
        check(!quoted, 'Unclosed quote in the CSV.');
        const headers = (rows.shift() || []).map(s => s.toLowerCase().replace(/\s+/g, ' '));
        for (const name of requiredHeaders) {
            check(headers.includes(name), `Missing CSV column “${name}”.`);
        }
        check(new Set(headers).size === headers.length, 'Remove duplicate CSV columns.');
        check(rows.length, 'Add at least one CSV data row.');
        return rows.map((cells, index) => {
            // Some school exports omit quotes around grouped period codes.
            const p = headers.indexOf('period codes');
            if (cells.length > headers.length && p >= 0) {
                const group = cells.splice(p, cells.length - headers.length + 1);
                cells.splice(p, 0, group.join(','));
            }
            check(cells.length === headers.length, `Check the column count on CSV row ${index + 2}.`);
            return Object.fromEntries(headers.map((name, i) => [name, cells[i]]));
        });
    }

    function expandCodes(value) {
        const codes = new Set();
        let rest = value.toUpperCase().trim();
        while (rest) {
            const match = /^([1-9]\d*)\s*\(([^()]+)\)/.exec(rest);
            check(match, `Invalid period expression “${rest.slice(0, 40)}”.`);
            for (let code of match[2].split(',')) {
                code = code.trim();
                check(codePattern.test(code), 'Invalid day code in period expression.');
                codes.add(`${match[1]}(${code})`);
            }
            rest = rest.slice(match[0].length).trimStart().replace(/^[,;]\s*(?=\d)/, '');
        }
        check(codes.size, 'Missing period codes.');
        return [...codes];
    }

    function parseClasses(text) {
        return csvTable(text, ['class code', 'year group', 'teacher email', 'period codes']).map((row, i) => {
            const email = emailKey(row['teacher email']);
            const name = row['class code'], year = row['year group'];
            try {
                check(name && year && /^[^\s@,]+@[^\s@,]+$/.test(email), 'Check class code, year group and teacher email.');
                return {name, year, email, codes: expandCodes(row['period codes'])};
            } catch (err) { throw new Error(`CSV row ${i+2} — ${err.message}`); }
        });
    }

    function normalizeExam(exam) {
        const name = String(exam.name || '').trim(), subject = String(exam.subject || '').trim();
        const studentCount = Number(exam.studentCount);
        const start = dateTime(exam.start || exam.startTime), end = dateTime(exam.end || exam.endTime);
        const type = exam.type || 'internal';
        check(subject && Number.isSafeInteger(studentCount) && studentCount > 0, 'Enter a subject and a positive student count.');
        check(['internal', 'external'].includes(type), 'Choose internal or external.');
        check(start < end && start.slice(0, 10) === end.slice(0, 10), 'An exam must start and finish in order on the same day.');
        return {subject, name: name || subject, type, studentCount, start, end};
    }

    function sectionsFor(week, cycle) {
        const result = [];
        for (const exam of week.exams) {
            const periods = periodsOn(cycle, week, exam.start.slice(0, 10)).filter(p => overlap(p, exam));
            const cuts = new Set([exam.start, exam.end]);
            if (week.align && periods.length) {
                for (const p of periods) {
                    if (p.start > exam.start) cuts.add(p.start);
                    if (p.end < exam.end) cuts.add(p.end);
                }
            } else if (hours(exam) > 1.5) {
                for (let t = ms(exam.start) + 3600000; t < ms(exam.end); t += 3600000) cuts.add(stamp(t));
            }
            const boundaries = [...cuts].sort();
            for (let i = 1; i < boundaries.length; i++) {
                const start = boundaries[i-1], end = boundaries[i];
                const codes = periods.filter(p => overlap(p, {start,end})).map(p => p.code);
                result.push({...exam, examId: exam.id, id: `${exam.id}-${i}`, start, end, codes});
            }
        }
        return result.sort((a,b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
    }

    // Index constraints by teacher once so generation, manual editing and server validation agree.
    function constraints(state, week) {
        const {forced, allAvailable, slots, excluded} = week.rules;
        const skipped = new Set(excluded);
        const busy = new Map(), classes = new Map();
        for (const row of state.classes) {
            if (!classes.has(row.email)) classes.set(row.email, new Map());
            for (const code of row.codes) {
                if (!skipped.has(expression(row.year, code))) classes.get(row.email).set(code, row.name);
            }
        }
        function book(id, block, reason) {
            if (!busy.has(id)) busy.set(id, []);
            busy.get(id).push({...block, reason});
        }
        for (const other of state.weeks) {
            if (other.id === week.id || !other.allocation) continue;
            const shift = (Number(week.timezone.slice(3)) - Number(other.timezone.slice(3))) * 3600000;
            for (const s of other.allocation.sections) {
                for (const id of other.allocation.assignments[s.id]) {
                    book(id, {start: stamp(ms(s.start)+shift), end: stamp(ms(s.end)+shift)}, 'Assigned in ' + other.name);
                }
            }
        }
        function conflict(t, s) {
            const booked = busy.get(t.id)?.find(b => overlap(b, s));
            if (booked) return booked.reason;
            if (s.type === 'external' && t.subjects.some(x => x.toLowerCase() === s.subject.toLowerCase())) {
                return 'Teaches this external exam subject';
            }
            if (allAvailable || forced.includes(t.id)) return '';
            if (slots.some(slot => slot.teacherId === t.id && overlap(slot, s))) return 'Marked unavailable';
            const lessons = classes.get(emailKey(t.email));
            const code = s.codes.find(c => lessons?.has(c));
            return code ? `${lessons.get(code)} · ${code}` : '';
        }
        return {book, conflict};
    }

    const expression = (year, code) => JSON.stringify([year, code]);

    // Generator yields progress after each block so long runs can give the browser time to paint.
    function* generate(state, week) {
        const sections = sectionsFor(week, state.cycle);
        const assignments = {};
        const load = new Map(state.teachers.map(t => [t.id, t.teachingHours]));
        const {book, conflict} = constraints(state, week);
        for (const [index, s] of sections.entries()) {
            const candidates = state.teachers.filter(t => !conflict(t, s))
                .sort((a, b) => load.get(a.id) - load.get(b.id));
            const selected = candidates.slice(0, required(s));
            if (selected.length && !selected.some(t => t.yearsAtSchool >= 2)) {
                const experienced = candidates.find(t => t.yearsAtSchool >= 2);
                if (experienced) selected[selected.length - 1] = experienced;
            }
            assignments[s.id] = selected.map(t => t.id);
            for (const t of selected) {
                book(t.id, s, 'Already assigned');
                load.set(t.id, load.get(t.id) + hours(s));
            }
            yield {done: index + 1, total: sections.length, assignments};
        }
    }

    return {days, emailKey, overlap, required, hours, check, dateTime, newCycleWeek, validateTimetable,
        periodsOn, csvTable, expandCodes, parseClasses, normalizeExam, sectionsFor, expression, constraints, generate};
})();
if (typeof module !== 'undefined') module.exports = Schedule;
