-- Fix (QA defect D-001): the service-role Edge Functions mi-api / student-growth-api INSERT into tables whose ids are bigserial.
-- The MI/SG migrations created those sequences but, unlike the pre-existing app.* sequences, service_role was not granted USAGE,
-- so every first write failed with "permission denied for sequence mi_*_id_seq / sg_*_id_seq".
-- Additive and idempotent. Grants only on the sequences owned by app.mi_* / app.sg_* tables; nothing else changes.
-- Roles anon/authenticated receive nothing.
do $$
declare s record;
begin
  for s in
    select format('%I.%I', n.nspname, c.relname) as seq
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_depend d on d.objid = c.oid and d.deptype in ('a','i')
    join pg_class t on t.oid = d.refobjid
    where c.relkind = 'S' and n.nspname = 'app' and (t.relname like 'mi\_%' or t.relname like 'sg\_%')
  loop
    execute format('grant usage, select on sequence %s to service_role', s.seq);
  end loop;
end $$;
