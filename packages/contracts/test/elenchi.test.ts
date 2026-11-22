import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  agentReportListQuerySchema,
  approvalListQuerySchema,
  auditListQuerySchema,
  calendarDeadlineListQuerySchema,
  calendarSyncListQuerySchema,
  clientListQuerySchema,
  commissionAgreementListQuerySchema,
  commissionListQuerySchema,
  commissionPaymentListQuerySchema,
  commissionReviewListQuerySchema,
  contractListQuerySchema,
  DEFAULT_LIMIT,
  deadlineListQuerySchema,
  importListQuerySchema,
  initiativeJournalListQuerySchema,
  invoiceListQuerySchema,
  leadListQuerySchema,
  ledgerListQuerySchema,
  listQueryShape,
  mailCandidateListQuerySchema,
  mailRunListQuerySchema,
  MAX_LIMIT,
  opportunityListQuerySchema,
  policyHistoryQuerySchema,
  subscriptionListQuerySchema,
  supplierListQuerySchema,
  taxPaymentListQuerySchema,
} from '../src/index.js';

// Tutti gli schemi degli elenchi dell'API: il tetto delle righe per pagina è uno solo (MAX_LIMIT), anche per quelli
// che non usano `listQueryShape` intero. Un elenco nuovo va aggiunto qui.
const LIST_SCHEMAS: ReadonlyArray<[string, z.ZodType]> = [
  ['clienti', clientListQuerySchema],
  ['fornitori', supplierListQuerySchema],
  ['lead', leadListQuerySchema],
  ['trattative', opportunityListQuerySchema],
  ['contratti', contractListQuerySchema],
  ['abbonamenti', subscriptionListQuerySchema],
  ['F24', taxPaymentListQuerySchema],
  ['scadenze', deadlineListQuerySchema],
  ['fatture', invoiceListQuerySchema],
  ['importazioni', importListQuerySchema],
  ['letture della posta', mailRunListQuerySchema],
  ['candidati della posta', mailCandidateListQuerySchema],
  ['sincronizzazioni del calendario', calendarSyncListQuerySchema],
  ['scadenze del calendario', calendarDeadlineListQuerySchema],
  ['approvazioni', approvalListQuerySchema],
  ['storia della policy', policyHistoryQuerySchema],
  ['audit', auditListQuerySchema],
  ['registro delle azioni', ledgerListQuerySchema],
  ['righe delle provvigioni', commissionListQuerySchema],
  ['accordi', commissionAgreementListQuerySchema],
  ['esami delle note di credito', commissionReviewListQuerySchema],
  ['pagamenti delle provvigioni', commissionPaymentListQuerySchema],
  ['rapporti degli agenti', agentReportListQuerySchema],
  ['diario delle iniziative', initiativeJournalListQuerySchema],
];

describe('tetto degli elenchi', () => {
  it('un solo tetto dichiarato, 1000, e il predefinito 50', () => {
    expect(MAX_LIMIT).toBe(1000);
    expect(DEFAULT_LIMIT).toBe(50);
    expect(listQueryShape.limit.parse(undefined)).toBe(DEFAULT_LIMIT);
  });

  it.each(LIST_SCHEMAS)('%s: limit fino al tetto, oltre ⇒ errore sul campo limit', (_name, schema) => {
    expect(schema.parse({})).toMatchObject({ limit: DEFAULT_LIMIT, offset: 0 });
    for (const limit of ['25', '50', '100', String(MAX_LIMIT)]) {
      expect(schema.parse({ limit })).toMatchObject({ limit: Number(limit) });
    }
    const over = schema.safeParse({ limit: String(MAX_LIMIT + 1) });
    expect(over.success).toBe(false);
    expect(over.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['limit']);
    expect(over.error?.issues[0]?.message).toBe(`limit: al massimo ${MAX_LIMIT}`);
    expect(schema.safeParse({ limit: '0' }).success).toBe(false);
  });
});
