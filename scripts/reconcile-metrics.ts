// QA ONLY. Independent reconciliation: the metric ENGINE (run over the real service code on an in-memory copy of the QA database)
// versus hand-written SQL run directly in Postgres on the same synthetic rows. Any difference is a failure (exit code 1).
// Run from Portal/:  PGPORT=54399 npx vite-node ../scripts/reconcile-metrics.ts       (needs the QA database incl. qa/03_reconcile_extras.sql)
import { execFileSync } from 'node:child_process'
import { makeMemDb } from '../Portal/tests/helpers/memdb'
import { createRedesignService } from '../supabase/functions/mi-api/redesign-service'

const PG = ['-h', process.env.PGHOST || '/tmp', '-p', process.env.PGPORT || '54399', '-U', process.env.PGUSER || 'pgqa', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1']
const sql = (q: string): any[] => { const o = execFileSync('psql', [...PG, '-c', `select coalesce(json_agg(t),'[]'::json) from (${q}) t`], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim(); return JSON.parse(o) }
const TABLES = ['attendance_records', 'holidays', 'student_enrollments', 'students', 'class_incharge', 'users', 'hw_timetable', 'teacher_aliases', 'exam_marks', 'exam_plan', 'exam_bucket_map', 'exam_syllabus_scope', 'syllabus_lessons', 'syllabus_lesson_progress', 'fee_charges', 'fee_payments', 'fee_settings', 'fu_contacts', 'sg_settings', 'sg_competencies', 'sg_competency_grades', 'sg_results', 'se_checks']
const seed: any = {}; for (const t of TABLES) seed[t] = sql(`select * from app.${t}`)
const NOW = new Date('2026-12-04T10:30:00Z'), TODAY = '2026-12-04', YEAR = '2026-27', FROM = '2026-10-26'
const mem = makeMemDb(seed, { sessions: {} })
const svc: any = createRedesignService(mem.db, { now: () => NOW })
const admin = { id: 1, name: 'Principal', role: 'Management', is_active: true }
const fails: string[] = []; let checks = 0
const eq = (what: string, a: any, b: any) => { checks++; if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${what}: engine=${JSON.stringify(a)} sql=${JSON.stringify(b)}`) }

// Active class of every student = latest enrolment of the year (highest id), not left and not an inactive type.
const ROSTER = `select student_uuid, class from (select distinct on (student_uuid) student_uuid, class, enrollment_type::text et, leaving_date from app.student_enrollments where academic_year='${YEAR}' order by student_uuid, id desc) a
  where leaving_date is null and student_uuid not in (select student_uuid from app.students where is_active is false) and lower(coalesce(et,'')) not in ('left','inactive','passed','passed out','transferred','withdrawn','tc','tc issued')`

async function attendance() {
  const e = await svc.handlers.rdAttendance([{ from: FROM }], admin)
  const rows = sql(`
  with cls as (select distinct class from (${ROSTER}) r),
  days as (select d::date d from generate_series('${FROM}'::date, '${TODAY}'::date, '1 day') d where extract(dow from d) <> 0),
  ses(s, cutoff) as (values ('Morning', time '11:00'), ('Afternoon', time '15:30')),
  slots as (select c.class, d.d, s.s, s.cutoff from cls c cross join days d cross join ses s
    where not exists (select 1 from app.holidays h where d.d between h.date_from and h.date_to
        and (coalesce(h.classes,'') = '' or lower(h.classes) = 'all' or c.class = any(string_to_array(regexp_replace(h.classes,'[;|]',',','g'), ',')))
        and (coalesce(h.session,'') = '' or lower(h.session) ~ 'full|both' or lower(h.session) = lower(s.s)))),
  present as (select class::text class, att_date, session::text session, min(first_marked_at) fm,
      (array_agg(entry_source order by first_marked_at nulls last))[1] src from app.attendance_records group by 1,2,3),
  j as (select sl.class, sl.d, sl.s, sl.cutoff, p.fm, coalesce(nullif(p.src,''),'UNCLASSIFIED') src, (p.class is not null) has from slots sl left join present p on p.class=sl.class and p.att_date=sl.d and p.session=sl.s)
  select class "classCode", count(*)::int expected, count(*) filter (where not has)::int missing,
    count(*) filter (where has and fm is not null and src <> 'UNCLASSIFIED' and ((fm at time zone 'Asia/Kolkata')::date > d or ((fm at time zone 'Asia/Kolkata')::date = d and (fm at time zone 'Asia/Kolkata')::time > cutoff)) and src = 'TEACHER')::int "genuineLate",
    count(*) filter (where has and fm is not null and src <> 'UNCLASSIFIED' and ((fm at time zone 'Asia/Kolkata')::date > d or ((fm at time zone 'Asia/Kolkata')::date = d and (fm at time zone 'Asia/Kolkata')::time > cutoff)) and src <> 'TEACHER')::int "bulkOrCorrection",
    count(*) filter (where has and (fm is null or src = 'UNCLASSIFIED'))::int unclassified from j group by class order by class`)
  const by: Record<string, any> = Object.fromEntries(e.byClass.map((c: any) => [c.classCode, c]))
  eq('attendance: classes covered', Object.keys(by).sort(), rows.map((r: any) => r.classCode).sort())
  for (const r of rows) for (const k of ['expected', 'missing', 'genuineLate', 'bulkOrCorrection', 'unclassified']) eq(`attendance Class ${r.classCode} ${k}`, by[r.classCode]?.[k], r[k])
  eq('attendance totals.expected', e.expected, rows.reduce((a: number, r: any) => a + r.expected, 0)); eq('attendance totals.missing', e.totals.missing, rows.reduce((a: number, r: any) => a + r.missing, 0))
}

async function marks() {
  const e = await svc.handlers.rdMarks([], admin)
  const rows = sql(`
  with roster as (select class, count(*)::int n from (${ROSTER}) r group by class),
  ex as (select p.class, p.subject, m.bucket, max(p.exam_date) exam_end from app.exam_plan p join app.exam_bucket_map m on lower(m.plan_exam_name)=lower(p.exam_name) and m.confirmed
         where p.exam_date is not null group by 1,2,3),
  held as (select * from ex where exam_end <= '${TODAY}'),
  tracked as (select distinct class, lower(subject) subj from app.exam_marks),
  stats as (select h.class, h.subject, h.bucket, h.exam_end,
     (select min(coalesce(first_entered_at, entered_at)) from app.exam_marks x where x.class=h.class and lower(x.subject)=lower(h.subject) and x.bucket=h.bucket and (x.scored is not null or x.absent)) first_at,
     (select count(distinct student_id) from app.exam_marks x where x.class=h.class and lower(x.subject)=lower(h.subject) and x.bucket=h.bucket and (x.scored is not null or x.absent))::int done
   from held h join tracked t on t.class=h.class and t.subj=lower(h.subject))
  select s.class "classCode", s.subject, s.bucket, to_char(s.exam_end,'YYYY-MM-DD') "examEnd",
    case when first_at is null then null else greatest(0, (first_at at time zone 'Asia/Kolkata')::date - s.exam_end) end "turnaroundDays",
    case when first_at is null then ('${TODAY}'::date - s.exam_end) end "daysWaiting", s.done "studentsWithMarks", coalesce(r.n,0) roster,
    case when coalesce(r.n,0)=0 then null else least(100, round(s.done::numeric*100/r.n, 1)) end completeness,
    case when first_at is null then ('${TODAY}'::date - s.exam_end) > 7 else greatest(0,(first_at at time zone 'Asia/Kolkata')::date - s.exam_end) > 7 end late,
    (first_at is null and ('${TODAY}'::date - s.exam_end) > 7) "missingEntirely",
    (first_at is not null and coalesce(r.n,0) > 0 and least(100, round(s.done::numeric*100/r.n,1)) < 100 and ('${TODAY}'::date - s.exam_end) > 7) "incompleteAfterWeek"
  from stats s left join roster r on r.class=s.class order by 1,2,3`)
  const key = (r: any) => `${r.classCode}|${String(r.subject).toLowerCase()}|${r.bucket}`
  const by = Object.fromEntries(e.rows.map((r: any) => [key(r), r]))
  eq('marks: class-subject rows', Object.keys(by).sort(), rows.map(key).sort())
  for (const r of rows) for (const k of ['examEnd', 'turnaroundDays', 'daysWaiting', 'studentsWithMarks', 'roster', 'completeness', 'late', 'missingEntirely', 'incompleteAfterWeek']) {
    const a = by[key(r)]?.[k], b = r[k]; eq(`marks ${key(r)} ${k}`, a === undefined ? undefined : a, b === undefined ? null : b)
  }
  eq('marks totals.missingEntirely', e.totals.missingEntirely, rows.filter((r: any) => r.missingEntirely).length)
  eq('marks totals.notTrackedSubjects', e.totals.notTrackedSubjects, sql(`select count(*)::int n from (select p.class, p.subject, m.bucket from app.exam_plan p join app.exam_bucket_map m on lower(m.plan_exam_name)=lower(p.exam_name) and m.confirmed where p.exam_date <= '${TODAY}' group by 1,2,3) h where not exists (select 1 from app.exam_marks x where x.class=h.class and lower(x.subject)=lower(h.subject))`)[0].n)
}

async function syllabus() {
  const e = await svc.handlers.rdSyllabus([], admin)
  const rows = sql(`
  with m(name, idx) as (values ('june',0),('july',1),('august',2),('september',3),('october',4),('november',5),('december',6),('january',7),('february',8),('march',9),('april',10),('may',11)),
  l as (select class, subject, name, (select max(m.idx) from unnest(regexp_split_to_array(lower(coalesce(target_month,'')), '[/,&-]')) t(x) join m on m.name = trim(t.x)) due from app.syllabus_lessons where coalesce(item_type,'') <> 'SpokenEnglish'),
  p as (select distinct on (class, lower(subject), lower(lesson_name)) class, lower(subject) subject, lower(lesson_name) lname, state from app.syllabus_lesson_progress order by class, lower(subject), lower(lesson_name), updated_at desc nulls last),
  j as (select l.class, l.subject, l.due, (lower(coalesce(p.state,'')) in ('true','done','yes','1')) done from l left join p on p.class=l.class and p.subject=lower(l.subject) and p.lname=lower(l.name) where l.due is not null)
  select class "classCode", subject, count(*)::int "lessonsWithTarget",
    round(100 * sum(case when due < ((extract(month from date '${TODAY}')::int + 6) % 12) then 1 when due = ((extract(month from date '${TODAY}')::int + 6) % 12) then extract(day from date '${TODAY}')::numeric / extract(day from (date_trunc('month', date '${TODAY}') + interval '1 month - 1 day')) else 0 end) / count(*), 1) "expectedPct",
    round(100 * count(*) filter (where done)::numeric / count(*), 1) "actualPct" from j group by 1,2 order by 1,2`)
  const by = Object.fromEntries(e.rows.map((r: any) => [`${r.classCode}|${r.subject}`, r]))
  eq('syllabus: class-subjects', Object.keys(by).sort(), rows.map((r: any) => `${r.classCode}|${r.subject}`).sort())
  for (const r of rows) for (const k of ['lessonsWithTarget', 'expectedPct', 'actualPct']) eq(`syllabus ${r.classCode}|${r.subject} ${k}`, by[`${r.classCode}|${r.subject}`]?.[k], Number(r[k]))
}

async function fees() {
  const e = await svc.handlers.rdFees([], admin)
  const rows = sql(`
  with r as (${ROSTER}), s as (select r.student_uuid, st.student_id, r.class from r join app.students st on st.student_uuid = r.student_uuid),
  ch as (select student_id, sum(amount) c from app.fee_charges where academic_year='${YEAR}' group by 1), pa as (select student_id, sum(amount) p from app.fee_payments where receipt_year='${YEAR}' and not void group by 1),
  lp as (select student_id, max(pay_date) d from app.fee_payments where receipt_year='${YEAR}' and not void group by 1),
  due as (select s.student_uuid, s.student_id, greatest(0, coalesce(ch.c,0) - coalesce(pa.p,0)) due from s left join ch using (student_id) left join pa using (student_id) where greatest(0, coalesce(ch.c,0) - coalesce(pa.p,0)) > 0),
  c as (select student_uuid, contacted_on, outcome, promised_on, referred, row_number() over (partition by student_uuid order by contacted_on, id) rn, count(*) over (partition by student_uuid) cnt from app.fu_contacts where academic_year='${YEAR}'),
  last as (select * from c where rn = cnt),
  last3 as (select student_uuid from c where rn > cnt - 3 group by 1 having count(*) = 3 and bool_and(outcome = 'NO_ANSWER')),
  pr as (select distinct on (student_uuid) student_uuid, contacted_on, promised_on from c where outcome = 'PROMISED' and promised_on is not null order by student_uuid, contacted_on desc, rn desc),
  f as (select d.*, (c0.cnt is null) never, (d.student_uuid in (select student_uuid from last3)) na3, coalesce(l.outcome,'') = 'REFUSED' refused, (coalesce(l.outcome,'') = 'REFERRED' or coalesce(l.referred,false)) referred,
      (pr.student_uuid is not null and not (coalesce(lp.d, date '0001-01-01') >= pr.contacted_on) and pr.promised_on < '${TODAY}') overdue
      from due d left join (select distinct student_uuid, cnt from c) c0 on c0.student_uuid = d.student_uuid left join last l on l.student_uuid = d.student_uuid left join pr on pr.student_uuid = d.student_uuid left join lp on lp.student_id = d.student_id)
  select count(*)::int "withDues", sum(due)::numeric "outstanding", count(*) filter (where never)::int "neverContacted", count(*) filter (where overdue)::int "overduePromises", count(*) filter (where never or na3 or refused or referred or overdue)::int "needsManagement",
         count(*) filter (where na3)::int na3, count(*) filter (where refused)::int refused, count(*) filter (where referred)::int referred from f`)[0]
  eq('fees withDues', e.totals.withDues, rows.withDues); eq('fees outstanding', e.cases.reduce((a: number, c: any) => a + c.outstanding, 0), Number(rows.outstanding)); eq('fees neverContacted', e.totals.neverContacted, rows.neverContacted)
  eq('fees overduePromises', e.totals.overduePromises, rows.overduePromises); eq('fees needsManagement', e.totals.needsManagement, rows.needsManagement)
  eq('fees NO_ANSWER_X3', e.cases.filter((c: any) => c.reasons.includes('NO_ANSWER_X3')).length, rows.na3); eq('fees REFUSED', e.cases.filter((c: any) => c.reasons.includes('REFUSED')).length, rows.refused); eq('fees REFERRED', e.cases.filter((c: any) => c.reasons.includes('REFERRED')).length, rows.referred)
}

;(async () => {
  for (const [n, f] of Object.entries({ attendance, marks, syllabus, fees })) { const before = fails.length, b = checks; await (f as any)(); console.log(`${n}: ${checks - b} comparisons, ${fails.length - before} difference(s)`) }
  if (fails.length) { console.log('\nDIFFERENCES:'); fails.slice(0, 60).forEach((x) => console.log(' -', x)); process.exit(1) }
  console.log(`\nAll ${checks} comparisons agree.`)
})().catch((e) => { console.error(e); process.exit(2) })
