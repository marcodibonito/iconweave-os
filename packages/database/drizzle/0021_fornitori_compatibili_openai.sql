-- Migrazione 0021: strade compatibili OpenAI per i modelli per agente (secondo blocco, 17/11/2026).
-- 1. Tre strade nuove, con un solo adattatore «compatibile OpenAI»: `openai` (API di OpenAI, non l'abbonamento
--    ChatGPT), `openrouter` (aggregatore) e `lmstudio` (server locale di LM Studio). Si allargano i CHECK della strada
--    su catalogo, registro delle chiamate e stato delle strade.
-- 2. Configurazione della strada (come `checkRouteConfig` di @iconweave/core): per `openai` e `openrouter` la sola chiave
--    `endpoint`, `global` o `eu`; per `lmstudio` nessuna configurazione. Mai un indirizzo libero: gli indirizzi base
--    sono costanti nel codice (`MODEL_BASE_URLS`), quello di LM Studio lo dà il worker ed è solo loopback.
-- 3. `model_provider_status.endpoints`: gli endpoint configurati di una strada (per `openai` la chiave globale e quella
--    del progetto europeo sono distinte), mai valori né chiavi.
-- Nessuna tabella nuova (46 in tutto), nessun dato toccato.

create or replace function model_route_config_valid(route text, config jsonb) returns boolean language sql immutable as $$
  select case
    when coalesce(jsonb_typeof(config), '') <> 'object' then false
    when route in ('anthropic_api', 'lmstudio') then config = '{}'::jsonb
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
    check (route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio'));
--> statement-breakpoint

alter table model_calls
  drop constraint model_calls_route_ck,
  add constraint model_calls_route_ck
    check (route is null or route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio'));
--> statement-breakpoint

-- Endpoint dichiarati: solo per `openai` e `openrouter`, sottoinsieme ordinato e senza ripetizioni di {eu, global};
-- una strada non configurata non ha endpoint, una configurata con endpoint ne ha almeno uno.
create function model_provider_endpoints_valid(route text, configured boolean, endpoints text[]) returns boolean
  language sql immutable as $$
  select case
    when endpoints is null then false
    when route in ('openai', 'openrouter') then
      endpoints <@ array['eu', 'global']
      and cardinality(endpoints) = (select count(distinct e) from unnest(endpoints) as e)
      and endpoints = (select coalesce(array_agg(e order by e), '{}') from unnest(endpoints) as e)
      and (configured = (cardinality(endpoints) > 0))
    else cardinality(endpoints) = 0
  end
$$;
--> statement-breakpoint

alter table model_provider_status
  add column endpoints text[] not null default '{}',
  drop constraint model_provider_status_route_ck,
  add constraint model_provider_status_route_ck
    check (route in ('anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio')),
  add constraint model_provider_status_endpoints_ck check (model_provider_endpoints_valid(route, configured, endpoints));
