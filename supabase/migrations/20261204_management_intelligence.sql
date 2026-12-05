-- =============================================================================
-- Management Intelligence (mi_*) — ADDITIVE ONLY. NOT applied automatically.
--  * New tables only; no existing table/column/policy/function is altered.
--  * RLS ENABLED + FORCED with NO policies (same as app.users / app.fu_*): anon and
--    authenticated keys can read/write nothing. Only the service-role edge function
--    `mi-api` can, and it enforces Management / teacher-scope server-side.
--  * Re-runnable (IF NOT EXISTS). Rollback: see DATABASE_MIGRATIONS.md.
-- =============================================================================

-- ---- settings (thresholds, verification window) ----
create table if not exists app.mi_settings (
  key        text primary key,
  value      jsonb       not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- ---- one row per reporting week (the idempotency claim) ----
create table if not exists app.mi_runs (
  id          bigserial primary key,
  week_start  date        not null,                    -- Monday (IST)
  week_end    date        not null,                    -- Saturday (IST)
  run_type    text        not null default 'WEEKLY',
  status      text        not null default 'CLAIMED'
              check (status in ('CLAIMED','COLLECTED','ANALYSED','RENDERED','SUCCESS','FAILED')),
  stage_note  text,
  attempts    int         not null default 1,
  trigger     text        not null default 'cron',     -- cron | catchup | manual
  started_at  timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  finished_at timestamptz,
  error       text,
  constraint mi_runs_week_ck check (week_end >= week_start),
  constraint mi_runs_uq unique (week_start, run_type)
);

-- ---- immutable weekly snapshots of derived metrics ----
create table if not exists app.mi_snapshots (
  id            bigserial primary key,
  run_id        bigint      not null references app.mi_runs(id),
  week_start    date        not null,
  metric_key    text        not null,
  scope         text        not null default 'school', -- school | class | teacher | subject
  scope_id      text        not null default '',
  value         numeric,
  numerator     numeric,
  denominator   numeric,
  unit          text,
  formula       text        not null,
  source_table  text        not null,
  period_start  date        not null,
  period_end    date        not null,
  verification  text        not null default 'SYSTEM'
                check (verification in ('SYSTEM','VERIFIED','UNVERIFIED')),
  created_at    timestamptz not null default now(),
  constraint mi_snapshots_uq unique (run_id, metric_key, scope, scope_id)
);
create index if not exists ix_mi_snap_week on app.mi_snapshots (week_start, metric_key);

-- ---- Saturday teacher verification ----
create table if not exists app.mi_verifications (
  id           bigserial primary key,
  week_start   date        not null,
  teacher_id   bigint      not null references app.users(id),
  teacher_name text        not null,
  class_code   text        not null,
  area         text        not null check (area in ('ATTENDANCE','HOMEWORK','MARKS','SYLLABUS')),
  status       text        not null check (status in ('CONFIRMED','MISSED','EXPLAINED','ISSUE')),
  note         text,
  submitted_at timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint mi_verif_uq unique (week_start, teacher_id, class_code, area),
  constraint mi_verif_note_ck check (status = 'CONFIRMED' or length(coalesce(note,'')) > 0)
);
create index if not exists ix_mi_verif_week on app.mi_verifications (week_start);

-- ---- rule findings (facts / data-quality / suggestions kept apart) ----
create table if not exists app.mi_findings (
  id         bigserial primary key,
  run_id     bigint      not null references app.mi_runs(id),
  week_start date        not null,
  rule_key   text        not null,
  kind       text        not null check (kind in ('FACT','DATA_QUALITY','SUGGESTION')),
  severity   text        not null check (severity in ('INFO','ATTENTION','HIGH','CRITICAL')),
  scope      text        not null default 'school',
  scope_id   text        not null default '',
  title      text        not null,
  detail     text,
  evidence   jsonb,
  created_at timestamptz not null default now(),
  constraint mi_findings_uq unique (run_id, rule_key, scope, scope_id)
);
create index if not exists ix_mi_findings_week on app.mi_findings (week_start, kind);

-- ---- Monday-meeting action tracker ----
create table if not exists app.mi_actions (
  id            bigserial primary key,
  description   text        not null,
  owner_user_id bigint      references app.users(id),
  owner_name    text,
  priority      text        not null default 'MEDIUM' check (priority in ('LOW','MEDIUM','HIGH','URGENT')),
  due_date      date,
  status        text        not null default 'PENDING'
                check (status in ('PENDING','IN_PROGRESS','COMPLETED','DEFERRED')),  -- OVERDUE is derived (open + due_date < today)
  remarks       text,
  meeting_week  date,                                   -- Monday of the week the decision was recorded
  created_by    text        not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  closed_at     timestamptz
);
create index if not exists ix_mi_actions_open on app.mi_actions (status, due_date);

create table if not exists app.mi_action_history (
  id          bigserial primary key,
  action_id   bigint      not null references app.mi_actions(id),
  from_status text,
  to_status   text        not null,
  remark      text,
  changed_by  text        not null,
  changed_at  timestamptz not null default now()
);
create index if not exists ix_mi_ah_action on app.mi_action_history (action_id, changed_at);

-- ---- generated report files (private bucket) ----
create table if not exists app.mi_reports (
  id           bigserial primary key,
  run_id       bigint      not null references app.mi_runs(id),
  week_start   date        not null,
  kind         text        not null check (kind in ('PDF','PPTX')),
  storage_path text        not null,
  size_bytes   bigint,
  sha256       text,
  generated_at timestamptz not null default now(),
  constraint mi_reports_uq unique (week_start, kind)
);

-- ---- history is append-only: block UPDATE/DELETE on immutable tables ----
create or replace function app.mi_block_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only (history is never overwritten)', tg_table_name; end $$;

drop trigger if exists trg_mi_snapshots_ro on app.mi_snapshots;
create trigger trg_mi_snapshots_ro before update or delete on app.mi_snapshots
  for each row execute function app.mi_block_mutation();
drop trigger if exists trg_mi_action_history_ro on app.mi_action_history;
create trigger trg_mi_action_history_ro before update or delete on app.mi_action_history
  for each row execute function app.mi_block_mutation();

-- ---- RLS: enabled + forced, no policies ----
do $$ declare t text; begin
  foreach t in array array['mi_settings','mi_runs','mi_snapshots','mi_verifications','mi_findings','mi_actions','mi_action_history','mi_reports'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
  end loop; end $$;

-- ---- private storage bucket for weekly PDF/PPTX ----
insert into storage.buckets (id, name, public) values ('mi-reports','mi-reports', false)
  on conflict (id) do nothing;
