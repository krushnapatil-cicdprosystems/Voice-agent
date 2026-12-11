-- Run with psql against the local Supabase database after migration.
do $$
declare
  tbl regclass;
  name text;
begin
  foreach name in array array['documents','document_pages','document_sections','document_tables','document_images','document_chunks','chunk_sources','ingestion_jobs','chat_sessions','chat_messages','answer_citations','query_logs'] loop
    tbl := ('public.' || name)::regclass;
    if not (select relrowsecurity from pg_class where oid = tbl)
      or has_table_privilege('anon', tbl, 'SELECT')
      or has_table_privilege('authenticated', tbl, 'SELECT')
      or not has_table_privilege('service_role', tbl, 'SELECT')
      or exists(select from pg_policy where polrelid = tbl and polpermissive)
    then raise exception 'Unexpected access configuration for %', name; end if;
  end loop;
end $$;

-- A known row must be invisible even when the role has SELECT permission.
-- Transaction-scoped grants isolate the RLS check from the ordinary grant check.
begin;
insert into public.documents (report_year, version, title, content_hash, storage_path, byte_size)
values ('rls-verification', gen_random_uuid()::text, 'Local RLS probe',
        encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), 'verification', 1);
grant select on public.documents to anon, authenticated;
set local role anon;
do $$ begin
  if exists(select from public.documents where report_year = 'rls-verification') then
    raise exception 'Anonymous role could read the probe';
  end if;
end $$;
reset role;
set local role authenticated;
do $$ begin
  if exists(select from public.documents where report_year = 'rls-verification') then
    raise exception 'Authenticated role could read the probe';
  end if;
end $$;
reset role;
rollback;
