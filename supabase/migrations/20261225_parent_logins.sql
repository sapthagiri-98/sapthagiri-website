-- Parent portal logins: one per registered mobile number (students.phone1), shared by the brothers and sisters. Additive only.
-- Passwords are stored only as salted hashes. anon/authenticated stay denied; only student-portal-api (service_role) uses it.
create table if not exists app.parent_logins (
  phone         text        primary key check (phone ~ '^[0-9]{10}$'),
  pass_hash     text        not null,
  must_change   boolean     not null default true,
  temp_expires  timestamptz,
  version       int         not null default 1,
  fails         int         not null default 0,
  locked_until  timestamptz,
  students      uuid[]      not null default '{}',
  issued_at     timestamptz not null,
  issued_by     text        not null,
  changed_at    timestamptz,
  last_login_at timestamptz
);
alter table app.parent_logins enable row level security;
alter table app.parent_logins force row level security;
revoke all on app.parent_logins from public, anon, authenticated;
grant select, insert, update on app.parent_logins to service_role;
