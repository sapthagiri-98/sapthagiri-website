-- Rollback for 20261206_redesign_foundation.sql. Run ONLY if no real data has been entered into the new tables; it drops them.
-- Attendance/marks rows themselves are untouched (only the two added columns and triggers are removed).
drop trigger if exists trg_att_first_entry on app.attendance_records;
drop trigger if exists trg_marks_first_entry on app.exam_marks;
drop function if exists app.trg_att_first_entry();
drop function if exists app.trg_marks_first_entry();
drop table if exists app.student_report_releases, app.se_checks, app.student_activities, app.student_activity_types, app.exam_syllabus_scope, app.exam_bucket_map;
drop function if exists app.se_block_mutation();
alter table app.attendance_records drop constraint if exists attendance_entry_source_ck;
alter table app.attendance_records drop column if exists first_marked_at, drop column if exists entry_source;
alter table app.exam_marks drop column if exists first_entered_at;
drop index if exists app.ix_att_class_date_session;
-- FLN seed rows are removed only when no FLN task/result exists (sg_results is append-only history):
delete from app.sg_competency_grades where competency_id in (select c.id from app.sg_competencies c where c.code like 'FLN-%' and not exists (select 1 from app.sg_results r where r.competency_id=c.id) and not exists (select 1 from app.sg_tasks t where t.competency_id=c.id));
delete from app.sg_competencies c where c.code like 'FLN-%' and not exists (select 1 from app.sg_results r where r.competency_id=c.id) and not exists (select 1 from app.sg_tasks t where t.competency_id=c.id);
-- restore the original result level check ONLY when no L5 result exists (history is never deleted):
do $$ begin
  if not exists (select 1 from app.sg_results where level='L5') then
    alter table app.sg_results drop constraint if exists sg_results_level_l5_ck;
    if not exists (select 1 from pg_constraint where conrelid='app.sg_results'::regclass and contype='c' and pg_get_constraintdef(oid) like '%L4%') then
      alter table app.sg_results add constraint sg_results_level_check check (level in ('L1','L2','L3','L4'));
    end if;
    alter table app.sg_competency_grades drop column if exists l5, drop column if exists expected_level;
  end if;
end $$;
