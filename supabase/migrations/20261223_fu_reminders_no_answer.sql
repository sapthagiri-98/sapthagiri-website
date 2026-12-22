-- Fee follow-up: allow stage 3 (no-answer notice) in the reminder record. Additive: only widens a CHECK on the new, small fu_reminders table.
alter table app.fu_reminders drop constraint if exists fu_reminders_stage_check;
alter table app.fu_reminders add constraint fu_reminders_stage_check check (stage in (1, 2, 3));
