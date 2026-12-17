const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/schedule');
const W = require('../workspace');

const header = 'Class code,year group,teacher email,period codes\n';
const fields = {name:'Mocks', startDate:'2026-12-14',endDate:'2026-12-25',timezone:'UTC+8'};
const exam = (start,end,options={}) => ({
    start:'2026-12-14T'+start, end:'2026-12-14T'+end, studentCount:20, subject:'Biology', ...options
});
function fixture() {
    const state = W.emptyWorkspace();
    const week = W.saveSettings(state,fields);
    state.cycle[0][0].periods = [{start:'08:00',end:'08:50'},{start:'09:00',end:'09:50'}];
    const a = W.saveTeacher(state,{name:'A',email:'A@example.org', subjects:['Biology'],teachingHours:1});
    const b = W.saveTeacher(state,{name:'B',email:'B@example.org',yearsAtSchool:3,teachingHours:19});
    return {state,week,a,b};
}
const generate = (state,week) => [...S.generate(state,week)].at(-1).assignments;

test('grouped expressions expand exactly as in the brief, with BOM, CRLF and escaped quotes', () => {
    const codes = '1(TA,THA,TB,THB) 2(WA) 5(MA,FB) 7(MB,WB)';
    const [row] = S.parseClasses('\ufeffTeacher email,Year group,Period codes,Class code\r\nA@example.org,Y12,"'+codes+'","Econ, ""HL"""\r\n');
    assert.equal(row.name,'Econ, "HL"');
    assert.equal(row.email,'a@example.org');
    assert.equal(row.codes.join(' '),'1(TA) 1(THA) 1(TB) 1(THB) 2(WA) 5(MA) 5(FB) 7(MB) 7(WB)');
    assert.deepEqual(S.parseClasses(header + 'Econ,Y12,a@example.org,'+codes)[0].codes,row.codes);
});
test('reject a malformed file as a unit', () => {
    for (const input of [header, 'Name,Email\nA,a@example.org', header+'A,Y1,a@example.org,"1(MA)',
        header+'A,Y1,a@example.org,1(MA)\nB,Y2,b@example.org,2(MA) unknown',header+'A,Y1,missing,1(MA)']) {
        assert.throws(() => S.parseClasses(input));
    }
});
test('cycle advances at Monday even if date range starts midweek, with independent weekday codes', () => {
    const {state,week} = fixture();
    week.startDate = '2026-12-16';
    state.cycle.push(S.newCycleWeek(1));
    state.cycle[1][2].periods = Array.from({length:7},(_,i) => ({
        start:String(i+10)+':00', end:String(i+10)+':45'
    }));
    const cycle = S.validateTimetable(state.cycle);
    assert.equal(S.periodsOn(cycle,week,'2026-12-23')[6].code,'7(WB)');
    assert.deepEqual(S.periodsOn(cycle,week,'2026-12-19'),[]);
    week.cycleIndex = 1;
    assert.equal(S.periodsOn(cycle,week,'2026-12-16')[6].code,'7(WB)');
    cycle[1][2].periods[1].start = '10:05';
    assert.throws(() => S.validateTimetable(cycle),/overlaps/);
});
test('aligned blocks clip to exam bounds and cover breaks without omissions', () => {
    const {state,week} = fixture();
    W.saveExams(week,[exam('08:20','09:35')]);
    assert.equal(S.sectionsFor(week,state.cycle).length,1);
    week.align = true;
    const sections = S.sectionsFor(week,state.cycle);
    assert.deepEqual(sections.map(s=>s.codes),[['1(MA)'],[],['2(MA)']]);
    assert.equal(sections.reduce((n,s)=>n+S.hours(s),0),1.25);
    assert.equal(sections[0].end,sections[1].start);
    assert.equal(sections[1].end,sections[2].start);
});
test('conflicts apply even with alignment off, and year-specific changes preserve other lessons', () => {
    const {state,week,a} = fixture();
    state.classes = S.parseClasses(header+'A,Y11,a@example.org,1(MA)\nB,Y12,a@example.org,1(MA) 2(MA)');
    W.saveExams(week,[exam('08:15','09:10')]);
    const [s] = S.sectionsFor(week,state.cycle);
    const blocked = () => S.constraints(state,week).conflict(a,s);
    assert.ok(blocked());
    week.rules.excluded = ['1(MA)','2(MA)'].map(c=>S.expression('Y12',c));
    assert.ok(blocked());
    week.rules.excluded.push(S.expression('Y11','1(MA)'));
    assert.equal(blocked(),'');
    week.rules.slots = [{teacherId:a.id,start:s.start,end:s.end}];
    assert.ok(blocked());
    week.rules.forced = [a.id];
    assert.equal(blocked(),'');
    week.rules.forced = [];
    week.rules.allAvailable = true;
    assert.equal(blocked(),'');
    assert.ok(S.constraints(state,week).conflict(a,{...s,type:'external'}));
});
test('generation never double-books an experienced teacher and permits adjacent blocks', () => {
    const {state,week,a,b} = fixture();
    W.saveExams(week,[exam('08:00','09:00'),exam('08:20','09:10'),exam('09:00','10:00')]);
    const assignments = generate(state,week);
    assert.deepEqual(Object.values(assignments),[[b.id],[a.id],[b.id]]);
    W.saveAllocation(state,week,{assignments});
    assert.equal(W.reconcile(state),0);
});
test('server rejects duplicate, partially overlapping and class-blocked assignments', () => {
    const {state,week,a,b} = fixture();
    W.saveExams(week,[exam('08:00','09:00'),exam('08:45','09:15')]);
    const [s,t] = S.sectionsFor(week,state.cycle);
    const save = (x,y) => W.saveAllocation(state,week,{assignments:{[s.id]:x,[t.id]:y}});
    assert.throws(()=>save([b.id,b.id],[]), /overlapping/);
    assert.throws(()=>save([a.id],[a.id]), /overlapping/);
    state.classes = S.parseClasses(header+'Econ,Y12,a@example.org,1(MA)');
    assert.throws(()=>save([a.id],[]), /Econ/);
    assert.equal(week.allocation,null);
    week.rules.allAvailable = true;
    assert.throws(()=>save([b.id],[b.id]), /overlapping/);
});
test('separate exam weeks respect simultaneous duties across UTC offsets', () => {
    const {state,week,b} = fixture();
    W.saveExams(week,[exam('08:00','09:00')]);
    W.saveAllocation(state,week,{assignments:generate(state,week)});
    const other = W.saveSettings(state,{...fields,timezone:'UTC+0'});
    W.saveExams(other,[exam('00:10','00:40')]);
    assert.ok(!Object.values(generate(state,other))[0].includes(b.id));
    const [block] = S.sectionsFor(other,state.cycle);
    assert.throws(()=> W.saveAllocation(state,other,{assignments:{[block.id]:[b.id]}}),/Assigned in/);
});
test('reconciliation retains manual edits and only releases incompatible assignments', () => {
    const {state,week,a,b} = fixture();
    W.saveExams(week,[exam('08:00','08:50'),exam('09:00','09:50')]);
    const [s,t] = S.sectionsFor(week,state.cycle);
    W.saveAllocation(state,week,{assignments:{[s.id]:[a.id],[t.id]:[b.id]},final:true});
    assert.equal(W.reconcile(state),0);
    assert.equal(week.allocation.final,true);
    state.classes = S.parseClasses(header+'Econ,Y12,b@example.org,2(MA)');
    assert.equal(W.reconcile(state),1);
    assert.equal(week.allocation.final,false);
    assert.deepEqual(week.allocation.assignments,{[s.id]:[a.id],[t.id]:[]});
});
test('case variants of the same teacher email cannot create multiple records', () => {
    const {state} = fixture();
    assert.throws(()=> W.saveTeacher(state,{name:'Someone',email:' A@EXAMPLE.ORG '}),/already/);
});

test('the bundled example releases the remaining duty when Y12 is off timetable', () => {
    const read = name => require('node:fs').readFileSync(require('node:path').join(__dirname,'../public/examples',name+'.csv'),'utf8');
    const state = W.emptyWorkspace();
    const week = W.saveSettings(state,fields);
    week.align = true;
    for (const day of state.cycle[0]) day.periods = [{start:'08:00',end:'08:50'},{start:'08:50',end:'09:40'}];
    for (const row of S.csvTable(read('teachers'),['name','email'])) {
        W.saveTeacher(state,{name:row.name,email:row.email,subjects:row.subjects.split(','),
            yearsAtSchool:row.yearsatschool,teachingHours:row.teachinghours});
    }
    state.classes = S.parseClasses(read('availability'));
    W.saveExams(week,S.csvTable(read('exams'),['subject']).map(row => ({
        subject:row.subject,name:row.examname,start:row.starttime,end:row.endtime,
        type:row.type,studentCount:row.studentcount
    })));
    const sections = S.sectionsFor(week,state.cycle);
    const vacancies = a => sections.reduce((n,s)=>n + S.required(s)-a[s.id].length,0);
    assert.equal(vacancies(generate(state,week)),1);
    week.rules.excluded = state.classes.filter(r => r.year === 'Y12').flatMap(r => r.codes.map(c=>S.expression(r.year,c)));
    const assignments = generate(state,week);
    assert.equal(vacancies(assignments),0);
    W.saveAllocation(state,week,{assignments});
});
