-- Migration: hardening apontado pelo Supabase security advisor (BL-041)
--
-- Nenhum item é vazamento ativo (o RLS continua protegendo as linhas), mas todos
-- ampliam a superfície exposta.

-- 1. GraphQL (lints 0026/0027): nada no código usa /graphql/v1 (o web só lê
--    public.users via PostgREST como `authenticated`). Sem a extensão, nenhuma
--    tabela de public aparece no schema GraphQL para anon/authenticated.
DROP EXTENSION IF EXISTS pg_graphql;

-- anon nunca lê tabelas diretamente: login e dados passam pela API (service_role)
-- ou por sessão autenticada.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

-- 2. SECURITY DEFINER chamável via /rest/v1/rpc (lints 0028/0029): triggers
--    seguem funcionando, pois não dependem de EXECUTE dos papéis de cliente.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- rls_auto_enable() foi criada fora das migrations (event trigger em prod),
-- então só existe lá; o guard mantém local/CI passando.
DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;

-- 3. search_path mutável (lint 0011): o corpo só usa now() (pg_catalog).
ALTER FUNCTION public.update_updated_at() SET search_path = '';

-- 4. token_usage_log (lint 0008): RLS sem policy é intencional. Só a API
--    (service_role) lê/escreve; a migration 20261124000001 já revoga os papéis de cliente.
COMMENT ON TABLE public.token_usage_log IS
  'Uso de tokens por chamada à Claude. RLS ativo sem policy de propósito: só service_role acessa.';
