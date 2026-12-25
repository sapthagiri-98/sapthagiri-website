-- Private messages from parents to the management (Student portal). Additive only: one new table, nothing existing is touched.
-- anon/authenticated stay denied; only the student-portal-api edge function (service_role) uses it. Messages cannot be deleted from the app.
create table if not exists app.parent_feedback (
  id           bigserial primary key,
  student_uuid uuid        not null references app.students(student_uuid),
  class        text        not null,
  kind         text        not null check (kind in ('Complaint', 'Suggestion', 'Other')),
  message      text        not null check (char_length(message) between 1 and 2000),
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  read_by      text
);
create index if not exists ix_parent_feedback_student on app.parent_feedback (student_uuid, created_at desc);
alter table app.parent_feedback enable row level security;
alter table app.parent_feedback force row level security;
revoke all on app.parent_feedback from public, anon, authenticated;
revoke all on sequence app.parent_feedback_id_seq from public, anon, authenticated;
grant select, insert on app.parent_feedback to service_role;
grant update (read_at, read_by) on app.parent_feedback to service_role;
grant usage, select on sequence app.parent_feedback_id_seq to service_role;
