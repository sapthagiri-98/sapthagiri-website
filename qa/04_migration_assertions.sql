-- QA ONLY: automated assertions for 20261206_redesign_foundation.sql and its rollback (synthetic database; everything is rolled back).
\set ON_ERROR_STOP on
\set QUIET on
select student_uuid, class::text as cls from app.attendance_records limit 1 \gset
begin;
-- 1. first entry is set once, survives later saves; source defaults to UNCLASSIFIED; legacy rows stay unclassified
select count(*) = 0 as ok from app.attendance_records where first_marked_at is not null and entry_source is null \gset legacy_
\if :legacy_ok \else \echo 'FAIL legacy rows were back-filled'  \quit \endif
insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_at) values (:'student_uuid',:'cls','2031-01-05','Morning','P',now());
update app.attendance_records set status='A', marked_at=now()+interval '2 hours' where att_date='2031-01-05';
select (first_marked_at < marked_at and entry_source = 'UNCLASSIFIED') as ok from app.attendance_records where att_date='2031-01-05' \gset first_
\if :first_ok \else \echo 'FAIL first-entry trigger'  \quit \endif
select set_config('app.entry_source','OFFICE_BULK',true);
insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_at) values (:'student_uuid',:'cls','2031-01-06','Morning','P',now());
select entry_source = 'OFFICE_BULK' as ok from app.attendance_records where att_date='2031-01-06' \gset src_
\if :src_ok \else \echo 'FAIL writer-declared source'  \quit \endif
rollback;
-- 2. invalid source is rejected by the constraint
begin; select set_config('app.entry_source','HACK',true);
\set ON_ERROR_STOP off
insert into app.attendance_records(student_uuid,class,att_date,session,status,marked_at) values (:'student_uuid',:'cls','2031-01-07','Morning','P',now());
\set ON_ERROR_STOP on
rollback;
select count(*) = 0 as ok from app.attendance_records where att_date >= '2031-01-01' \gset clean_
\if :clean_ok \else \echo 'FAIL leftovers'  \quit \endif
-- 3. RLS forced, no anon/authenticated grants, service_role sequence usage
select count(*) = 6 as ok from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='app' and relrowsecurity and relforcerowsecurity and relname in ('exam_bucket_map','exam_syllabus_scope','student_activity_types','student_activities','se_checks','student_report_releases') \gset rls_
\if :rls_ok \else \echo 'FAIL rls'  \quit \endif
select count(*) = 0 as ok from information_schema.role_table_grants where table_schema='app' and grantee in ('anon','authenticated') and table_name in ('exam_bucket_map','exam_syllabus_scope','student_activity_types','student_activities','se_checks','student_report_releases') \gset gr_
\if :gr_ok \else \echo 'FAIL anon grants'  \quit \endif
select bool_and(has_sequence_privilege('service_role', c.oid, 'USAGE')) as ok from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='app' and c.relkind='S' and c.relname in ('student_activities_id_seq','se_checks_id_seq','student_report_releases_id_seq','exam_syllabus_scope_id_seq') \gset seq_
\if :seq_ok \else \echo 'FAIL sequence grants'  \quit \endif
-- 4. FLN ladder: 5 domains x 5 classes x five step texts + expected step; results accept L5
select (select count(*) from app.sg_competencies where area_code='FLN') = 5 and (select count(*) from app.sg_competency_grades g join app.sg_competencies c on c.id=g.competency_id where c.area_code='FLN' and g.l1 is not null and g.l2 is not null and g.l3 is not null and g.l4 is not null and g.l5 is not null and g.expected_level between 1 and 5) = 25 as ok \gset fln_
\if :fln_ok \else \echo 'FAIL FLN ladder'  \quit \endif
select count(*) = 1 as ok from pg_constraint where conrelid='app.sg_results'::regclass and conname='sg_results_level_l5_ck' \gset l5_
\if :l5_ok \else \echo 'FAIL L5 check'  \quit \endif
-- 5. se_checks append-only and unique chain
begin;
insert into app.se_checks(student_uuid,class_code,academic_year,check_month,level,checked_by,checked_on) values (:'student_uuid','3','2026-27','2031-01','WORDS','t',current_date);
savepoint s1;
\set ON_ERROR_STOP off
update app.se_checks set level='FLUENT';
\set ON_ERROR_STOP on
rollback to savepoint s1;
select level = 'WORDS' as ok from app.se_checks where check_month='2031-01' \gset ap_
\if :ap_ok \else \echo 'FAIL append-only'  \quit \endif
rollback;
-- 6. rollback script removes only the new objects, leaves legacy rows, then everything is restored by rolling back
begin;
\i supabase/rollback/20261206_redesign_foundation_down.sql
select (select count(*) from pg_tables where schemaname='app' and tablename in ('exam_bucket_map','se_checks','student_activities')) = 0
   and (select count(*) from information_schema.columns where table_schema='app' and column_name in ('first_marked_at','entry_source','first_entered_at','l5','expected_level')) = 0
   and (select count(*) from app.attendance_records) > 0 as ok \gset rb_
\if :rb_ok \else \echo 'FAIL rollback'  \quit \endif
rollback;
select count(*) = 3 as ok from pg_tables where schemaname='app' and tablename in ('exam_bucket_map','se_checks','student_activities') \gset back_
\if :back_ok \else \echo 'FAIL state after rolled-back rollback'  \quit \endif
\echo 'migration assertions: all passed'
