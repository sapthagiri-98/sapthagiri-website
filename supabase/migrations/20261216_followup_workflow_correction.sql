-- Fee follow-up workflow correction. ADDITIVE ONLY. Not applied to any database by this commit.
-- No fee, payment, allocation, receipt, authentication or permission object is touched; existing rows are untouched.
-- Apply ORDER: this migration first, then deploy the followup-api Edge Function that reads these objects.

-- 1. Optional amount the parent said they would pay (teacher-entered, informational; never used as payment proof).
alter table app.fu_contacts add column if not exists committed_amount numeric(12,2);

-- 2. Administrator decisions on referred cases. Exactly two kinds. Append-only; the latest row per student wins.
create table if not exists app.fu_admin_decisions (
  id            bigserial primary key,
  student_uuid  uuid        not null,
  class_code    text        not null,
  academic_year text        not null,
  decision      text        not null,                 -- REQUIRE_AMOUNT | HOLD
  amount        numeric(12,2),                        -- REQUIRE_AMOUNT: amount the parent must clear
  review_on     date,                                 -- HOLD: case returns to Need a call ON this date. REQUIRE_AMOUNT: optional follow-up date (none = teacher calls immediately)
  reason_code   text,                                 -- HOLD: RECENT_PAYMENT | MEET_PRINCIPAL | HARDSHIP | CONCESSION | OTHER
  note          text,
  decided_by    text        not null,
  decided_at    timestamptz not null default now(),
  constraint fu_admin_decisions_kind_ck check (decision in ('REQUIRE_AMOUNT','HOLD')),
  constraint fu_admin_decisions_shape_ck check (
    (decision = 'REQUIRE_AMOUNT' and amount is not null and amount > 0) or
    (decision = 'HOLD' and review_on is not null and amount is null))
);
create index if not exists ix_fu_admin_decisions_student on app.fu_admin_decisions (student_uuid, decided_at desc);

alter table app.fu_admin_decisions enable row level security;
alter table app.fu_admin_decisions force row level security;
revoke all on app.fu_admin_decisions from anon, authenticated;
revoke all on sequence app.fu_admin_decisions_id_seq from anon, authenticated;
grant usage, select on sequence app.fu_admin_decisions_id_seq to service_role;
