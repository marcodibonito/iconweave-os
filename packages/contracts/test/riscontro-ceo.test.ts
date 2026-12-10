import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASK_KEYS,
  type BriefingReportOutput,
  CEO_AUDIT_COUNT_KEYS,
  CEO_CLAIM_MAX_PATHS,
  CEO_REPORT_TASK_KEYS,
  type CeoClaimInput,
  ceoAuditWindow,
  ceoClaimNumbers,
  ceoClaimReviewListQuerySchema,
  ceoClaimState,
  checkBriefingReport,
  eveningReportActionClaims,
  type EveningReportOutput,
  isCeoClaimTask,
  matchesCeoClaimFilter,
  MAX_LIMIT,
  reviewCeoClaims,
} from '../src/index.js';
import { exactAudit, expectSameAsCheck } from './ceo-claims-helper.js';
import { briefingV1, briefingV2, eveningV1, eveningV2 } from './consensi-in-coda-data.js';

// Riscontro dell'audit sulle affermazioni del CEO (puntata 79): funzione pura. Copre ogni compito `ceo.*`, dà al briefing
// i controlli che non aveva, dice dove sta ogni numero, confronta la sera con l'audit. L'equivalenza coi controlli degli
// altri compiti è nelle loro prove (`expectSameAsCheck`).

const briefing = (summary: string, extra: Partial<BriefingReportOutput> = {}): BriefingReportOutput => ({
  summary,
  status: 'ok',
  priorities: [],
  watchItems: [],
  suggestions: [],
  ...extra,
});
const evening = (summary: string): EveningReportOutput => ({ summary, status: 'ok', happened: [], stillOpen: [], tomorrow: [], suggestions: [] });
const review = (input: Partial<CeoClaimInput>) =>
  reviewCeoClaims({ taskKey: 'ceo.briefing', facts: briefingV2, inputHash: 'h', recomputedHash: 'h', output: briefing('Giornata tranquilla.'), audit: null, ...input });
const TODAY = { requestedToday: 9, approvedToday: 3, rejectedToday: 1, revokedToday: 0, expiredToday: 0, consumedToday: 2 };

describe('copertura', () => {
  it('ogni compito del CEO ha il suo riscontro: uno nuovo senza voce fa fallire questa prova', () => {
    const ceo = AGENT_REPORT_TASK_KEYS.filter((key) => key.startsWith('ceo.'));
    expect(ceo.filter((key) => !isCeoClaimTask(key))).toEqual([]);
    expect([...CEO_REPORT_TASK_KEYS].sort()).toEqual([
      'ceo.briefing',
      'ceo.evening_report',
      'ceo.initiative_recommendation',
      'ceo.offer_assessment',
      'ceo.task_planning',
      'ceo.task_update',
    ]);
  });

  it('compito non coperto, dati o risposta illeggibili, impronta mancante ⇒ non verificabile col motivo, e aperto', () => {
    expect(review({ taskKey: 'ceo.futuro' })).toMatchObject({ outcome: 'not_verifiable', unverifiableReason: 'TASK_NOT_COVERED' });
    expect(review({ taskKey: 'toString' }).unverifiableReason).toBe('TASK_NOT_COVERED');
    expect(review({ facts: { schemaVersion: 9 } }).unverifiableReason).toBe('FACTS_UNREADABLE');
    expect(review({ facts: null }).unverifiableReason).toBe('FACTS_UNREADABLE');
    expect(review({ output: { summary: 'x' } }).unverifiableReason).toBe('OUTPUT_UNREADABLE');
    expect(review({ inputHash: null })).toMatchObject({ outcome: 'not_verifiable', unverifiableReason: 'INPUT_HASH_MISSING', integrity: 'missing' });
    expect(review({ taskKey: 'ceo.evening_report', facts: eveningV2, output: evening('Ok.') }).unverifiableReason).toBe('AUDIT_NOT_READ');
    expect(ceoClaimState('not_verifiable', null)).toBe('open');
    expect(ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: {}, output: briefing('5') })).toEqual([]);
  });
});

describe('briefing', () => {
  it('numero inventato e azione affermata: discordanze, come nel controllo', () => {
    const bad = briefing('Ci sono 5 consensi e 83 fatture.', { suggestions: ['Ho inviato il sollecito.'] });
    expect(review({ output: bad }).discrepancies).toEqual([
      { code: 'INVENTED_NUMBER', count: 1, details: ['83'] },
      { code: 'ACTION_CLAIM', count: 1, details: ['Ho inviato'] },
    ]);
    expectSameAsCheck('ceo.briefing', bad, briefingV2, checkBriefingReport(bad, briefingV2));
  });

  it('fatti in forma passiva ammessi: la regola della sera', () => {
    const passive = briefing('È stata approvata una richiesta e risulta inviata una email.');
    expect(eveningReportActionClaims([passive.summary], '{}')).toEqual([]);
    expect(review({ output: passive }).outcome).toBe('no_discrepancy');
  });

  it('i briefing con i dati della versione 1 si riscontrano coi numeri di allora', () => {
    const output = briefing('12 consensi in attesa.');
    expect(review({ facts: briefingV1, output }).outcome).toBe('no_discrepancy');
    expect(ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: briefingV1, output })[0]?.paths).toContain('approvals.pending');
    // con la versione 2 «12» c'è ancora, ma è il mese delle date: un numero trovato non dimostra che la frase sia vera
    const now = ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: briefingV2, output })[0];
    expect(now).toMatchObject({ source: 'data' });
    expect(now?.paths).not.toContain('approvals.pending');
  });

  it('dati alterati dopo la lettura: discordanza anche se il testo combacia', () => {
    expect(review({ recomputedHash: 'altra' })).toMatchObject({ outcome: 'discrepancy', integrity: 'mismatch', discrepancies: [{ code: 'INPUT_HASH_MISMATCH' }] });
    expect(review({ recomputedHash: null }).integrity).toBe('mismatch');
  });
});

describe('numeri e percorsi', () => {
  const numbersOf = (output: BriefingReportOutput) => ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: briefingV2, output });

  it('ogni numero una volta, con le ripetizioni, i percorsi col tetto e gli altri contati', () => {
    const [queued, zero] = numbersOf(briefing('In coda 7 richieste, sempre 7, e 0 lead.'));
    expect(queued).toEqual({ token: '7', occurrences: 2, source: 'data', paths: ['approvals.queued'], otherPaths: 0 });
    expect(zero?.paths).toHaveLength(CEO_CLAIM_MAX_PATHS);
    expect(zero?.otherPaths).toBeGreaterThan(0);
  });

  it('ammesso solo come lunghezza di un elenco: detto come tale, dei dati o della risposta', () => {
    const facts = { ...briefingV2, approvals: { ...briefingV2.approvals, lastQueuedExpectedDay: null } };
    const four = ceoClaimNumbers({ taskKey: 'ceo.briefing', facts, output: briefing('Ci sono 4 fasce.') })[0];
    expect(four).toMatchObject({ source: 'data_list_length', paths: ['receivables.overdueBuckets', 'payables.overdueBuckets'] });
    const suggestions = ['a', 'b', 'c', 'd', 'e', 'f'].map((text) => `Suggerimento ${text}.`);
    const own = ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: { ...facts, generatedAt: '2026-12-02T07:35:00.000Z' }, output: briefing('Ecco 6 suggerimenti.', { suggestions }) })[0];
    expect(own).toMatchObject({ source: 'output_list_length', paths: ['suggestions'] });
  });

  it('non trovato: nessun percorso', () => {
    expect(numbersOf(briefing('Servono 999 euro.'))).toEqual([{ token: '999', occurrences: 1, source: 'not_found', paths: [], otherPaths: 0 }]);
  });
});

describe('rapporto della sera e audit', () => {
  const eveningReview = (audit: CeoClaimInput['audit'], facts: unknown = eveningV2) =>
    review({ taskKey: 'ceo.evening_report', facts, output: evening('Giornata chiusa.'), audit });

  it('conteggi uguali: coincidono, per entrambe le versioni dei dati; il resto non si ricostruisce, col motivo', () => {
    for (const facts of [eveningV1, eveningV2]) {
      const result = eveningReview(exactAudit(TODAY), facts);
      expect(result.outcome).toBe('no_discrepancy');
      expect(result.audit.filter((item) => item.outcome === 'match')).toHaveLength(CEO_AUDIT_COUNT_KEYS.length);
      const rest = result.audit.filter((item) => item.outcome !== 'match');
      expect(rest.every((item) => item.outcome === 'not_reconstructable' && item.reason !== null && item.declared === null)).toBe(true);
      expect(rest.map((item) => item.key)).toContain('deadlines');
    }
  });

  it('un conteggio diverso è una discordanza, con la voce', () => {
    const result = eveningReview(exactAudit({ ...TODAY, approvedToday: 4 }));
    expect(result.discrepancies).toEqual([{ code: 'AUDIT_MISMATCH', count: 1, details: ['approvals.approvedToday'] }]);
    expect(result.audit.find((item) => item.key === 'approvals.approvedToday')).toMatchObject({ outcome: 'different', declared: 3, audited: 4 });
  });

  it('evento a ridosso di un confine: non ricostruibile se può spiegare il numero, diverso se no', () => {
    const near = (certain: number, possible: number) =>
      eveningReview({ ...exactAudit(TODAY), approvedToday: { inWindow: possible, certain, possible } }).audit.find((item) => item.key === 'approvals.approvedToday');
    expect(near(3, 4)).toMatchObject({ outcome: 'not_reconstructable', reason: 'NEAR_BOUNDARY' });
    expect(near(2, 3)).toMatchObject({ outcome: 'not_reconstructable', reason: 'NEAR_BOUNDARY' });
    expect(near(4, 5)).toMatchObject({ outcome: 'different', reason: null });
    expect(near(1, 2)).toMatchObject({ outcome: 'different' });
  });

  it('l’intervallo viene dai dati, solo per la sera', () => {
    expect(ceoAuditWindow('ceo.evening_report', eveningV1)).toEqual({ start: '2026-12-01T23:00:00.000Z', until: '2026-12-02T18:00:00.000Z' });
    expect(ceoAuditWindow('ceo.evening_report', {})).toBeNull();
    expect(ceoAuditWindow('ceo.briefing', briefingV2)).toBeNull();
  });
});

describe('giudizio, filtri e richiesta', () => {
  it('chiudono solo «da rifare» e «respinto»', () => {
    expect(['accepted', null, 'rework', 'rejected'].map((verdict) => ceoClaimState('discrepancy', verdict))).toEqual(['open', 'open', 'closed', 'closed']);
    expect(ceoClaimState('no_discrepancy', 'rejected')).toBe('none');
  });

  it('il filtro guarda lo stato o l’esito', () => {
    const item = { outcome: 'not_verifiable', state: 'open' } as const;
    expect(matchesCeoClaimFilter('open', item)).toBe(true);
    expect(matchesCeoClaimFilter('not_verifiable', item)).toBe(true);
    expect(matchesCeoClaimFilter('discrepancy', item)).toBe(false);
    expect(matchesCeoClaimFilter('closed', item)).toBe(false);
  });

  it('limite e filtro controllati', () => {
    expect(ceoClaimReviewListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(ceoClaimReviewListQuerySchema.safeParse({ limit: String(MAX_LIMIT + 1) }).success).toBe(false);
    expect(ceoClaimReviewListQuerySchema.safeParse({ outcome: 'altro' }).success).toBe(false);
  });
});
