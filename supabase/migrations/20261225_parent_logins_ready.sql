-- Parent logins: every mobile number gets a ready 6-digit password, which the office can show or change.
-- code_enc = that password, encrypted by student-portal-api (empty once the parent has chosen their own). sent_* = WhatsApp message opened by the office.
alter table app.parent_logins add column if not exists code_enc text;
alter table app.parent_logins add column if not exists sent_at timestamptz;
alter table app.parent_logins add column if not exists sent_by text;
