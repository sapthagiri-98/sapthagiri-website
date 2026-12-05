-- QA ONLY (synthetic): shapes the disposable database so every metric has non-trivial cases for the independent SQL reconciliation
-- (scripts/reconcile-metrics.ts). Idempotent. Never run against a hosted project.
create table if not exists app.exam_plan (exam_name text not null, exam_date date, class text not null, subject text not null);
truncate app.exam_plan;
insert into app.exam_plan select 'FA1', date '2026-11-20', c, s from unnest(array['1','2','3','4','5','6','7','8','9','10']) c, unnest(array['English','Maths','Telugu']) s;
insert into app.exam_plan values ('FA2', '2026-12-01', '3', 'Maths'), ('FA2', '2026-12-02', '5', 'Maths'), ('FA2', '2026-12-30', '5', 'Telugu'), ('FA2', '2026-12-01', '4', 'Hindi');   -- 3 Maths: no marks at all; 5 Maths: partial; future exam; subject never tracked
delete from app.exam_bucket_map; insert into app.exam_bucket_map(plan_exam_name,bucket,confirmed,confirmed_by,confirmed_at) values ('FA1','FA1',true,'qa',now()),('FA2','FA2',true,'qa',now());
-- marks: different first-entry dates; one class entered late, one subject only partly entered; legacy rows without first_entered_at
update app.exam_marks set first_entered_at = null where first_entered_at is not null;
update app.exam_marks set entered_at = '2026-11-30T05:00:00Z' where class = '2' and bucket = 'FA1';
update app.exam_marks set entered_at = '2026-11-21T05:00:00Z', first_entered_at = '2026-11-21T05:00:00Z' where class = '4' and bucket = 'FA1';
update app.exam_marks set entered_at = '2026-12-02T05:00:00Z' where class = '6' and bucket = 'FA1' and subject = 'Maths';
update app.exam_marks set scored = null, absent = false where class = '7' and subject = 'Telugu' and bucket = 'FA1' and student_id in (select student_id from app.exam_marks where class = '7' and subject = 'Telugu' limit 2);
insert into app.exam_marks(class, student_id, bucket, component, subject, scored, max, absent, entered_at) select class, student_id, 'FA2', 'Written', 'Maths', 11, 20, false, '2026-12-03T05:00:00Z' from app.exam_marks where class = '5' and bucket = 'FA1' and subject = 'Maths' and not exists (select 1 from app.exam_marks x where x.bucket='FA2') and student_id in (select student_id from app.exam_marks where class = '5' and subject = 'Maths' order by student_id limit 3);
-- attendance: late teacher entry, bulk entry, on-time entry, untagged entry, missing slots; a half-day closure for classes 2 and 3
delete from app.attendance_records where class = '8' and att_date = '2026-12-04' and session = 'Afternoon';
delete from app.attendance_records where class = '9' and att_date = '2026-12-02' and session = 'Morning';
update app.attendance_records set first_marked_at = '2026-12-02T05:00:00Z', entry_source = 'TEACHER' where class = '2' and att_date = '2026-12-01' and session = 'Morning';
update app.attendance_records set first_marked_at = '2026-12-03T04:00:00Z', entry_source = 'OFFICE_BULK' where class = '4' and att_date = '2026-12-02' and session = 'Afternoon';
update app.attendance_records set first_marked_at = '2026-12-03T06:00:00Z', entry_source = 'TEACHER' where class = '5' and att_date = '2026-12-03' and session = 'Morning';
update app.attendance_records set first_marked_at = '2026-12-03T04:00:00Z', entry_source = 'TEACHER' where class = '6' and att_date = '2026-12-03' and session = 'Morning';
update app.attendance_records set first_marked_at = '2026-12-04T09:00:00Z', entry_source = 'UNCLASSIFIED' where class = '7' and att_date = '2026-12-04' and session = 'Morning';
update app.attendance_records set first_marked_at = '2026-12-04T10:00:00Z', entry_source = 'CORRECTION' where class = '10' and att_date = '2026-12-04' and session = 'Afternoon';
delete from app.holidays where reason = 'QA half-day';
insert into app.holidays(reason, date_from, date_to, classes, session) values ('QA half-day', '2026-12-01', '2026-12-01', '2,3', 'Afternoon');
-- fees: promise overdue, no-answer x3, refused, referred, paid-in-full, never contacted
delete from app.fu_contacts where created_by = 'qa-recon';
with s as (select student_uuid, row_number() over (order by student_uuid) rn from app.students where student_id in (select student_id from app.fee_charges group by student_id having sum(amount) > 0) limit 12)
insert into app.fu_contacts(student_uuid, class_code, academic_year, contacted_on, outcome, promised_on, referred, created_by)
select student_uuid, '1', '2026-27', d, o, p, r, 'qa-recon' from s, lateral (values
  (1, date '2026-11-20', 'PROMISED', date '2026-11-28', false), (2, date '2026-11-10', 'NO_ANSWER', null::date, false), (2, date '2026-11-12', 'NO_ANSWER', null, false), (2, date '2026-11-14', 'NO_ANSWER', null, false),
  (3, date '2026-11-20', 'REFUSED', null, false), (4, date '2026-11-21', 'REACHED', null, true), (5, date '2026-11-18', 'PROMISED', date '2026-12-20', false), (6, date '2026-11-18', 'PROMISED', date '2026-11-25', false)) v(rn2, d, o, p, r) where s.rn = v.rn2;
-- syllabus: planned months (incl. a combined "July/August" and a blank), so expected% is exercised; Spoken English lessons are excluded by type
update app.syllabus_lessons set target_month = (array['June','July','August','September','October','November','December','January','July/August',''])[1 + (sort_order % 10)] where coalesce(item_type,'') <> 'SpokenEnglish' and class in ('1','2','3','4','5','6','7','8','9');
update app.syllabus_lessons set target_month = null where class = '10';        -- a class with no planned months at all: must be "not available", never 0%
