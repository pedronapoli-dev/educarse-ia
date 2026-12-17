-- Migration: o aluno não lê o gabarito direto do banco
--
-- A API só devolve answer e explanation depois que a resposta do aluno foi
-- salva (BL-026). Sem esta migration, a sessão do próprio aluno ainda leria as
-- duas colunas pelo PostgREST. O frontend não consulta esta tabela direto;
-- quem precisa do gabarito é a API (service_role), que não é afetada.

REVOKE SELECT ON public.exercises FROM anon, authenticated;

GRANT SELECT (
  id, plan_id, user_id, topic, question, options, scaffolded_hint, type,
  user_answer, answered_at, created_at
) ON public.exercises TO authenticated;
