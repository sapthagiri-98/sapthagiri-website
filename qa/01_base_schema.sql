-- QA ONLY. Structure of the production tables that MI/SG read, recreated empty in a disposable LOCAL Supabase stack.
-- No production data. Grants deliberately mirror production (service_role: INSERT/SELECT/UPDATE on tables; USAGE on the
-- sequences that existed BEFORE the MI/SG migrations; no client-role grants).
create schema if not exists app;
create type app.att_session as enum ('Morning','Afternoon');
create type app.att_status  as enum ('P','A');
create type app.enroll_type as enum ('Admission','Promotion','Rejoin','Migrated');
create table app.users (id bigint generated always as identity primary key, name text not null, role text not null, password_hash text,
  phone text, emp_code text, campus text, permissions jsonb, student_uuid uuid, is_active boolean not null default true,
  created_on timestamptz default now(), user_code text, active boolean default true, updated_at timestamptz);
create table app.sessions (id uuid primary key default gen_random_uuid(), user_id bigint not null references app.users(id), token text not null unique,
  issued_at timestamptz not null default now(), expires_at timestamptz not null);
create table app.audit_logs (id bigint generated always as identity primary key, module text, user_name text, action text, entity text, entity_id text,
  previous_value jsonb, new_value jsonb, created_at timestamptz default now());
create table app.students (student_uuid uuid primary key default gen_random_uuid(), student_id text not null unique, admission_number text, name text not null,
  father_name text, mother_name text, phone1 text, phone2 text, dob date, gender text, is_active boolean not null default true,
  created_on timestamptz not null default now(), created_by text, updated_on timestamptz, updated_by text, roll_no smallint);
create table app.student_enrollments (id bigint generated always as identity primary key, student_uuid uuid not null references app.students(student_uuid),
  academic_year text not null, class text not null, enrollment_type app.enroll_type not null default 'Admission', enrollment_date date, leaving_date date,
  leaving_reason text, remarks text, created_on timestamptz not null default now(), created_by text, roll_number integer);
create table app.class_incharge (id bigint generated always as identity primary key, class_code text not null, user_id bigint not null references app.users(id),
  user_name text not null, is_primary boolean not null default true, active boolean not null default true, assigned_by text not null default 'qa',
  assigned_at timestamptz not null default now(), note text, ended_by text, ended_at timestamptz, end_reason text);
create table app.teacher_aliases (id bigint generated always as identity primary key, alias_name text not null, user_id bigint not null references app.users(id),
  created_at timestamptz not null default now(), created_by text);
create table app.attendance_records (id bigint generated always as identity primary key, student_uuid uuid not null, class text not null, att_date date not null,
  session app.att_session not null, status app.att_status not null, marked_by text, marked_at timestamptz not null default now());
create table app.holidays (id bigint generated always as identity primary key, reason text not null, date_from date not null, date_to date not null,
  classes text not null default 'All', session text not null default 'Both', applies_to_staff boolean not null default false, added_on timestamptz not null default now());
create table app.exam_marks (id bigint generated always as identity primary key, class text not null, student_id text not null, student_name text, roll integer,
  bucket text not null, component text not null, subject text not null, scored numeric, max numeric, absent boolean not null default false, entered_by text,
  entered_at timestamptz not null default now());
create table app.syllabus_lessons (id bigint generated always as identity primary key, class text not null, subject text not null, lesson_no text, name text not null,
  target_month text, drive_link text, item_type text not null default 'lesson', sort_order integer not null default 0, created_at timestamptz not null default now(), strand_subject text);
create table app.syllabus_lesson_progress (id bigint generated always as identity primary key, task_key text not null, class text not null, subject text not null,
  lesson_name text not null, state text not null, notes text, completed_on date, updated_by text, updated_at timestamptz not null default now());
create table app.homework_entries (id bigint generated always as identity primary key, entry_date date not null, class text not null, subject text not null,
  homework text, author text, updated_at timestamptz not null default now());
create table app.hw_timetable (id bigint generated always as identity primary key, class text not null, weekday integer not null, period_no integer not null,
  period_label text, subject text not null, teacher_name text, teacher_phone text, is_activity boolean not null default false, created_at timestamptz not null default now());
create table app.fee_settings (key text primary key, value text);
create table app.fee_charges (id bigint generated always as identity primary key, student_id text not null, academic_year text not null, fee_type_code text not null,
  amount numeric not null, updated_by text, updated_at timestamptz);
create table app.fee_payments (id bigint generated always as identity primary key, receipt_id text not null, student_id text not null, receipt_year text not null,
  pay_date date not null, mode text not null default 'Cash', amount numeric not null, received_by text, remarks text, void boolean not null default false,
  void_reason text, created_at timestamptz default now());
create table app.fee_payment_allocations (id bigint generated always as identity primary key, payment_id bigint not null, academic_year text not null,
  fee_type_code text not null, amount numeric not null);
create table app.fu_contacts (id bigint generated always as identity primary key, student_uuid uuid not null, class_code text not null, academic_year text not null,
  contacted_on date not null, outcome text not null, response text, promised_on date, remark text, referred boolean not null default false,
  created_by text not null default 'qa', created_by_id bigint, created_at timestamptz not null default now());

create or replace function app.audit(p_module text, p_user text, p_action text, p_entity text, p_entity_id text, p_prev jsonb, p_new jsonb)
 returns void language sql as $f$ insert into app.audit_logs(module,user_name,action,entity,entity_id,previous_value,new_value) values (p_module,p_user,p_action,p_entity,p_entity_id,p_prev,p_new); $f$;
create or replace function app.whoami(p_token text) returns jsonb language sql stable as $f$
  select case when s.token is null or s.expires_at < now() then null
    else jsonb_build_object('name', u.name, 'role', u.role, 'permissions', coalesce(u.permissions,'{}'::jsonb), 'is_active', u.is_active) end
  from app.sessions s join app.users u on u.id = s.user_id where s.token = p_token; $f$;

-- Production grant model (read from production catalog): RLS forced on the sensitive tables, service_role has i/s/u, sequences granted at the time.
grant usage on schema app to service_role;
grant select, insert, update on all tables in schema app to service_role;
grant usage, select on all sequences in schema app to service_role;      -- only the sequences that exist NOW (as in production)
grant execute on all functions in schema app to service_role;
alter default privileges for role postgres in schema app grant select, insert, update on tables to service_role;
-- NOTE: no default privilege for sequences (mirrors production): sequences created later get no service_role grant.
