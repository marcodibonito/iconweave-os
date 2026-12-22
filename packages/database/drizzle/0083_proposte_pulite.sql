-- Migrazione 0083: proposte del CEO pulite (22/12/2026, Prompt 1 della puntata 105; baseline sezioni 6 e 16; regole 1, 2,
-- 9 e 11). Nessuna tabella nuova: 98. Nessuna riga già salvata cambia.
--
-- Prima che una proposta del CEO diventi un compito (pianificazione e sotto-compiti) il codice la scarta anche per tre
-- motivi del contenuto, decisi da regole pure (`packages/core/src/task-proposal-rules.ts`), mai da un modello:
-- `OWNER_ONLY_ACTION` (chiede un'azione L3 che spetta solo al proprietario), `REDACTED_TEXT` (ricopia un segnaposto di un
-- dato ripulito), `SIMILAR_TASK` (titolo molto vicino a un compito non concluso dello stesso agente). Qui si allarga solo
-- l'elenco dei motivi ammessi: il guardiano `agent_task_proposals_guard` (0073) non li elenca, e il tetto giornaliero
-- (`agent_tasks_insert_guard`) conta i compiti nati, non le proposte, quindi una proposta scartata non lo consuma.

alter table agent_task_proposals
  drop constraint agent_task_proposals_outcome_ck,
  add constraint agent_task_proposals_outcome_ck check (
    (outcome = 'created' and agent_task_id is not null and discard_reason is null)
    or (outcome = 'discarded' and agent_task_id is null and discard_reason is not null
        and discard_reason in ('CAP_REACHED', 'DUPLICATE', 'CHECKS_FAILED', 'UNKNOWN_REF', 'AGENT_INACTIVE',
                               'AGENT_NOT_ALLOWED', 'PARENT_NOT_OPEN', 'FORM_INVALID',
                               'OWNER_ONLY_ACTION', 'REDACTED_TEXT', 'SIMILAR_TASK')));
