-- FLN Audit (Foundational Literacy and Numeracy). Additive only: two new tables. Nothing existing is changed.
-- anon/authenticated stay denied; only the edge function (service_role) uses them.
create table if not exists app.fln_rounds (
  id            serial primary key,
  name          text        not null unique,
  academic_year text        not null,
  created_by    text        not null,
  created_at    timestamptz not null default now()
);
create table if not exists app.fln_results (
  id           bigserial primary key,
  round_id     int         not null references app.fln_rounds(id),
  student_uuid uuid        not null references app.students(student_uuid),
  class        text        not null,
  part         text        not null check (part in ('oral', 'en', 'te', 'hi', 'ma')),
  data         jsonb       not null,
  auditor      text        not null,
  audited_at   timestamptz not null default now(),
  unique (round_id, student_uuid, part)
);
create index if not exists ix_fln_results_class on app.fln_results (round_id, class);
alter table app.fln_rounds  enable row level security;
alter table app.fln_rounds  force  row level security;
alter table app.fln_results enable row level security;
alter table app.fln_results force  row level security;
revoke all on app.fln_rounds, app.fln_results from public, anon, authenticated;
revoke all on sequence app.fln_rounds_id_seq, app.fln_results_id_seq from public, anon, authenticated;
grant select, insert on app.fln_rounds to service_role;
grant select, insert, update on app.fln_results to service_role;
grant usage, select on sequence app.fln_rounds_id_seq, app.fln_results_id_seq to service_role;
insert into app.fln_rounds (name, academic_year, created_by) values ('December 2026', '2026-27', 'Setup') on conflict (name) do nothing;
