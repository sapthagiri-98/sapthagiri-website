-- =============================================================================
-- Student Growth Passport (sg_*) — ADDITIVE ONLY. NOT applied automatically.
--  * Students/teachers/classes are NOT duplicated: sg_* rows reference
--    app.students(student_uuid) and app.users(id); class + year come from
--    app.student_enrollments. app.fee_students is deliberately NOT used.
--  * Results are immutable (append-only; corrections add a new row).
--  * RLS enabled + forced, no policies (service-role edge function only).
-- =============================================================================

create table if not exists app.sg_settings (
  key        text primary key,
  value      jsonb       not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- ---- competency library (configurable) ----
create table if not exists app.sg_areas (
  code       text primary key,                 -- TEL ENG HIN MAT SPK
  name       text not null,
  sort_order int  not null default 0,
  active     boolean not null default true
);

create table if not exists app.sg_competencies (
  id           bigserial primary key,
  code         text    not null unique,        -- e.g. ENG-READ-SENT
  area_code    text    not null references app.sg_areas(code),
  name         text    not null,
  objective    text    not null,
  instructions text    not null,               -- how to assess
  criteria     text    not null,               -- observable success criteria
  activity     text    not null,               -- suggested assessment activity
  is_core      boolean not null default true,  -- assessed at baseline / term / final
  sort_order   int     not null default 0,
  active       boolean not null default true
);
create index if not exists ix_sg_comp_area on app.sg_competencies (area_code, sort_order);

-- grade-wise mapping: where a competency applies + what each level means THERE
create table if not exists app.sg_competency_grades (
  competency_id bigint not null references app.sg_competencies(id),
  class_code    text   not null,               -- Nursery LKG UKG 1..10
  l1            text   not null,
  l2            text   not null,
  l3            text   not null,
  l4            text   not null,
  activity      text,                          -- grade-specific activity override
  rotation_slot int    not null default 0,     -- which monthly rotation group (0..n-1)
  primary key (competency_id, class_code)
);

-- ---- who assesses what (history kept: rows are ended, never deleted) ----
create table if not exists app.sg_assignments (
  id            bigserial primary key,
  academic_year text    not null,
  class_code    text    not null,
  area_code     text    not null references app.sg_areas(code),
  competency_id bigint  references app.sg_competencies(id),   -- NULL = the whole area
  user_id       bigint  not null references app.users(id),
  user_name     text    not null,
  valid_from    date    not null default current_date,
  valid_to      date,                                         -- NULL = open ended
  note          text,
  created_by    text    not null,
  created_at    timestamptz not null default now(),
  ended_by      text,
  constraint sg_assign_dates_ck check (valid_to is null or valid_to >= valid_from)
);
-- at most one OPEN assignment per (year, class, area, competency-or-whole-area)
create unique index if not exists uq_sg_assign_open
  on app.sg_assignments (academic_year, class_code, area_code, coalesce(competency_id, 0))
  where valid_to is null;
create index if not exists ix_sg_assign_user on app.sg_assignments (user_id, academic_year);

-- ---- assessment schedule (baseline / monthly / term / final windows) ----
create table if not exists app.sg_cycles (
  id            bigserial primary key,
  academic_year text    not null,
  kind          text    not null check (kind in ('BASELINE','MONTHLY','TERM','FINAL')),
  period_key    text    not null,                  -- '2026-12', 'BASE', 'T1', 'FINAL'
  label         text    not null,
  opens_on      date    not null,
  closes_on     date    not null,
  rotation_index int,                              -- which rotation group (MONTHLY)
  generated_at  timestamptz,
  created_by    text,
  constraint sg_cycles_uq unique (academic_year, kind, period_key),
  constraint sg_cycles_dates_ck check (closes_on >= opens_on)
);

-- ---- generated per-student tasks (idempotent via unique key) ----
create table if not exists app.sg_tasks (
  id            bigserial primary key,
  cycle_id      bigint  not null references app.sg_cycles(id),
  academic_year text    not null,
  student_uuid  uuid    not null references app.students(student_uuid),
  class_code    text    not null,
  competency_id bigint  not null references app.sg_competencies(id),
  status        text    not null default 'PENDING' check (status in ('PENDING','DONE','ABSENT')),
  status_by     text,
  status_at     timestamptz,
  created_at    timestamptz not null default now(),
  constraint sg_tasks_uq unique (cycle_id, student_uuid, competency_id)
);
create index if not exists ix_sg_tasks_class on app.sg_tasks (academic_year, class_code, status);
create index if not exists ix_sg_tasks_student on app.sg_tasks (student_uuid, academic_year);

-- ---- immutable results. ABSENT / NOT ASSESSED are task states, never a level. ----
create table if not exists app.sg_results (
  id            bigserial primary key,
  task_id       bigint  not null references app.sg_tasks(id),
  academic_year text    not null,
  student_uuid  uuid    not null references app.students(student_uuid),
  class_code    text    not null,
  competency_id bigint  not null references app.sg_competencies(id),
  cycle_id      bigint  not null references app.sg_cycles(id),
  cycle_kind    text    not null,
  level         text    not null check (level in ('L1','L2','L3','L4')),
  observation   text,
  assessed_on   date    not null,
  assessor_id   bigint  references app.users(id),
  assessor_name text    not null,
  supersedes_id bigint  references app.sg_results(id),   -- a correction points at what it replaces
  created_at    timestamptz not null default now()
);
create index if not exists ix_sg_res_student on app.sg_results (student_uuid, academic_year, competency_id, id);
create index if not exists ix_sg_res_task on app.sg_results (task_id, id);

-- ---- report remarks + generation log ----
create table if not exists app.sg_remarks (
  academic_year     text   not null,
  student_uuid      uuid   not null references app.students(student_uuid),
  teacher_remark    text,
  principal_remark  text,
  updated_by        text,
  updated_at        timestamptz not null default now(),
  primary key (academic_year, student_uuid)
);

create table if not exists app.sg_reports (
  id            bigserial primary key,
  academic_year text   not null,
  student_uuid  uuid   not null references app.students(student_uuid),
  class_code    text   not null,
  sha256        text,
  generated_by  text   not null,
  generated_at  timestamptz not null default now()
);
create index if not exists ix_sg_reports_year on app.sg_reports (academic_year, class_code);

-- ---- results are append-only ----
create or replace function app.sg_block_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only (assessment history is never overwritten)', tg_table_name; end $$;
drop trigger if exists trg_sg_results_ro on app.sg_results;
create trigger trg_sg_results_ro before update or delete on app.sg_results
  for each row execute function app.sg_block_mutation();

do $$ declare t text; begin
  foreach t in array array['sg_settings','sg_areas','sg_competencies','sg_competency_grades','sg_assignments','sg_cycles','sg_tasks','sg_results','sg_remarks','sg_reports'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
  end loop; end $$;
