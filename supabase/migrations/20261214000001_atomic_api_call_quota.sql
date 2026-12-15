-- Migration: cota mensal de IA cobrada e estornada de forma atômica
--
-- A API lia o contador e gravava o valor novo em duas consultas: requisições
-- simultâneas liam o mesmo saldo e todas passavam. Aqui a linha do usuário fica
-- travada durante a decisão, então elas são avaliadas uma de cada vez.
--
-- Aplicar ANTES do deploy da API que chama estas funções.
-- increment_api_calls fica no banco porque a versão anterior da API ainda a usa.

-- Cobra p_amount chamadas, tudo ou nada. p_limit nulo = plano ilimitado (só conta).
-- Não retorna linha quando o usuário não existe.
CREATE OR REPLACE FUNCTION public.consume_api_calls(p_user_id uuid, p_amount integer, p_limit integer)
RETURNS TABLE (allowed boolean, used integer)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_calls    integer;
  v_reset_at timestamptz;
BEGIN
  IF p_amount IS NULL OR p_amount < 1 THEN
    RAISE EXCEPTION 'p_amount deve ser positivo';
  END IF;

  SELECT api_calls_this_month, api_calls_reset_at
    INTO v_calls, v_reset_at
    FROM public.users
   WHERE id = p_user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Contas novas nascem sem data de reset: o período delas começa na primeira chamada
  IF v_reset_at IS NULL OR now() >= v_reset_at THEN
    v_calls    := 0;
    v_reset_at := date_trunc('month', now()) + interval '1 month';
  END IF;

  allowed := p_limit IS NULL OR v_calls + p_amount <= p_limit;
  used    := CASE WHEN allowed THEN v_calls + p_amount ELSE v_calls END;

  UPDATE public.users
     SET api_calls_this_month = used,
         api_calls_reset_at   = v_reset_at
   WHERE id = p_user_id;

  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_api_calls(p_user_id uuid, p_amount integer)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_amount IS NULL OR p_amount < 1 THEN
    RAISE EXCEPTION 'p_amount deve ser positivo';
  END IF;

  UPDATE public.users
     SET api_calls_this_month = greatest(0, api_calls_this_month - p_amount)
   WHERE id = p_user_id;
END;
$$;

-- Só a API executa: o Supabase concede EXECUTE a anon/authenticated por padrão
REVOKE EXECUTE ON FUNCTION public.consume_api_calls(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refund_api_calls(uuid, integer)           FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.consume_api_calls(uuid, integer, integer) TO service_role;
GRANT  EXECUTE ON FUNCTION public.refund_api_calls(uuid, integer)           TO service_role;
