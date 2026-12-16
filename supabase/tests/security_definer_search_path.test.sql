-- SECURITY DEFINER functions run with their owner's rights. Without a fixed
-- search_path, an unqualified name can resolve to an object in a schema the
-- caller controls. Every such function in public must pin search_path.
begin;
select plan(1);

select is_empty(
  $$
    select p.proname::text
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef
       and not exists (
         select 1
           from unnest(coalesce(p.proconfig, array[]::text[])) as setting
          where setting like 'search_path=%'
       )
  $$,
  'every SECURITY DEFINER function in public sets search_path'
);

select * from finish();
rollback;
