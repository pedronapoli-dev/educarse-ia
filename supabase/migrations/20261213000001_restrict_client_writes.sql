-- Migration: bloqueia escrita direta do cliente em users e plans
--
-- Plano, contadores de uso e vínculo com o Stripe só podem ser alterados pela API
-- (service_role). Antes, qualquer usuário logado conseguia escrever na própria linha
-- via /rest/v1 e se dar um plano pago ou criar planos acima do limite.

-- 1. Grants: o cliente só lê
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.users, public.plans
  FROM anon, authenticated;

-- 2. Policies: de FOR ALL para FOR SELECT
DROP POLICY IF EXISTS "users: próprio perfil" ON public.users;
CREATE POLICY "users: lê o próprio perfil" ON public.users
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "plans: próprio usuário" ON public.plans;
CREATE POLICY "plans: lê os próprios planos" ON public.plans
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- 3. A migration 007 devolveu EXECUTE a anon/authenticated, desfazendo a 005
REVOKE EXECUTE ON FUNCTION public.increment_api_calls(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_api_calls(uuid) TO service_role;
