-- Scheduled jobs for Management Intelligence + Student Growth.  NOT a migration and NOT applied automatically.
-- Run manually (SQL editor) ONLY after: the two migrations are applied, MI_CRON_SECRET is set as an Edge Function secret,
-- and mi-api / student-growth-api are deployed. Same pattern as the existing job `attendance-reminder-5min`.
--
-- 1) Store the SAME secret value in Vault once (replace the placeholder; never commit the real value):
--      select vault.create_secret('<paste MI_CRON_SECRET value>', 'mi_cron_secret');
-- 2) Then run the block below.
--
-- Schedules are UTC. IST = UTC+5:30.   Sat 22:00 IST = Sat 16:30 UTC.   Sun 09:00 IST = Sun 03:30 UTC.   Daily 06:00 IST = 00:30 UTC.
-- The function itself re-checks the IST window and is idempotent (a finished week is skipped), so a duplicate firing is harmless.

select cron.schedule('mi-weekly-report', '30 16 * * 6', $job$
  select net.http_post(
    url := 'https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/mi-api',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mi_cron_secret')),
    body := '{"fn":"miRunWeek","args":[{}]}'::jsonb, timeout_milliseconds := 120000);
$job$);

select cron.schedule('mi-weekly-catchup', '30 3 * * 0', $job$
  select net.http_post(
    url := 'https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/mi-api',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mi_cron_secret')),
    body := '{"fn":"miRunWeek","args":[{}]}'::jsonb, timeout_milliseconds := 120000);
$job$);

select cron.schedule('sg-daily-generate', '30 0 * * *', $job$
  select net.http_post(
    url := 'https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/student-growth-api',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mi_cron_secret')),
    body := '{"fn":"sgCronGenerate","args":[]}'::jsonb, timeout_milliseconds := 120000);
$job$);

-- Check:    select jobname, schedule, active from cron.job where jobname in ('mi-weekly-report','mi-weekly-catchup','sg-daily-generate');
-- Rollback: select cron.unschedule('mi-weekly-report'); select cron.unschedule('mi-weekly-catchup'); select cron.unschedule('sg-daily-generate');
