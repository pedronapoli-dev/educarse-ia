-- Migration: bloqueia escrita direta do cliente nas tabelas de conteúdo e progresso
--
-- Completa a 20261213000001: o frontend não escreve em nenhuma destas tabelas,
-- só a API (service_role). skill_usage_log já era protegida por RLS, mas ainda
-- tinha os grants, incluindo TRUNCATE, que a RLS não cobre.

-- 1. Grants: o cliente só lê
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.subjects, public.exercises, public.study_sessions, public.skill_usage_log
  FROM anon, authenticated;

-- 2. Policies: de FOR ALL para FOR SELECT
DROP POLICY IF EXISTS "subjects: próprio usuário" ON public.subjects;
CREATE POLICY "subjects: lê as próprias ementas" ON public.subjects
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "exercises: próprio usuário" ON public.exercises;
CREATE POLICY "exercises: lê os próprios exercícios" ON public.exercises
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "sessions: próprio usuário" ON public.study_sessions;
CREATE POLICY "sessions: lê as próprias sessões" ON public.study_sessions
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
