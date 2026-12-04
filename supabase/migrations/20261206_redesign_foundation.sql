-- =============================================================================
-- 20261206_redesign_foundation.sql   — Sapthagiri ERP redesign (additive, reversible, NOT applied to production)
-- See product-redesign/SAPTHAGIRI_IMPLEMENTATION_ROADMAP.md (phase P1/P4/P5). Rollback: supabase/rollback/20261206_redesign_foundation_down.sql
--  * attendance_records.first_marked_at / entry_source  : set ONCE on INSERT. Historical rows stay NULL = "unclassified" (never back-filled).
--  * exam_marks.first_entered_at                          : same idea for marks turnaround.
--  * exam_bucket_map, exam_syllabus_scope, student_activity_types, student_activities, se_checks, student_report_releases
--  * FLN ladders are SEEDED INTO THE EXISTING sg_* library (inactive, so the generic SG generator never creates FLN tasks).
-- All new tables: RLS enabled + forced, no policies (service-role Edge Functions only), grants + sequence grants for service_role.
-- Nothing is dropped, rewritten or renamed.
-- =============================================================================

-- ---- 1. first-entry timestamp for attendance ----
alter table app.attendance_records add column if not exists first_marked_at timestamptz;
alter table app.attendance_records add column if not exists entry_source text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'attendance_entry_source_ck') then
    alter table app.attendance_records add constraint attendance_entry_source_ck
      check (entry_source is null or entry_source in ('TEACHER','OFFICE_BULK','IMPORT','CORRECTION','UNCLASSIFIED')) not valid;
  end if;
end $$;

-- The writer (attendance-api) may declare the source per request with:  select set_config('app.entry_source','TEACHER',true)
-- (transaction-local). If it does not, new rows are honestly labelled UNCLASSIFIED. On UPDATE (an upsert conflict) nothing here
-- runs, so the FIRST entry time survives later corrections. Rows that existed before this migration keep NULL/NULL.
create or replace function app.trg_att_first_entry() returns trigger language plpgsql set search_path = app, pg_catalog as $$
begin
  new.first_marked_at := coalesce(new.first_marked_at, now());
  new.entry_source := coalesce(nullif(new.entry_source, ''), nullif(current_setting('app.entry_source', true), ''), 'UNCLASSIFIED');
  return new;
end $$;
drop trigger if exists trg_att_first_entry on app.attendance_records;
create trigger trg_att_first_entry before insert on app.attendance_records for each row execute function app.trg_att_first_entry();
create index if not exists ix_att_class_date_session on app.attendance_records (class, att_date, session);

-- ---- 2. first-entry timestamp for marks (turnaround). If the marks writer replaces rows on every save this stays "last save",
--         which the metric spec rates Medium until verified (gate G1). ----
alter table app.exam_marks add column if not exists first_entered_at timestamptz;
create or replace function app.trg_marks_first_entry() returns trigger language plpgsql set search_path = app, pg_catalog as $$
begin new.first_entered_at := coalesce(new.first_entered_at, now()); return new; end $$;
drop trigger if exists trg_marks_first_entry on app.exam_marks;
create trigger trg_marks_first_entry before insert on app.exam_marks for each row execute function app.trg_marks_first_entry();

-- ---- 3. exam plan name -> marks bucket (proposed rows are UNCONFIRMED until Management confirms) ----
create table if not exists app.exam_bucket_map (
  id             bigserial primary key,
  plan_exam_name text not null unique,
  bucket         text not null,
  confirmed      boolean not null default false,
  confirmed_by   text,
  confirmed_at   timestamptz,
  created_at     timestamptz not null default now()
);
insert into app.exam_bucket_map (plan_exam_name, bucket) values
  ('Formative Assessment 1','FA-1'), ('Formative Assessment 2','FA-2'), ('Formative Assessment 3','FA-3'), ('Formative Assessment 4','FA-4'),
  ('Summative Assessment 1','SA-1'), ('SA-1','SA-1'), ('Summative Assessment 2','SA-2')
on conflict (plan_exam_name) do nothing;

-- ---- 4. which lessons an exam covers (optional; target_month is the fallback) ----
create table if not exists app.exam_syllabus_scope (
  id              bigserial primary key,
  exam_name       text not null,
  class_code      text not null,
  subject         text not null,
  last_lesson_sort int not null,
  set_by          text,
  set_at          timestamptz not null default now(),
  constraint exam_scope_uq unique (exam_name, class_code, subject)
);

-- ---- 5. activities (events, not scores) ----
create table if not exists app.student_activity_types (
  code       text primary key,
  label      text not null,
  strand     text not null check (strand in ('CREATIVE','SPORTS','SCHOOL')),
  sort_order int  not null default 0,
  active     boolean not null default true
);
insert into app.student_activity_types (code,label,strand,sort_order) values
  ('DRAWING','Drawing','CREATIVE',1), ('PAINTING','Painting','CREATIVE',2), ('MUSIC','Music','CREATIVE',3), ('DANCE','Dance','CREATIVE',4),
  ('MARTIAL','Martial arts / karate','SPORTS',5), ('ATHLETICS','Athletics','SPORTS',6), ('GAMES','Games / team sport','SPORTS',7),
  ('ASSEMBLY','Assembly participation','SCHOOL',8), ('OTHER','Other activity','SCHOOL',9)
on conflict (code) do nothing;

create table if not exists app.student_activities (
  id             bigserial primary key,
  batch_id       uuid not null,
  student_uuid   uuid not null references app.students(student_uuid),
  class_code     text not null,
  academic_year  text not null,
  activity_code  text not null references app.student_activity_types(code),
  event_name     text not null default '',
  activity_date  date not null,
  result         text not null default 'Participated',
  note           text,
  created_by     text not null,
  created_by_id  bigint,
  created_at     timestamptz not null default now(),
  voided_at      timestamptz,
  voided_by      text,
  void_reason    text,
  constraint student_activities_uq unique (student_uuid, activity_code, activity_date, event_name)   -- duplicate submissions are no-ops
);
create index if not exists ix_sact_student on app.student_activities (student_uuid, academic_year);
create index if not exists ix_sact_class on app.student_activities (class_code, activity_date);

-- ---- 6. Spoken English monthly class check (append-only with supersession, like sg_results) ----
create table if not exists app.se_checks (
  id            bigserial primary key,
  academic_year text not null,
  check_month   text not null check (check_month ~ '^\d{4}-\d{2}$'),
  class_code    text not null,
  student_uuid  uuid not null references app.students(student_uuid),
  level         text not null check (level in ('SILENT','WORDS','SENTENCES','FLUENT')),
  checked_by    text not null,
  checked_by_id bigint,
  checked_on    date not null,
  supersedes_id bigint references app.se_checks(id),
  created_at    timestamptz not null default now()
);
create unique index if not exists uq_se_checks_chain on app.se_checks (student_uuid, check_month, (coalesce(supersedes_id, 0)));
create index if not exists ix_se_checks_class on app.se_checks (class_code, check_month);
create or replace function app.se_block_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only (history is never overwritten)', tg_table_name; end $$;
drop trigger if exists trg_se_checks_ro on app.se_checks;
create trigger trg_se_checks_ro before update or delete on app.se_checks for each row execute function app.se_block_mutation();

-- ---- 7. annual report release (a deliberate human action; nothing is ever sent) ----
create table if not exists app.student_report_releases (
  id            bigserial primary key,
  academic_year text not null,
  student_uuid  uuid not null references app.students(student_uuid),
  class_code    text not null,
  released_by   text not null,
  released_at   timestamptz not null default now(),
  remark_snapshot text,
  constraint report_release_uq unique (academic_year, student_uuid)
);

-- ---- 8. security: RLS enabled + forced, no policies; service_role only ----
do $$ declare t text; begin
  foreach t in array array['exam_bucket_map','exam_syllabus_scope','student_activity_types','student_activities','se_checks','student_report_releases'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format('revoke all on app.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on app.%I to service_role', t);
  end loop;
end $$;
do $$ declare s record; begin
  for s in select format('%I.%I', n.nspname, c.relname) as seq from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_depend d on d.objid = c.oid and d.deptype in ('a','i') join pg_class t on t.oid = d.refobjid
           where c.relkind = 'S' and n.nspname = 'app'
             and t.relname in ('exam_bucket_map','exam_syllabus_scope','student_activities','se_checks','student_report_releases')
  loop execute format('grant usage, select on sequence %s to service_role', s.seq); end loop;
end $$;

-- ---- 9. FLN ladders (inactive library rows; see header) ----
-- Seed FLN ladders into the EXISTING Student Growth library (active=false: the generic SG task generator never creates FLN tasks;
-- FLN tasks are created only by the FLN assessment workflow). Starter content written for this project, NOT an official SCERT/NIPUN text:
-- teachers/management must review the wording before the first baseline.
insert into app.sg_areas(code,name,sort_order,active) values ('FLN','Foundational literacy and numeracy',6,true) on conflict (code) do nothing;
insert into app.sg_competencies(code,area_code,name,objective,instructions,criteria,activity,is_core,sort_order,active) values
('FLN-READ','FLN','Reading','Reads independently in the medium of instruction','Ask the child to do the task for the level; record the highest level reached independently.','The child does the grade-level task for this domain without help.','Short oral or written task chosen by the class teacher.',false,10,false),
('FLN-WRITE','FLN','Writing','Writes independently in the medium of instruction','Ask the child to do the task for the level; record the highest level reached independently.','The child does the grade-level task for this domain without help.','Short oral or written task chosen by the class teacher.',false,11,false),
('FLN-SENT','FLN','Sentence formation','Forms correct sentences','Ask the child to do the task for the level; record the highest level reached independently.','The child does the grade-level task for this domain without help.','Short oral or written task chosen by the class teacher.',false,12,false),
('FLN-NUM','FLN','Number recognition','Reads and writes numbers','Ask the child to do the task for the level; record the highest level reached independently.','The child does the grade-level task for this domain without help.','Short oral or written task chosen by the class teacher.',false,13,false),
('FLN-ARITH','FLN','Arithmetic','Does basic number operations','Ask the child to do the task for the level; record the highest level reached independently.','The child does the grade-level task for this domain without help.','Short oral or written task chosen by the class teacher.',false,14,false)
on conflict (code) do nothing;
insert into app.sg_competency_grades(competency_id,class_code,l1,l2,l3,l4)
select c.id,v.cls,v.l1,v.l2,v.l3,v.l4 from (values
('FLN-READ','1','Cannot yet do this, even with help','Does part of it or needs help','Reads simple 2–3 letter words','Does it independently in new situations; above grade expectation'),
('FLN-READ','2','Cannot yet do this, even with help','Does part of it or needs help','Reads short sentences fluently','Does it independently in new situations; above grade expectation'),
('FLN-READ','3','Cannot yet do this, even with help','Does part of it or needs help','Reads a short paragraph with understanding','Does it independently in new situations; above grade expectation'),
('FLN-READ','4','Cannot yet do this, even with help','Does part of it or needs help','Reads a story and answers questions','Does it independently in new situations; above grade expectation'),
('FLN-READ','5','Cannot yet do this, even with help','Does part of it or needs help','Reads grade-level text fluently and explains the main idea','Does it independently in new situations; above grade expectation'),
('FLN-WRITE','1','Cannot yet do this, even with help','Does part of it or needs help','Writes letters and simple words','Does it independently in new situations; above grade expectation'),
('FLN-WRITE','2','Cannot yet do this, even with help','Does part of it or needs help','Writes short sentences','Does it independently in new situations; above grade expectation'),
('FLN-WRITE','3','Cannot yet do this, even with help','Does part of it or needs help','Writes 3–4 connected sentences','Does it independently in new situations; above grade expectation'),
('FLN-WRITE','4','Cannot yet do this, even with help','Does part of it or needs help','Writes a short paragraph','Does it independently in new situations; above grade expectation'),
('FLN-WRITE','5','Cannot yet do this, even with help','Does part of it or needs help','Writes a short passage with correct spelling','Does it independently in new situations; above grade expectation'),
('FLN-SENT','1','Cannot yet do this, even with help','Does part of it or needs help','Says a sentence about a picture','Does it independently in new situations; above grade expectation'),
('FLN-SENT','2','Cannot yet do this, even with help','Does part of it or needs help','Forms a sentence from given words','Does it independently in new situations; above grade expectation'),
('FLN-SENT','3','Cannot yet do this, even with help','Does part of it or needs help','Forms and orders sentences correctly','Does it independently in new situations; above grade expectation'),
('FLN-SENT','4','Cannot yet do this, even with help','Does part of it or needs help','Writes sentences using the correct tense','Does it independently in new situations; above grade expectation'),
('FLN-SENT','5','Cannot yet do this, even with help','Does part of it or needs help','Combines sentences logically','Does it independently in new situations; above grade expectation'),
('FLN-NUM','1','Cannot yet do this, even with help','Does part of it or needs help','Recognises numbers 1 to 99','Does it independently in new situations; above grade expectation'),
('FLN-NUM','2','Cannot yet do this, even with help','Does part of it or needs help','Recognises numbers up to 999','Does it independently in new situations; above grade expectation'),
('FLN-NUM','3','Cannot yet do this, even with help','Does part of it or needs help','Recognises numbers up to 9,999','Does it independently in new situations; above grade expectation'),
('FLN-NUM','4','Cannot yet do this, even with help','Does part of it or needs help','Recognises numbers up to 99,999','Does it independently in new situations; above grade expectation'),
('FLN-NUM','5','Cannot yet do this, even with help','Does part of it or needs help','Reads and writes numbers with place value up to 9,99,999','Does it independently in new situations; above grade expectation'),
('FLN-ARITH','1','Cannot yet do this, even with help','Does part of it or needs help','Adds and subtracts within 20','Does it independently in new situations; above grade expectation'),
('FLN-ARITH','2','Cannot yet do this, even with help','Does part of it or needs help','Adds and subtracts two-digit numbers','Does it independently in new situations; above grade expectation'),
('FLN-ARITH','3','Cannot yet do this, even with help','Does part of it or needs help','Adds and subtracts three-digit numbers with carrying; knows tables 2–5','Does it independently in new situations; above grade expectation'),
('FLN-ARITH','4','Cannot yet do this, even with help','Does part of it or needs help','Multiplies and divides simple numbers','Does it independently in new situations; above grade expectation'),
('FLN-ARITH','5','Cannot yet do this, even with help','Does part of it or needs help','Uses all four operations with larger numbers','Does it independently in new situations; above grade expectation')
) as v(code,cls,l1,l2,l3,l4) join app.sg_competencies c on c.code=v.code
on conflict (competency_id,class_code) do nothing;
