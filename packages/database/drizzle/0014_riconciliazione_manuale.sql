-- Riconciliazione del proprietario per le azioni con esito incerto (baseline v3.2, sezioni 13–14; regola 4).
-- Prima la verifica automatica presso il fornitore, accodata dal proprietario ed eseguita dal worker; se non conclude
-- o il fornitore non sa verificare, il proprietario può chiudere a mano dichiarando «avvenuto» (COMPLETED) o «non
-- avvenuto» (FAILED), con una prova scritta. Le transizioni del ledger restano quelle della 0005
-- (UNKNOWN → RECONCILING → COMPLETED | FAILED con prova): qui si aggiungono solo regole che restringono, più una.
-- L'unico allentamento: una riga chiusa a mano come COMPLETED non ha un risultato del fornitore (result vuoto), e lo
-- ammette solo se porta la chiusura del proprietario (reconciled_by) con la prova completa.
-- Nessun dato esistente cambia: la colonna nuova nasce vuota e i vincoli valgono già per le righe presenti.

-- ---------------------------------------------------------------------------------------------------------------
-- Ledger: chi ha chiuso a mano. La prova (cosa, dove, riferimento o prevenzione del doppio effetto, chi, quando) sta in
-- reconciliation_evidence con "manual": true; la prova automatica non lo porta.
-- ---------------------------------------------------------------------------------------------------------------
alter table external_action_ledger add column reconciled_by uuid;

alter table external_action_ledger
  -- chiude solo un utente dell'azienda (il proprietario)
  add constraint external_action_ledger_reconciled_by_fkey
    foreign key (organization_id, reconciled_by) references users (organization_id, id),
  -- chiusura del proprietario ⇔ prova manuale
  add constraint external_action_ledger_manual_ck check (
    (reconciled_by is not null) = coalesce(reconciliation_evidence ->> 'manual' = 'true', false)),
  -- solo negli esiti finali della riconciliazione, con la prova completa per l'esito dichiarato
  add constraint external_action_ledger_manual_evidence_ck check (
    reconciled_by is null or (
      btrim(coalesce(reconciliation_evidence ->> 'checked', '')) <> '' and
      reconciliation_evidence ->> 'decidedBy' = reconciled_by::text and
      btrim(coalesce(reconciliation_evidence ->> 'decidedAt', '')) <> '' and
      ((status = 'COMPLETED' and reconciliation_evidence ->> 'outcome' = 'occurred'
          and btrim(coalesce(reconciliation_evidence ->> 'remoteReference', '')) <> ''
          and btrim(coalesce(remote_operation_id, '')) <> '') or
       (status = 'FAILED' and reconciliation_evidence ->> 'outcome' = 'not_occurred'
          and btrim(coalesce(reconciliation_evidence ->> 'duplicatePrevention', '')) <> '')))),
  -- COMPLETED con il risultato del fornitore, oppure chiusa a mano (nessun risultato del fornitore)
  drop constraint external_action_ledger_completed_ck,
  add constraint external_action_ledger_completed_ck check (status <> 'COMPLETED' or result is not null or reconciled_by is not null);

-- La chiusura a mano si registra solo uscendo dalla riconciliazione, e solo se l'ultima verifica (la prova che la riga
-- porta entrando in RECONCILING) non ha concluso o ha stabilito che il fornitore non sa verificare. Una volta scritta
-- non cambia (COMPLETED e FAILED sono già finali per la 0005). Una prenotazione nasce senza.
create function external_action_ledger_manual_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.reconciled_by is not null then
      raise exception 'external_action_ledger_manual_guard: una prenotazione nasce senza chiusura a mano';
    end if;
    return new;
  end if;
  if new.reconciled_by is distinct from old.reconciled_by then
    if old.reconciled_by is not null or not (old.status = 'RECONCILING' and new.status in ('COMPLETED', 'FAILED')) then
      raise exception 'external_action_ledger_manual_guard: la chiusura a mano si registra solo uscendo dalla riconciliazione';
    end if;
    if coalesce(old.reconciliation_evidence ->> 'verification', '') not in ('inconclusive', 'unsupported') then
      raise exception 'external_action_ledger_manual_guard: la chiusura a mano richiede una verifica non conclusa o non possibile';
    end if;
  end if;
  return new;
end $$;

create trigger external_action_ledger_manual_guard before insert or update on external_action_ledger
  for each row execute function external_action_ledger_manual_guard();

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: la richiesta di verifica e la chiusura a mano sono del proprietario; la verifica è del sistema (worker).
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued',
    'reconciliation_requested', 'reconciliation_manual')),
  add constraint audit_events_reconciliation_ledger_ck check (
    kind not in ('reconciliation', 'reconciliation_requested', 'reconciliation_manual') or ledger_id is not null),
  add constraint audit_events_reconciliation_system_ck check (kind <> 'reconciliation' or actor_kind = 'system'),
  add constraint audit_events_reconciliation_owner_ck check (
    kind not in ('reconciliation_requested', 'reconciliation_manual') or actor_kind = 'owner'),
  add constraint audit_events_reconciliation_manual_ck check (
    kind <> 'reconciliation_manual' or btrim(coalesce(reason, '')) <> '');

-- Storia di un'azione (ingresso nello stato incerto, verifiche, chiusura) senza scorrere tutto l'audit.
create index audit_events_ledger_idx on audit_events (organization_id, ledger_id, created_at)
  where ledger_id is not null;
