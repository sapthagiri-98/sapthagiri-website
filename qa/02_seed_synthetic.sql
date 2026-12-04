-- QA ONLY: synthetic data for a DISPOSABLE local Supabase stack. Nothing here is real. All names start with "QA".
-- Covers 13 classes, previous-year / no-enrolment / left / inactive / duplicate-enrolment students, Unicode names,
-- attendance with a holiday and a marking gap, marks with missing/absent/zero, voided fees, unmatched teacher, etc.
insert into app.fee_settings(key,value) values ('CurrentYear','2026-27') on conflict (key) do update set value=excluded.value;

-- ---- users (13 class teachers + management). qa.teacher1 -> class 4 in-charge, qa.teacher2 -> class 7 in-charge.
insert into app.users (name, role, permissions, is_active) values
 ('qa.management','Management','{}'::jsonb,true),
 ('qa.teacher1','Teacher','{}'::jsonb,true),
 ('qa.teacher2','Teacher','{}'::jsonb,true),
 ('qa.inactive.user','Teacher','{}'::jsonb,false),
 ('qa.restricted','Teacher','{"Student Growth":false,"Weekly Verification":false,"Management Intelligence":false}'::jsonb,true);
insert into app.users (name, role, permissions, is_active)
select 'qa.class.'||c, 'Teacher', '{}'::jsonb, true from unnest(array['Nursery','LKG','UKG','1','2','3','5','6','8','9','10']) c;

create temp table qa_classes(code text, ord int, teacher text);
insert into qa_classes values ('Nursery',1,'qa.class.Nursery'),('LKG',2,'qa.class.LKG'),('UKG',3,'qa.class.UKG'),('1',4,'qa.class.1'),('2',5,'qa.class.2'),
 ('3',6,'qa.class.3'),('4',7,'qa.teacher1'),('5',8,'qa.class.5'),('6',9,'qa.class.6'),('7',10,'qa.teacher2'),('8',11,'qa.class.8'),('9',12,'qa.class.9'),('10',13,'qa.class.10');
insert into app.class_incharge(class_code,user_id,user_name,is_primary,active)
select q.code, u.id, u.name, true, true from qa_classes q join app.users u on u.name=q.teacher;
insert into app.teacher_aliases(alias_name,user_id) select 'Mr QA One', id from app.users where name='qa.teacher1';

-- ---- students: 6..9 per class (current), Unicode names for some
insert into app.students(student_id, name, is_active, roll_no, admission_number)
select 'QA-'||q.code||'-'||i,
       case when i=1 then 'QA తెలుగు '||q.code||'-'||i when i=2 then 'QA हिन्दी '||q.code||'-'||i when i=3 then 'QA Zoë Ñandú '||q.code||'-'||i
            else 'QA Student '||q.code||'-'||i end, true, i, 'QAADM'||q.ord||'-'||i
from qa_classes q, generate_series(1, 5 + (q.ord % 5)) i;
-- special students
insert into app.students(student_id, name, is_active, roll_no) values
 ('QA-PREV-1','QA PreviousYear One',true,1),('QA-PREV-2','QA PreviousYear Two',true,2),('QA-PREV-3','QA PreviousYear Three',true,3),
 ('QA-NOENR-1','QA NoEnrolment',true,1),('QA-LEFT-1','QA Left Student',true,50),('QA-INACT-1','QA Inactive Student',false,51),
 ('QA-DUP-1','QA Duplicate Enrolment',true,52),('QA-SAMENAME-1','QA Student 4-1',true,60);   -- same display name as a real class-4 fixture (duplicate name)

insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select s.student_uuid,'2026-27',q.code,'Admission', case when s.roll_no in (5) and q.code in ('Nursery','7') then null else s.roll_no end
from app.students s join qa_classes q on s.student_id like 'QA-'||q.code||'-%' and s.student_id ~ ('^QA-'||q.code||'-[0-9]+$');
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select student_uuid,'2025-26','4','Admission',roll_no from app.students where student_id like 'QA-PREV-%';
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number, leaving_date, leaving_reason)
select student_uuid,'2026-27','5','Admission',50,'2026-09-30','QA left' from app.students where student_id='QA-LEFT-1';
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select student_uuid,'2026-27','5','Admission',51 from app.students where student_id='QA-INACT-1';
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select student_uuid,'2026-27','5','Admission',52 from app.students where student_id='QA-DUP-1';
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select student_uuid,'2026-27','6','Promotion',52 from app.students where student_id='QA-DUP-1';   -- later row wins (moved 5 -> 6)
insert into app.student_enrollments(student_uuid, academic_year, class, enrollment_type, roll_number)
select student_uuid,'2026-27','4','Admission',60 from app.students where student_id='QA-SAMENAME-1';

-- ---- holidays: 24 Nov all classes both sessions; 26 Nov Afternoon only for class 3
insert into app.holidays(reason,date_from,date_to,classes,session) values ('QA full holiday','2026-11-24','2026-11-24','All','Both'),
 ('QA class-3 afternoon','2026-11-26','2026-11-26','3','Afternoon');

-- ---- attendance 26 Oct .. 4 Dec (Mon-Sat). absence rate depends on class; class 9 has no marks on 27 Nov (marking gap); no marks on holidays
insert into app.attendance_records(student_uuid, class, att_date, session, status, marked_by, marked_at)
select e.student_uuid, e.class, d::date, ses::app.att_session,
       case when (abs(hashtext(e.student_uuid::text||d::text||ses)) % 100) < (case e.class when '2' then 30 when 'Nursery' then 25 when 'LKG' then 20 else 8 end) then 'A' else 'P' end::app.att_status,
       'qa', (d::date + time '10:00')::timestamptz
from app.student_enrollments e join app.students s using (student_uuid),
     generate_series('2026-10-26'::date,'2026-12-04'::date,'1 day') d, unnest(array['Morning','Afternoon']) ses
where e.academic_year='2026-27' and e.leaving_date is null and s.is_active and extract(dow from d) <> 0
  and d::date <> '2026-11-24' and not (e.class='3' and d::date='2026-11-26' and ses='Afternoon')
  and not (e.class='9' and d::date='2026-11-27');

-- ---- exam marks (classes 1..10): 3 subjects; some NULL (missing), some absent, some genuine 0
insert into app.exam_marks(class, student_id, student_name, roll, bucket, component, subject, scored, max, absent, entered_by, entered_at)
select e.class, s.student_id, s.name, e.roll_number, 'FA1','Written', sub,
  case when m=0 then null when m=1 then null when m=2 then 0 else 8 + (abs(hashtext(s.student_id||sub)) % 13) end,
  20, (m=1), 'qa', '2026-11-20'::timestamptz
from app.student_enrollments e join app.students s using (student_uuid),
     unnest(array['Telugu','English','Maths']) sub,
     lateral (select case when s.student_id ~ '-1$' and sub='Telugu' then 0     -- missing score, not absent
                          when s.student_id ~ '-2$' and sub='Telugu' then 1     -- absent
                          when s.student_id ~ '-3$' and sub='Maths'  then 2     -- genuine zero
                          else 9 end m) z(m)
where e.academic_year='2026-27' and e.leaving_date is null and e.class ~ '^[0-9]+$' and s.is_active and s.student_id ~ '^QA-[0-9]+-[0-9]+$';

-- ---- syllabus + progress (progress state is the string TRUE/FALSE)
insert into app.syllabus_lessons(class, subject, lesson_no, name, item_type, sort_order)
select q.code, sub, n::text, 'QA lesson '||n, 'lesson', n from qa_classes q, unnest(array['Telugu','English','Maths']) sub, generate_series(1,10) n;
insert into app.syllabus_lesson_progress(task_key, class, subject, lesson_name, state, completed_on, updated_by)
select q.code||'|'||sub||'|'||n, q.code, sub, 'QA lesson '||n, 'TRUE', '2026-11-25', 'qa'
from qa_classes q, unnest(array['Telugu','English','Maths']) sub, generate_series(1, 3 + (q.ord % 4)) n;

-- ---- homework timetable (weekday 1..6) and homework entries; one unmatched teacher, one activity period, one class with no timetable (Nursery)
insert into app.hw_timetable(class, weekday, period_no, period_label, subject, teacher_name, is_activity)
select q.code, wd, p, 'P'||p, (array['Telugu','English','Maths'])[p], case when q.code='9' then 'Ghost Teacher' when q.code='4' then 'Mr QA One' else q.teacher end, false
from qa_classes q, generate_series(1,6) wd, generate_series(1,3) p where q.code <> 'Nursery';
insert into app.hw_timetable(class, weekday, period_no, period_label, subject, teacher_name, is_activity)
select q.code, 6, 4, 'Games', 'Games', null, true from qa_classes q where q.code <> 'Nursery';
insert into app.homework_entries(entry_date, class, subject, homework, author)
select d::date, q.code, sub, 'QA homework', 'qa' from qa_classes q, generate_series('2026-11-23'::date,'2026-11-28'::date,'1 day') d, unnest(array['Telugu','English','Maths']) sub
where q.code not in ('Nursery','10') and extract(dow from d) <> 0 and d::date <> '2026-11-24' and (q.code <> '2' or sub <> 'Maths');

-- ---- fees: charges for each current student; payments incl. voided + a payment with mismatching allocations
insert into app.fee_charges(student_id, academic_year, fee_type_code, amount)
select s.student_id,'2026-27','TUITION', 20000 from app.students s where s.student_id ~ '^QA-[A-Za-z0-9]+-[0-9]+$';
insert into app.fee_payments(receipt_id, student_id, receipt_year, pay_date, mode, amount, received_by, void)
select 'QA-R-'||s.student_id||'-'||k, s.student_id, '2026-27', ('2026-11-23'::date + (k % 6)), 'Cash', 1000*k, 'qa', (s.student_id ~ '-4$' and k=2)
from app.students s, generate_series(1,3) k where s.student_id ~ '^QA-[A-Za-z0-9]+-[0-9]+$' and s.student_id !~ '-5$';
insert into app.fee_payment_allocations(payment_id, academic_year, fee_type_code, amount)
select id,'2026-27','TUITION', case when receipt_id like 'QA-R-QA-1-1-1' then amount - 100 else amount end from app.fee_payments;
insert into app.fu_contacts(student_uuid, class_code, academic_year, contacted_on, outcome, created_by)
select e.student_uuid, e.class,'2026-27','2026-11-25','Promised','qa' from app.student_enrollments e where e.class='4' and e.academic_year='2026-27' limit 2;

-- ---- "very large" volume marker is created by qa/perf_seed.sql, not here.
