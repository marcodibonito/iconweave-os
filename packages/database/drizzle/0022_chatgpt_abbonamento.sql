-- Migrazione 0022: strada `openai_chatgpt`, ChatGPT con l'abbonamento del proprietario (17/11/2026).
-- Flusso ufficiale di OpenAI «Sign in with ChatGPT» per app open source o ospitate in locale: le credenziali (che
-- ruotano ogni ora) stanno in un file del worker fuori dal repository, MAI nel database.
-- 1. La strada nuova nei CHECK di catalogo, registro delle chiamate e stato delle strade; configurazione vuota `{}`
--    (indirizzo fisso nel codice, `CHATGPT_PLAN_BASE_URL`).
-- 2. `model_provider_status.reauthorization_required`: il worker dichiara «da riautorizzare» quando OpenAI ha
--    rifiutato in modo definitivo il rinnovo del token (o il file lo segna). Vale solo per `openai_chatgpt` e solo su
--    una strada configurata: è un terzo stato, «configurata ma da riautorizzare», mai un valore né un token.
-- Nessuna tabella nuova (46 in tutto), nessun dato toccato.

create or replace function model_route_config_valid(route text, config jsonb) returns boolean language sql immutable as $$
  select case
    when coalesce(jsonb_typeof(config), '') <> 'object' then false
    when route in ('anthropic_api', 'lmstudio', 'openai_chatgpt') then config = '{}'::jsonb
    when route = 'anthropic_bedrock' then
      (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(config) as k) = array['awsRegion']
      and jsonb_typeof(config -> 'awsRegion') = 'string'
      and (config ->> 'awsRegion') ~ '^[a-z]{2,}(-[a-z]+)+-[0-9]{1,2}$'
    when route in ('openai', 'openrouter') then
      (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(config) as k) = array['endpoint']
      and jsonb_typeof(config -> 'endpoint') = 'string'
      and (config ->> 'endpoint') in ('global', 'eu')
    else false
  end
$$;
--> statement-breakpoint

alter table model_catalog_entries
  drop constraint model_catalog_entries_route_ck,
  add constraint model_catalog_entries_route_ck
    check (route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt'));
--> statement-breakpoint

alter table model_calls
  drop constraint model_calls_route_ck,
  add constraint model_calls_route_ck
    check (route is null or route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt'));
--> statement-breakpoint

alter table model_provider_status
  add column reauthorization_required boolean not null default false,
  drop constraint model_provider_status_route_ck,
  add constraint model_provider_status_route_ck
    check (route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt')),
  add constraint model_provider_status_reauthorization_ck
    check (not reauthorization_required or (route = 'openai_chatgpt' and configured));
