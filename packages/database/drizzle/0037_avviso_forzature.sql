-- Avviso Telegram della forzatura dei modelli in scadenza (21/11/2026). Nessuna tabella nuova: restano 58.
-- 1. `notification_settings.model_overrides_enabled`: gruppo spegnibile, acceso per difetto.
-- 2. `notifications`: tipo `model_override_expiring`, chiave `model-override-expiring:<forzatura>`, un avviso per
--    forzatura (una rinnovata è una riga nuova con un id nuovo, quindi ha il suo avviso).
-- 3. Guardia: all'inserimento l'avviso riguarda una forzatura di questa azienda, non revocata, che alla maturazione
--    non è ancora scaduta e scade entro 168 ore (7 giorni esatti in ore, come `OVERRIDE_RENEW_WINDOW_DAYS` di
--    @iconweave/core: la finestra in cui il rinnovo diventa possibile). Che la voce sia ancora nell'assegnazione e che
--    non ci sia una forzatura più recente per la stessa terna lo decide il worker.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Preferenze
-- ---------------------------------------------------------------------------------------------------------------
alter table notification_settings add column model_overrides_enabled boolean not null default true;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Tipo e chiave
-- ---------------------------------------------------------------------------------------------------------------
alter table notifications
  drop constraint notifications_kind_ck,
  add constraint notifications_kind_ck check (kind in (
    'approval_pending', 'action_uncertain', 'action_uncertain_24h', 'import_failed', 'mail_failed', 'calendar_failed',
    'emergency_stop_activated', 'emergency_stop_released', 'digest', 'test', 'model_budget_threshold',
    'agent_report_ready', 'agent_report_failed', 'model_override_expiring')),
  drop constraint notifications_key_ck,
  add constraint notifications_key_ck check (
    (kind = 'digest' and subject_id is null and key ~ '^digest:[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (kind = 'model_budget_threshold' and subject_id is not null and budget_month is not null and budget_threshold is not null
        and key = 'model-budget:' || budget_month || ':' || budget_threshold::text || ':' || subject_id::text)
    or (kind not in ('digest', 'model_budget_threshold') and subject_id is not null and key = (case kind
      when 'approval_pending' then 'approval'
      when 'action_uncertain' then 'uncertain'
      when 'action_uncertain_24h' then 'uncertain-24h'
      when 'import_failed' then 'import-failed'
      when 'mail_failed' then 'mail-failed'
      when 'calendar_failed' then 'calendar-failed'
      when 'emergency_stop_activated' then 'emergency-stop'
      when 'emergency_stop_released' then 'emergency-stop'
      when 'test' then 'test'
      -- una sola chiave per rapporto, pronto o non riuscito
      when 'agent_report_ready' then 'agent-report'
      when 'agent_report_failed' then 'agent-report'
      -- una sola chiave per forzatura
      when 'model_override_expiring' then 'model-override-expiring'
    end) || ':' || subject_id::text));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Guardia del soggetto
-- ---------------------------------------------------------------------------------------------------------------
create function notifications_override_guard() returns trigger language plpgsql as $$
begin
  if new.kind = 'model_override_expiring' and not exists (
       select 1 from model_data_class_overrides o
       where o.organization_id = new.organization_id and o.id = new.subject_id and o.revoked_at is null
         and o.expires_at > new.matured_at and o.expires_at <= new.matured_at + interval '168 hours') then
    raise exception 'notifications_override_guard: l''avviso riguarda una forzatura di questa azienda, non revocata, che scade entro 7 giorni'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_override_guard before insert on notifications
  for each row execute function notifications_override_guard();
