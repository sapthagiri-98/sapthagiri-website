-- Fee follow-up: record of WhatsApp payment reminders sent by hand by the administrator.
-- Additive only (new table). Nothing here touches fee_* tables. anon/authenticated stay denied; only the edge function (service_role) uses it.
create table if not exists app.fu_reminders (
  id           bigserial primary key,
  student_uuid uuid        not null,
  contact_id   bigint      not null references app.fu_contacts(id),
  stage        smallint    not null check (stage in (1, 2)),
  sent_by      text        not null,
  sent_at      timestamptz not null default now(),
  unique (contact_id, stage)
);
create index if not exists ix_fu_reminders_student on app.fu_reminders (student_uuid, sent_at desc);
alter table app.fu_reminders enable row level security;
alter table app.fu_reminders force row level security;
revoke all on app.fu_reminders from anon, authenticated;
revoke all on sequence app.fu_reminders_id_seq from anon, authenticated;
grant select, insert on app.fu_reminders to service_role;
grant usage, select on sequence app.fu_reminders_id_seq to service_role;
