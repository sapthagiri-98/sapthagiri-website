-- READ-ONLY diagnostics for Management Intelligence (MI) and Student Growth Passport (SG).
-- Only SELECT statements. Safe to paste into the Supabase SQL editor (project denmdonkbmcmqfxlunpy).
-- Purpose: compare what the portal shows with what is actually stored. Nothing here changes data.
-- Output of D4 / D5 contains student names: run it only in your own SQL editor; do not paste it into chat or commit it.

-- D1. The new tables must be EMPTY until you deliberately seed/generate (expect all 0 right now).
select 'mi_runs' t, count(*) from app.mi_runs union all select 'mi_snapshots', count(*) from app.mi_snapshots
union all select 'mi_actions', count(*) from app.mi_actions union all select 'mi_verifications', count(*) from app.mi_verifications
union all select 'mi_reports', count(*) from app.mi_reports union all select 'sg_competencies', count(*) from app.sg_competencies
union all select 'sg_cycles', count(*) from app.sg_cycles union all select 'sg_tasks', count(*) from app.sg_tasks
union all select 'sg_results', count(*) from app.sg_results union all select 'sg_assignments', count(*) from app.sg_assignments;

-- D2. Attendance for a week (default checks: 2026-11-23..2026-11-28). Compare with MI > Attendance.
--     Expected 23-28 Nov 2026: school 1612 P / 318 A = 83.5%.  (24 Nov is a holiday and has no marks.)
select class, count(*) filter (where status='P') as present, count(*) filter (where status='A') as absent,
       round(100.0*count(*) filter (where status='P')/nullif(count(*) filter (where status in ('P','A')),0),1) as pct
from app.attendance_records where att_date between '2026-11-23' and '2026-11-28'
group by rollup(class) order by class nulls last;

-- D3. Fees collected in a week, non-void only. Expected 23-28 Nov 2026: 122300.00 (14 receipts). Compare with MI > Fees.
select coalesce(sum(amount),0) as collected, count(*) as receipts, count(*) filter (where void) as void_in_week
from app.fee_payments where pay_date between '2026-11-23' and '2026-11-28' and not coalesce(void,false);

-- D4. SG roster rule, per class (the same rule the service uses): latest 2026-27 enrolment row per student,
--     excluding left/inactive/passed/transferred/withdrawn/TC and inactive students.
--     Expected counts: see LIVE_CONNECTIVITY_AND_QA_REPORT.md; compare each class count and the NAMES with the portal list.
with latest as (
  select distinct on (e.student_uuid) e.*
  from app.student_enrollments e where e.academic_year = '2026-27' order by e.student_uuid, e.id desc)
select l."class", count(*) as active_students
from latest l join app.students s on s.student_uuid = l.student_uuid
where l.leaving_date is null
  and lower(coalesce(l.enrollment_type::text,'')) not in ('left','inactive','passed','passed out','transferred','withdrawn','tc','tc issued')
  and s.is_active is not false
group by l."class" order by l."class";

-- D5. Names per class in portal order (roll number, then name) to compare line by line. CONTAINS STUDENT NAMES.
with latest as (
  select distinct on (e.student_uuid) e.*
  from app.student_enrollments e where e.academic_year = '2026-27' order by e.student_uuid, e.id desc)
select l."class", l.roll_number, s.name
from latest l join app.students s on s.student_uuid = l.student_uuid
where l.leaving_date is null
  and lower(coalesce(l.enrollment_type::text,'')) not in ('left','inactive','passed','passed out','transferred','withdrawn','tc','tc issued')
  and s.is_active is not false
order by l."class", l.roll_number nulls last, s.name;

-- D6. Marks data-quality: rows with no score that are not marked absent (MI reports these as warnings, not zeros).
--     Expected today: 20.
select "class", count(*) from app.exam_marks where scored is null and not coalesce(absent,false) group by "class" order by 1;

-- D7. Homework entries per class in a week vs timetable (MI > Teaching). Expected 23-28 Nov: 344 entries in total.
select "class", count(*) from app.homework_entries where entry_date between '2026-11-23' and '2026-11-28' group by 1 order by 1;

-- D8. Class in-charge mapping (13 active, one primary per class; names masked here to initials).
select ci.class_code, left(u.name,1) || '***' as teacher_initial, u.role, u.is_active
from app.class_incharge ci join app.users u on u.id = ci.user_id where ci.active order by ci.class_code;

-- D9. Security: new tables must have RLS forced and no policy / no anon-authenticated grants. Expect 18 rows, rls+forced = true, policies 0, grants 0.
select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
       (select count(*) from pg_policies p where p.schemaname='app' and p.tablename=c.relname) as policies,
       (select count(*) from information_schema.role_table_grants g where g.table_schema='app' and g.table_name=c.relname and g.grantee in ('anon','authenticated')) as client_grants
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='app' and c.relkind='r' and (c.relname like 'mi\_%' or c.relname like 'sg\_%') order by 1;

-- D10. After any assessment is entered (only when you decide to): history must be append-only.
--      Each row of a corrected assessment keeps its predecessor via supersedes_id; no row is ever overwritten.
select r.id, r.student_uuid, r.competency_id, r.cycle_kind, r.level, r.assessed_on, r.supersedes_id, r.created_at
from app.sg_results r order by r.student_uuid, r.competency_id, r.id;
-- Baseline preserved: every competency with later results must still have its BASELINE row.
select competency_id, student_uuid,
       count(*) filter (where cycle_kind='BASELINE') as baseline_rows, count(*) filter (where cycle_kind<>'BASELINE') as later_rows
from app.sg_results group by 1,2 having count(*) filter (where cycle_kind='BASELINE') = 0 and count(*) > 0;  -- expect 0 rows
-- Missing-assessment handling: tasks never become a level. ABSENT/PENDING tasks must have NO result row.
select t.id, t.status from app.sg_tasks t join app.sg_results r on r.task_id = t.id where t.status in ('PENDING','ABSENT');  -- expect 0 rows (ABSENT tasks never carry a level)
-- Mutation guard: attempting UPDATE/DELETE on sg_results or mi_snapshots raises 'append-only'. (Do not test on production.)
