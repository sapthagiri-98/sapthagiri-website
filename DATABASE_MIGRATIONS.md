# Database migrations (NOT applied)

Nothing in this change has been applied to production. Both files are **additive and idempotent** (`create ... if not exists`, drop-then-create triggers). They touch only new `app.mi_*` / `app.sg_*` objects, one new private storage bucket, and no existing table.

| Order | File | Creates |
|---|---|---|
| 1 | `supabase/migrations/20261204_management_intelligence.sql` | `mi_settings, mi_runs, mi_snapshots, mi_findings, mi_verifications, mi_actions, mi_action_history, mi_reports`; append-only triggers; RLS; bucket `mi-reports` (private) |
| 2 | `supabase/migrations/20261204_student_growth.sql` | `sg_settings, sg_areas, sg_competencies, sg_competency_grades, sg_assignments, sg_cycles, sg_tasks, sg_results, sg_remarks, sg_reports`; append-only trigger on `sg_results`; RLS |
| 3 (manual) | `supabase/ops/mi_sg_cron.sql` | pg_cron jobs - after functions are deployed |

## Before applying
1. Take a backup / note the current migration list.
2. Apply to a **Supabase branch or staging project first** and run the checks below.
3. RLS is enabled with no browser policies: all access goes through the Edge Functions (service role). No service key ever reaches the browser.

## Verify after applying
```sql
select count(*) from information_schema.tables where table_schema='app' and (table_name like 'mi\_%' or table_name like 'sg\_%'); -- expect 18
select id, public from storage.buckets where id='mi-reports';                                                          -- public = false
```

## Rollback (before any data is written)
```sql
select cron.unschedule(jobname) from cron.job where jobname in ('mi-weekly-report','mi-weekly-catchup','sg-daily-generate');
drop table if exists app.mi_action_history, app.mi_actions, app.mi_reports, app.mi_findings, app.mi_snapshots, app.mi_verifications, app.mi_runs, app.mi_settings cascade;
drop table if exists app.sg_reports, app.sg_remarks, app.sg_results, app.sg_tasks, app.sg_cycles, app.sg_assignments, app.sg_competency_grades, app.sg_competencies, app.sg_areas, app.sg_settings cascade;
delete from storage.buckets where id='mi-reports';   -- only after emptying it
```
Once real data exists, prefer disabling the modules (permission `false`) over dropping tables: snapshots and assessment history are append-only by design.
