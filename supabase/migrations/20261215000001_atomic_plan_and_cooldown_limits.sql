-- Migration: limite de planos e cooldown de habilidades decididos de forma atômica
--
-- A API contava os planos (ou lia o último check-in) e só gravava depois da
-- resposta da IA: requisições simultâneas viam o mesmo estado e todas passavam.
-- Aqui a linha do usuário fica travada durante a decisão, como em consume_api_calls,
-- então as requisições de um mesmo aluno são avaliadas uma de cada vez.
--
-- Aplicar ANTES do deploy da API que chama estas funções.

-- Cria o plano só se o aluno ainda tiver vaga. p_limit nulo = plano ilimitado.
-- Não retorna linha quando o limite já foi atingido.
CREATE OR REPLACE FUNCTION public.create_plan_within_limit(
  p_user_id             uuid,
  p_limit               integer,
  p_subject_id          uuid,
  p_title               text,
  p_hours_per_day       numeric,
  p_days_per_week       integer,
  p_exam_date           date,
  p_total_weeks         integer,
  p_schedule            jsonb,
  p_application_context text
)
RETURNS SETOF public.plans
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuário % não encontrado', p_user_id;
  END IF;

  IF p_limit IS NOT NULL
     AND (SELECT count(*) FROM public.plans WHERE user_id = p_user_id) >= p_limit THEN
    RETURN;
  END IF;

  RETURN QUERY
    INSERT INTO public.plans (
      user_id, subject_id, title, hours_per_day, days_per_week,
      exam_date, total_weeks, schedule, application_context
    )
    VALUES (
      p_user_id, p_subject_id, p_title, p_hours_per_day, p_days_per_week,
      p_exam_date, p_total_weeks, p_schedule, p_application_context
    )
    RETURNING *;
END;
$$;

-- Reserva o uso de uma habilidade se o cooldown já passou. Escopo: (aluno, habilidade,
-- plano), ou (aluno, habilidade) quando p_plan_id é nulo.
-- allowed = true  → usage_id identifica a reserva (a API apaga se a habilidade falhar)
-- allowed = false → retry_at diz quando o aluno pode tentar de novo
CREATE OR REPLACE FUNCTION public.claim_skill_usage(
  p_user_id        uuid,
  p_plan_id        uuid,
  p_skill_type     text,
  p_cooldown_hours integer
)
RETURNS TABLE (allowed boolean, usage_id uuid, retry_at timestamptz)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_last_used_at timestamptz;
BEGIN
  IF p_cooldown_hours IS NULL OR p_cooldown_hours < 1 THEN
    RAISE EXCEPTION 'p_cooldown_hours deve ser positivo';
  END IF;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuário % não encontrado', p_user_id;
  END IF;

  SELECT max(created_at)
    INTO v_last_used_at
    FROM public.skill_usage_log
   WHERE user_id = p_user_id
     AND skill_type = p_skill_type
     AND plan_id IS NOT DISTINCT FROM p_plan_id;

  IF v_last_used_at IS NOT NULL
     AND v_last_used_at + make_interval(hours => p_cooldown_hours) > now() THEN
    allowed  := false;
    retry_at := v_last_used_at + make_interval(hours => p_cooldown_hours);
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.skill_usage_log (user_id, plan_id, skill_type)
  VALUES (p_user_id, p_plan_id, p_skill_type)
  RETURNING id INTO usage_id;

  allowed := true;
  RETURN NEXT;
END;
$$;

-- Só a API executa: o Supabase concede EXECUTE a anon/authenticated por padrão
REVOKE EXECUTE ON FUNCTION public.create_plan_within_limit(uuid, integer, uuid, text, numeric, integer, date, integer, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_skill_usage(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.create_plan_within_limit(uuid, integer, uuid, text, numeric, integer, date, integer, jsonb, text) TO service_role;
GRANT  EXECUTE ON FUNCTION public.claim_skill_usage(uuid, uuid, text, integer) TO service_role;
