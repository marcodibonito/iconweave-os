// Contenuto delle proposte del CEO (puntata 105, «Proposte del CEO pulite»). Modulo foglia, senza import, condiviso da
// `task-planning.ts` (proposte della pianificazione) e da `agent-tasks.ts` (sotto-compiti e risposte dei compiti), così
// che i due non si importino a vicenda. Le regole stanno in `@iconweave/core` (`task-proposal-rules.ts`: i contratti non
// dipendono da core); questi codici sono la loro copia, confrontata da una prova in `packages/database/test`.

/**
 * Motivi di scarto che vengono dal contenuto della proposta, nell'ordine in cui si guardano:
 * - `OWNER_ONLY_ACTION`: chiede di eseguire un'azione che spetta solo al proprietario (L3: pagare, avviare un
 *   pagamento, firmare o disdire un contratto, emettere una fattura, presentare un F24, rispondere a una PEC, rifiutare un
 *   cliente, cambiare policy o permessi);
 * - `REDACTED_TEXT`: contiene un segnaposto di un dato ripulito («[importo omesso]»…);
 * - `SIMILAR_TASK`: titolo molto vicino a un compito non concluso dello stesso agente o a una proposta precedente della
 *   stessa risposta (il titolo uguale resta `DUPLICATE`).
 */
export const TASK_PROPOSAL_CONTENT_REASONS = ['OWNER_ONLY_ACTION', 'REDACTED_TEXT', 'SIMILAR_TASK'] as const;
export type TaskProposalContentReason = (typeof TASK_PROPOSAL_CONTENT_REASONS)[number];

/**
 * Un problema di una proposta del CEO ancora in attesa, calcolato alla lettura con la stessa regola dello scarto e mai
 * salvato (`proposalIssues` dei compiti `proposed` d'origine `ceo`). Le frasi e i titoli sono testo da mostrare come
 * testo semplice.
 */
export type TaskProposalIssueResponse =
  | { code: 'OWNER_ONLY_ACTION'; phrases: string[] }
  | { code: 'REDACTED_TEXT'; placeholders: string[] }
  | {
      code: 'SIMILAR_TASK';
      /** Il compito non concluso dello stesso agente con il titolo simile. */
      taskId: string;
      title: string;
    };
