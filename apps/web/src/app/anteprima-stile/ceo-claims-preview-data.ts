// Riscontro dell'audit, dati dimostrativi (puntata 79): i dati e i testi sono quelli demo dei rapporti, l'esito lo calcola
// la regola vera dei contratti (`reviewCeoClaims`), quindi la demo non può dire altro da ciò che direbbe la pagina.
import {
  type AgentReportVerdictValue,
  CEO_AUDIT_BOUNDARY_SECONDS,
  CEO_AUDIT_COUNT_KEYS,
  type CeoAuditCounts,
  type CeoClaimCounts,
  type CeoClaimInput,
  ceoClaimNumbers,
  type CeoClaimReviewListItem,
  type CeoClaimReviewResponse,
  ceoClaimState,
  reviewCeoClaims,
} from '@iconweave/contracts';
import { DEMO_BRIEFING_FACTS, DEMO_BRIEFING_OUTPUT, DEMO_EVENING_FACTS, DEMO_EVENING_OUTPUT, DEMO_EVENING_OUTPUT_BAD } from './reports-preview-data';

const HASH = 'a'.repeat(64);

function demo(index: number, fields: Pick<CeoClaimInput, 'taskKey' | 'facts' | 'output'> & Partial<CeoClaimInput>, latestVerdict: AgentReportVerdictValue | null = null): CeoClaimReviewResponse {
  const input: CeoClaimInput = { inputHash: HASH, recomputedHash: HASH, audit: null, ...fields };
  const review = reviewCeoClaims(input);
  return {
    ...review,
    reportId: `00000000-0000-4000-8000-0000000c000${index}`,
    taskKey: input.taskKey,
    finishedAt: `2026-11-${String(21 - index).padStart(2, '0')}T18:01:00.000Z`,
    state: ceoClaimState(review.outcome, latestVerdict),
    latestVerdict,
    numbers: ceoClaimNumbers(input),
    auditBoundarySeconds: CEO_AUDIT_BOUNDARY_SECONDS,
  };
}

const exact = Object.fromEntries(
  CEO_AUDIT_COUNT_KEYS.map((key) => {
    const count = DEMO_EVENING_FACTS.approvals[key];
    return [key, { inWindow: count, certain: count, possible: count }];
  }),
) as unknown as CeoAuditCounts;

const briefing = { taskKey: 'ceo.briefing', facts: DEMO_BRIEFING_FACTS, output: DEMO_BRIEFING_OUTPUT };
const evening = { taskKey: 'ceo.evening_report', facts: DEMO_EVENING_FACTS, output: DEMO_EVENING_OUTPUT };

/** Sera: tutto combacia, un evento a ridosso della mezzanotte. */
export const DEMO_CLAIM_EVENING_OK = demo(1, { ...evening, audit: { ...exact, requestedToday: { inWindow: 2, certain: 1, possible: 2 } } });
/** Sera: numero non trovato, azione affermata, conteggio diverso dall'audit. */
export const DEMO_CLAIM_EVENING_BAD = demo(2, { ...evening, output: DEMO_EVENING_OUTPUT_BAD, audit: { ...exact, approvedToday: { inWindow: 3, certain: 3, possible: 3 } } });
/** Briefing: dati cambiati dopo l'invio; «3 priorità» è solo una lunghezza. */
export const DEMO_CLAIM_BRIEFING_TAMPERED = demo(3, {
  ...briefing,
  recomputedHash: 'b'.repeat(64),
  output: { ...DEMO_BRIEFING_OUTPUT, summary: `${DEMO_BRIEFING_OUTPUT.summary} Ecco 3 priorità.` },
});
export const DEMO_CLAIM_UNREADABLE = demo(4, { ...briefing, facts: { schemaVersion: 99 } });
/** Discordanza che il proprietario ha già giudicato. */
export const DEMO_CLAIM_CLOSED = demo(5, { ...briefing, output: { ...DEMO_BRIEFING_OUTPUT, summary: 'Testo dimostrativo: ci sono 8473 rate scadute.' } }, 'rework');
export const DEMO_CLAIM_BRIEFING_OK = demo(6, briefing, 'accepted');

const ALL = [DEMO_CLAIM_EVENING_BAD, DEMO_CLAIM_BRIEFING_TAMPERED, DEMO_CLAIM_UNREADABLE, DEMO_CLAIM_EVENING_OK, DEMO_CLAIM_CLOSED, DEMO_CLAIM_BRIEFING_OK];

export const DEMO_CLAIM_ITEMS: CeoClaimReviewListItem[] = ALL.map((review) => ({
  reportId: review.reportId,
  taskKey: review.taskKey,
  finishedAt: review.finishedAt,
  outcome: review.outcome,
  state: review.state,
  unverifiableReason: review.unverifiableReason,
  discrepancies: review.discrepancies.map(({ code, count }) => ({ code, count })),
  latestVerdict: review.latestVerdict,
}));

export const DEMO_CLAIM_COUNTS: CeoClaimCounts = {
  reports: ALL.length,
  noDiscrepancy: ALL.filter((review) => review.state === 'none').length,
  open: ALL.filter((review) => review.state === 'open').length,
  closed: ALL.filter((review) => review.state === 'closed').length,
  openNotVerifiable: ALL.filter((review) => review.state === 'open' && review.outcome === 'not_verifiable').length,
};
