-- Migration: search_path fixo no trigger de cadastro
--
-- handle_new_user roda como SECURITY DEFINER. Sem search_path fixo, um nome não
-- qualificado poderia apontar para um objeto em outro schema. O corpo já usa
-- public.users, então basta fixar o search_path vazio (como nas funções de 20261214000001).

ALTER FUNCTION public.handle_new_user() SET search_path = '';
