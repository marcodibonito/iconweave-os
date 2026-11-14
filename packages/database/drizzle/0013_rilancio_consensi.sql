-- Rilancio dell'esecuzione di un consenso dato (motore delle approvazioni, dopo la 0012).
-- Il proprietario può riaccodare il lavoro che fa ripartire un'azione approvata, non scaduta e non usata, quando la
-- prima esecuzione è stata negata alla rivalutazione (arresto di emergenza, permesso tolto, fornitore mancante). Non è
-- una nuova approvazione: il consenso non cambia (stato, versione, scadenza) e il Governor rivaluta l'azione come
-- sempre. Resta nell'audit chi l'ha chiesto e quando, con un tipo di evento suo: nessuna tabella e nessun dato cambia.

alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued')),
  -- decisione, revoca e rilancio sono del proprietario (il consenso collegato lo impone già audit_events_approval_ck)
  drop constraint audit_events_approval_owner_ck,
  add constraint audit_events_approval_owner_ck check (
    kind not in ('approval_approved', 'approval_rejected', 'approval_revoked', 'approval_requeued') or actor_kind = 'owner');
