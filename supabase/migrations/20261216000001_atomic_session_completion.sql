-- Migration: conclusão de sessão atômica, idempotente e com o tópico do dia
--
-- A API inseria em study_sessions com topic = '' antes de conferir o cronograma,
-- e depois lia plans.schedule, alterava em memória e gravava de volta. Resultado:
-- a revisão espaçada (get_spaced_review_status) lia tópicos vazios, cliques
-- repetidos geravam linhas duplicadas, semana/dia inexistentes eram aceitos e
-- conclusões simultâneas sobrescreviam umas às outras.
--
-- Aplicar ANTES do deploy da API que chama complete_study_session.

-- Elementos de um JSONB que deveria ser array; qualquer outra coisa vira vazio.
-- Os blocos abaixo usam o mesmo CASE para não falhar em cronogramas malformados.

-- 1. Linhas antigas: tópico tirado do cronograma do plano
UPDATE public.study_sessions AS session
   SET topic = day.value->>'topic'
  FROM public.plans AS plan
 CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(plan.schedule) = 'array' THEN plan.schedule ELSE '[]'::jsonb END
       ) AS week(value)
 CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(week.value->'days') = 'array' THEN week.value->'days' ELSE '[]'::jsonb END
       ) AS day(value)
 WHERE session.plan_id = plan.id
   AND session.topic = ''
   AND week.value->'week' = to_jsonb(session.week)
   AND day.value->'day' = to_jsonb(session.day)
   AND day.value->>'topic' IS NOT NULL;

-- 2. Duplicatas: fica a primeira conclusão de cada dia
DELETE FROM public.study_sessions AS newer
 USING public.study_sessions AS older
 WHERE newer.plan_id = older.plan_id
   AND newer.week = older.week
   AND newer.day = older.day
   AND (older.created_at, older.id) < (newer.created_at, newer.id);

-- 3. Uma linha por dia do plano
ALTER TABLE public.study_sessions
  ADD CONSTRAINT study_sessions_plan_week_day_key UNIQUE (plan_id, week, day);

-- Conclui um dia do cronograma. A linha do plano fica travada durante a decisão,
-- então conclusões simultâneas do mesmo plano são aplicadas uma de cada vez.
-- Concluir de novo um dia já concluído não muda nada.
-- Retorno: 'completed' | 'plan_not_found' | 'session_not_found'
CREATE OR REPLACE FUNCTION public.complete_study_session(
  p_user_id         uuid,
  p_plan_id         uuid,
  p_week            integer,
  p_day             integer,
  p_duration_actual integer
)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_schedule        jsonb;
  v_week_index      integer;
  v_day_index       integer;
  v_topic           text;
  v_total_days      integer;
  v_completed_days  integer;
  v_progress        integer;
BEGIN
  SELECT schedule INTO v_schedule
    FROM public.plans
   WHERE id = p_plan_id AND user_id = p_user_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'plan_not_found';
  END IF;

  SELECT week.position - 1, day.position - 1, day.value->>'topic'
    INTO v_week_index, v_day_index, v_topic
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(v_schedule) = 'array' THEN v_schedule ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS week(value, position)
   CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(week.value->'days') = 'array' THEN week.value->'days' ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS day(value, position)
   WHERE week.value->'week' = to_jsonb(p_week)
     AND day.value->'day' = to_jsonb(p_day)
   ORDER BY week.position, day.position
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN 'session_not_found';
  END IF;

  INSERT INTO public.study_sessions (
    user_id, plan_id, week, day, topic, duration_actual, completed, completed_at
  )
  VALUES (
    p_user_id, p_plan_id, p_week, p_day, v_topic, p_duration_actual, true, now()
  )
  ON CONFLICT (plan_id, week, day) DO NOTHING;

  v_schedule := jsonb_set(
    v_schedule,
    ARRAY[v_week_index::text, 'days', v_day_index::text, 'completed'],
    'true'::jsonb
  );

  SELECT count(*), count(*) FILTER (WHERE day.value->'completed' = 'true'::jsonb)
    INTO v_total_days, v_completed_days
    FROM jsonb_array_elements(v_schedule) AS week(value)
   CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(week.value->'days') = 'array' THEN week.value->'days' ELSE '[]'::jsonb END
         ) AS day(value);

  v_progress := CASE WHEN v_total_days > 0 THEN round(v_completed_days * 100.0 / v_total_days) ELSE 0 END;

  UPDATE public.plans
     SET schedule = v_schedule,
         progress = v_progress,
         status   = CASE WHEN v_progress = 100 THEN 'completed' ELSE 'active' END
   WHERE id = p_plan_id;

  RETURN 'completed';
END;
$$;

-- Só a API executa: o Supabase concede EXECUTE a anon/authenticated por padrão
REVOKE EXECUTE ON FUNCTION public.complete_study_session(uuid, uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.complete_study_session(uuid, uuid, integer, integer, integer) TO service_role;
