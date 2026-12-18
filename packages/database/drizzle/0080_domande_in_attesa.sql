-- Migrazione 0080: il battito aspetta le risposte del proprietario (18/12/2026, Prompt 1 della puntata 98; baseline sezioni 6 e
-- 16, puntate 87, 92 e 96; regole 1, 4, 9 e 11). Prima, oltre le 24 ore, il battito richiedeva comunque un aggiornamento su un
-- compito con domande senza risposta, e l'agente rifaceva le stesse domande. Nessuna tabella nuova: 98.
--
-- `agent_task_heartbeat_skips_code_ck` ammette un motivo in più, `QUESTIONS_PENDING`: l'ultimo aggiornamento fa domande, il
-- proprietario non ha ancora risposto e il compito è ancora quello letto da quell'aggiornamento. Se vale lo dice ogni volta la
-- regola pura di core, sui fatti letti in quel momento.
--
-- `notifications_agent_task_guard` non cambia: elenca solo i motivi del battito fermo senza un altro avviso, e le domande hanno
-- già il loro (`task_questions_open`). Nessuna riga già salvata cambia.

alter table agent_task_heartbeat_skips
  drop constraint agent_task_heartbeat_skips_code_ck,
  add constraint agent_task_heartbeat_skips_code_ck check (skip_code is null or skip_code in (
    'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED',
    'BUDGET_EXHAUSTED', 'AGENT_BUDGET_TOO_LOW', 'AGENT_BUDGET_REACHED', 'TASK_BUDGET_REACHED', 'MODEL_NOT_ASSIGNED',
    'AGENT_MISSING', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'QUESTIONS_PENDING', 'UPDATES_FAILING',
    'NOTHING_NEW'));
