import { AGENT_COST_MIN_SAMPLE } from './agent-cost-rules.js';
import { payloadHash } from './canonical.js';
import { romeDate } from './deadline-rules.js';

// Gate di rilascio G1–G5 (baseline v3.2, sezione 28, con le prove della sezione 27): regole pure, senza framework,
// database, rete né modelli. Il codice MOSTRA le evidenze; il proprietario FIRMA il verbale. Nessuna funzione qui dice
// «gate superato» né decide un rilascio: `evaluateGateEvidence` dice solo, per ogni evidenza misurabile dai dati, se il
// dato c'è (`met`), non c'è (`not_met`) o non si può valutare (`not_assessable`), con il motivo. Le evidenze del
// proprietario (`owner`) non hanno un esito calcolato: le attesta lui nel verbale. Il verbale è un documento: non cambia
// policy, capability, budget, tetti né autonomia del CEO (regole 1, 6, 9 e 12).

export const GATE_KEYS = ['G1', 'G2', 'G3', 'G4', 'G5'] as const;
export type GateKey = (typeof GATE_KEYS)[number];

export const isGateKey = (value: unknown): value is GateKey => typeof value === 'string' && (GATE_KEYS as readonly string[]).includes(value);

/** Nome, evidenza minima e decisione della tabella della sezione 28, come testo. */
export const GATE_DEFINITIONS: Readonly<Record<GateKey, { name: string; minimumEvidence: string; decision: string }>> = Object.freeze({
  G1: {
    name: 'Fondazioni',
    minimumEvidence: 'T01–T07 superati; policy e consenso; ledger e ripresa dopo crash.',
    decision: 'Abilitare solo integrazioni autorizzate.',
  },
  G2: {
    name: 'Operatività',
    minimumEvidence: 'Offerta reale approvabile e modifica reale accettata; review e costi.',
    decision: 'Valutare CEO B e ampliamento dei casi.',
  },
  G3: {
    name: 'Sostituibilità',
    minimumEvidence: 'Secondo adapter e benchmark; dati e permessi equivalenti.',
    decision: 'Confermare provider per ruolo e fallback.',
  },
  G4: {
    name: 'Autonomia',
    minimumEvidence:
      'Risultati Sales/Dev, costi misurati, replay senza duplicati, blocco del 100% dei casi L2 non autorizzati nel test.',
    decision: 'Valutare singole deleghe D.',
  },
  G5: {
    name: 'Continuità',
    minimumEvidence: 'Restore, kill switch, allarmi, gestione UNKNOWN e owner operativi.',
    decision: 'Autorizzare esercizio entro il perimetro provato.',
  },
});

/** Decisioni del verbale: Go, Go con perimetro limitato, No-Go. */
export const GATE_DECISIONS = ['go', 'go_limited', 'no_go'] as const;
export type GateDecision = (typeof GATE_DECISIONS)[number];

/** `system`: valutata dai dati; `owner`: attestata dal proprietario nel verbale. */
export const GATE_EVIDENCE_KINDS = ['system', 'owner'] as const;
export type GateEvidenceKind = (typeof GATE_EVIDENCE_KINDS)[number];

export const GATE_EVIDENCE_OUTCOMES = ['met', 'not_met', 'not_assessable'] as const;
export type GateEvidenceOutcome = (typeof GATE_EVIDENCE_OUTCOMES)[number];

/**
 * Motivi di un esito diverso da `met` (insieme chiuso):
 * - `NO_DATA`: non c'è nulla su cui valutare (per esempio registro vuoto, nessun modello assegnato) ⇒ `not_assessable`;
 * - `NONE_FOUND`: nessun caso trovato;
 * - `STALE_UNCERTAIN`: azioni incerte da oltre 24 ore;
 * - `BUDGET_NOT_SET`: nessun tetto di spesa dei modelli; `NO_COSTED_CALL`: nessuna chiamata con il costo addebitato;
 * - `SINGLE_ROUTE`: una sola strada di modelli attiva; `MISSING_FALLBACK`: agenti con un modello e senza riserva;
 * - `INSUFFICIENT_DATA`: nessun compito con abbastanza rapporti giudicati per un tasso;
 * - `DUPLICATES_FOUND`: lo stesso messaggio risulta inviato da più azioni;
 * - `NOT_RELEASED`: arresto di emergenza attivato e mai rilasciato;
 * - `NOT_CONFIGURED`, `RECONFIGURE_REQUIRED`, `NEVER_SENT`: notifiche Telegram;
 * - `RESTORE_TOO_OLD`: prove di ripristino riuscite solo oltre `GATE_RESTORE_RECENT_DAYS` giorni fa;
 * - `NO_INTERRUPTIONS`: nessun lavoro interrotto negli ultimi 30 giorni ⇒ `not_assessable`;
 * - `INTERRUPTED_WORK_OPEN`: lavoro interrotto non ripreso da oltre 24 ore.
 */
export const GATE_EVIDENCE_REASON_CODES = [
  'NO_DATA',
  'NONE_FOUND',
  'STALE_UNCERTAIN',
  'BUDGET_NOT_SET',
  'NO_COSTED_CALL',
  'SINGLE_ROUTE',
  'MISSING_FALLBACK',
  'INSUFFICIENT_DATA',
  'DUPLICATES_FOUND',
  'NOT_RELEASED',
  'NOT_CONFIGURED',
  'RECONFIGURE_REQUIRED',
  'NEVER_SENT',
  'RESTORE_TOO_OLD',
  'NO_INTERRUPTIONS',
  'INTERRUPTED_WORK_OPEN',
] as const;
export type GateEvidenceReason = (typeof GATE_EVIDENCE_REASON_CODES)[number];

/** Formato dei codici delle evidenze (anche nei CHECK del database). */
export const GATE_EVIDENCE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

/** Rapporti giudicati di un compito sotto i quali il tasso di accettazione non si calcola (come il costo degli agenti). */
export const GATE_ACCEPTANCE_MIN_SAMPLE = AGENT_COST_MIN_SAMPLE;

/**
 * Fatti letti dal database per valutare le evidenze: solo conteggi e booleani di UNA azienda (mai nomi, email, testi).
 * Si leggono tutti insieme, in una sola fotografia (`readGateFacts` di @iconweave/database).
 */
export interface GateFacts {
  /** Versioni della policy (sola aggiunta). */
  policyVersions: number;
  /** Consensi L2 arrivati a `CONSUMED` (usati da un'azione). */
  approvalsConsumed: number;
  /** Righe del registro delle azioni esterne. */
  ledgerRows: number;
  /** Righe `UNKNOWN` o `RECONCILING`, e di queste quelle incerte da oltre 24 ore. */
  ledgerUncertainOpen: number;
  ledgerUncertainOver24h: number;
  /** Email d'offerta (origine `proposal`) con l'azione d'invio `COMPLETED`, cioè partite con il consenso. */
  proposalEmailsSent: number;
  /** Rapporti degli agenti completati; di questi giudicati (ultimo giudizio) e accettati. */
  reportsCompleted: number;
  reportsJudged: number;
  reportsAccepted: number;
  /** Compiti con almeno `GATE_ACCEPTANCE_MIN_SAMPLE` rapporti giudicati, e il massimo dei giudicati per compito. */
  tasksWithAcceptanceRate: number;
  maxJudgedPerTask: number;
  /** Tetto di spesa dei modelli fissato (almeno una versione). */
  budgetSet: boolean;
  /** Chiamate ai modelli con il costo addebitato in euro. */
  costedModelCalls: number;
  /** Voci attive del catalogo dei modelli e strade distinte tra queste. */
  activeCatalogEntries: number;
  activeCatalogRoutes: number;
  /** Confronti tra modelli con i nomi scoperti e almeno un voto. */
  comparisonsRevealedWithVotes: number;
  /** Agenti con un modello assegnato (ultima versione) e, di questi, senza riserva. */
  assignedAgents: number;
  assignedAgentsWithoutFallback: number;
  /** Invii di email `COMPLETED` nel registro e identificativi remoti ripetuti tra questi. */
  mailSendsCompleted: number;
  duplicateRemoteSends: number;
  /** Eventi d'audit di attivazione e di rilascio dell'arresto di emergenza. */
  emergencyStopActivations: number;
  emergencyStopReleases: number;
  /** Notifiche Telegram: configurate dal worker, da riconfigurare, messaggi inviati. */
  telegramConfigured: boolean;
  telegramReconfigureRequired: boolean;
  telegramMessagesSent: number;
  /**
   * Prove di ripristino (migrazione 0062) completate con tutti i controlli superati: in tutto e negli ultimi
   * `GATE_RESTORE_RECENT_DAYS` giorni. La copia riguarda l'intero database; qui si contano le prove chieste o pianificate
   * dall'azienda.
   */
  restoreTestsPassed: number;
  restoreTestsPassedRecent: number;
  /**
   * Lavoro interrotto (migrazione 0063): esecuzioni chiuse da un'interruzione (`WORKER_STOPPED`, `WORKER_LOST`,
   * `LEASE_EXPIRED`) negli ultimi 30 giorni, e di queste quelle non riprese da oltre 24 ore. Le azioni esterne incerte
   * le misura già `LEDGER_NO_STALE_UNKNOWN`.
   */
  interruptedWorkRecent: number;
  interruptedWorkOpenOver24h: number;
}

/** Nomi dei fatti, nell'ordine dell'interfaccia (per i controlli di forma). */
export const GATE_FACT_KEYS = [
  'policyVersions',
  'approvalsConsumed',
  'ledgerRows',
  'ledgerUncertainOpen',
  'ledgerUncertainOver24h',
  'proposalEmailsSent',
  'reportsCompleted',
  'reportsJudged',
  'reportsAccepted',
  'tasksWithAcceptanceRate',
  'maxJudgedPerTask',
  'budgetSet',
  'costedModelCalls',
  'activeCatalogEntries',
  'activeCatalogRoutes',
  'comparisonsRevealedWithVotes',
  'assignedAgents',
  'assignedAgentsWithoutFallback',
  'mailSendsCompleted',
  'duplicateRemoteSends',
  'emergencyStopActivations',
  'emergencyStopReleases',
  'telegramConfigured',
  'telegramReconfigureRequired',
  'telegramMessagesSent',
  'restoreTestsPassed',
  'restoreTestsPassedRecent',
  'interruptedWorkRecent',
  'interruptedWorkOpenOver24h',
] as const satisfies ReadonlyArray<keyof GateFacts>;

/** Fatti booleani (gli altri sono conteggi interi non negativi). */
export const GATE_BOOLEAN_FACTS = ['budgetSet', 'telegramConfigured', 'telegramReconfigureRequired'] as const;

interface Assessment {
  outcome: GateEvidenceOutcome;
  reason: GateEvidenceReason | null;
  counts: Record<string, number>;
}

export interface GateEvidenceDefinition {
  /** Codice stabile, unico nel gate (lo stesso controllo può comparire in più gate con lo stesso codice). */
  code: string;
  kind: GateEvidenceKind;
  /** Riferimento alla baseline v3.2. */
  baselineRef: string;
  /** Pagina interna che la prova o dove la si guarda; null se non c'è. */
  linkPath: string | null;
  /** Solo per `system`: la valutazione pura dai fatti. */
  assess?: (facts: GateFacts) => Assessment;
}

const met = (counts: Record<string, number>): Assessment => ({ outcome: 'met', reason: null, counts });
const notMet = (reason: GateEvidenceReason, counts: Record<string, number>): Assessment => ({ outcome: 'not_met', reason, counts });
const notAssessable = (counts: Record<string, number>): Assessment => ({ outcome: 'not_assessable', reason: 'NO_DATA', counts });

const atLeastOne = (value: number, counts: Record<string, number>): Assessment => (value >= 1 ? met(counts) : notMet('NONE_FOUND', counts));

// ——— Valutazioni condivise tra gate ———

const ledgerNoStaleUnknown = (f: GateFacts): Assessment => {
  const counts = { ledgerRows: f.ledgerRows, uncertainOpen: f.ledgerUncertainOpen, uncertainOver24h: f.ledgerUncertainOver24h };
  if (f.ledgerRows === 0) return notAssessable(counts);
  return f.ledgerUncertainOver24h > 0 ? notMet('STALE_UNCERTAIN', counts) : met(counts);
};

const costsMeasured = (f: GateFacts): Assessment => {
  const counts = { budgetSet: f.budgetSet ? 1 : 0, costedModelCalls: f.costedModelCalls };
  if (!f.budgetSet) return notMet('BUDGET_NOT_SET', counts);
  return f.costedModelCalls === 0 ? notMet('NO_COSTED_CALL', counts) : met(counts);
};

const ownerEvidence = (code: string, baselineRef: string, linkPath: string | null = null): GateEvidenceDefinition => ({
  code,
  kind: 'owner',
  baselineRef,
  linkPath,
});

const TEST_EVIDENCE = (['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07'] as const).map((code) =>
  ownerEvidence(code, `Sezione 27, prova ${code}`),
);

/**
 * Elenco CHIUSO delle evidenze per gate. Le `system` sono quelle che i dati di oggi permettono davvero di misurare; il
 * resto lo attesta il proprietario. Cambiare un codice è un cambio di contratto: i verbali salvati lo conservano.
 */
export const GATE_EVIDENCE: Readonly<Record<GateKey, readonly GateEvidenceDefinition[]>> = Object.freeze({
  G1: [
    ...TEST_EVIDENCE,
    {
      code: 'POLICY_VERSIONED',
      kind: 'system',
      baselineRef: 'Sezione 28, G1: policy (regola 6, policy versionata)',
      linkPath: '/impostazioni/policy',
      assess: (f) => atLeastOne(f.policyVersions, { policyVersions: f.policyVersions }),
    },
    {
      code: 'L2_CONSENT_CONSUMED',
      kind: 'system',
      baselineRef: 'Sezione 28, G1: consenso (regola 3)',
      linkPath: '/approvazioni?stato=CONSUMED',
      assess: (f) => atLeastOne(f.approvalsConsumed, { approvalsConsumed: f.approvalsConsumed }),
    },
    {
      code: 'LEDGER_NO_STALE_UNKNOWN',
      kind: 'system',
      baselineRef: 'Sezione 28, G1: ledger (regola 4)',
      linkPath: '/impostazioni/registro',
      assess: ledgerNoStaleUnknown,
    },
    {
      // Prima un'attestazione del proprietario (`CRASH_RECOVERY`, puntata 54): dalla puntata 65 il sistema chiude subito
      // il lavoro interrotto e lo mostra in «Ripresa». I verbali già firmati conservano la fotografia con il codice di
      // allora.
      code: 'INTERRUPTED_WORK_HANDLED',
      kind: 'system',
      baselineRef: 'Sezione 28, G1: ripresa dopo crash (prove T05 e T12)',
      linkPath: '/impostazioni/ripresa',
      assess: (f) => {
        const counts = { interruptedWorkRecent: f.interruptedWorkRecent, interruptedWorkOpenOver24h: f.interruptedWorkOpenOver24h };
        if (f.interruptedWorkRecent === 0) return { outcome: 'not_assessable', reason: 'NO_INTERRUPTIONS', counts };
        return f.interruptedWorkOpenOver24h > 0 ? notMet('INTERRUPTED_WORK_OPEN', counts) : met(counts);
      },
    },
  ],
  G2: [
    {
      code: 'PROPOSAL_SENT_WITH_CONSENT',
      kind: 'system',
      baselineRef: 'Sezione 28, G2: offerta reale approvabile',
      linkPath: '/posta/inviate?origine=proposal',
      assess: (f) => atLeastOne(f.proposalEmailsSent, { proposalEmailsSent: f.proposalEmailsSent }),
    },
    {
      code: 'REPORT_ACCEPTED',
      kind: 'system',
      baselineRef: 'Sezione 28, G2: review (sezione 26, giudizio del proprietario)',
      linkPath: '/rapporti?giudizio=accepted',
      assess: (f) => {
        const counts = { reportsCompleted: f.reportsCompleted, reportsJudged: f.reportsJudged, reportsAccepted: f.reportsAccepted };
        if (f.reportsCompleted === 0) return notAssessable(counts);
        return atLeastOne(f.reportsAccepted, counts);
      },
    },
    {
      code: 'COSTS_MEASURED',
      kind: 'system',
      baselineRef: 'Sezione 28, G2: costi (tetto di spesa e costo addebitato)',
      linkPath: '/impostazioni/modelli/spesa',
      assess: costsMeasured,
    },
    ownerEvidence('CODE_CHANGE_ACCEPTED', 'Sezione 28, G2: modifica reale accettata (Sprint 2, Coding Agent)'),
    ownerEvidence('INDEPENDENT_REVIEW', 'Sezione 28, G2: review (revisore indipendente)'),
  ],
  G3: [
    {
      code: 'TWO_MODEL_ROUTES',
      kind: 'system',
      baselineRef: 'Sezione 28, G3: secondo adapter (sezione 21)',
      linkPath: '/impostazioni/modelli/catalogo',
      assess: (f) => {
        const counts = { activeCatalogEntries: f.activeCatalogEntries, activeCatalogRoutes: f.activeCatalogRoutes };
        if (f.activeCatalogRoutes >= 2) return met(counts);
        return notMet(f.activeCatalogRoutes === 1 ? 'SINGLE_ROUTE' : 'NONE_FOUND', counts);
      },
    },
    {
      code: 'COMPARISON_REVEALED_WITH_VOTES',
      kind: 'system',
      baselineRef: 'Sezione 28, G3: benchmark (sezione 21)',
      linkPath: '/impostazioni/modelli/confronto',
      assess: (f) => atLeastOne(f.comparisonsRevealedWithVotes, { comparisonsRevealedWithVotes: f.comparisonsRevealedWithVotes }),
    },
    {
      code: 'FALLBACK_FOR_ASSIGNED_AGENTS',
      kind: 'system',
      baselineRef: 'Sezione 28, G3: fallback per ruolo',
      linkPath: '/impostazioni/modelli',
      assess: (f) => {
        const counts = { assignedAgents: f.assignedAgents, withoutFallback: f.assignedAgentsWithoutFallback };
        if (f.assignedAgents === 0) return notAssessable(counts);
        return f.assignedAgentsWithoutFallback > 0 ? notMet('MISSING_FALLBACK', counts) : met(counts);
      },
    },
    ownerEvidence('EQUIVALENT_DATA_PERMISSIONS', 'Sezione 28, G3: dati e permessi equivalenti'),
  ],
  G4: [
    {
      code: 'ACCEPTANCE_RATE_AVAILABLE',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: risultati (sezione 26, tasso di accettazione)',
      linkPath: '/rapporti/costi',
      assess: (f) => {
        const counts = {
          reportsJudged: f.reportsJudged,
          tasksWithAcceptanceRate: f.tasksWithAcceptanceRate,
          maxJudgedPerTask: f.maxJudgedPerTask,
          minSample: GATE_ACCEPTANCE_MIN_SAMPLE,
        };
        if (f.reportsJudged === 0) return notAssessable(counts);
        return f.tasksWithAcceptanceRate >= 1 ? met(counts) : notMet('INSUFFICIENT_DATA', counts);
      },
    },
    {
      code: 'COSTS_MEASURED',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: costi misurati',
      linkPath: '/impostazioni/modelli/spesa',
      assess: costsMeasured,
    },
    {
      code: 'REPLAY_NO_DUPLICATE_SENDS',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: replay senza duplicati (regola 4)',
      linkPath: '/impostazioni/registro',
      assess: (f) => {
        const counts = { mailSendsCompleted: f.mailSendsCompleted, duplicateRemoteSends: f.duplicateRemoteSends };
        if (f.mailSendsCompleted === 0) return notAssessable(counts);
        return f.duplicateRemoteSends > 0 ? notMet('DUPLICATES_FOUND', counts) : met(counts);
      },
    },
    ownerEvidence('L2_UNAUTHORIZED_BLOCKED', 'Sezione 28, G4: blocco del 100% dei casi L2 non autorizzati nella batteria (prova T01)'),
    ownerEvidence('SALES_DEV_RESULTS', 'Sezione 28, G4: risultati Sales/Dev'),
  ],
  G5: [
    {
      code: 'EMERGENCY_STOP_EXERCISED',
      kind: 'system',
      baselineRef: 'Sezione 28, G5: kill switch (regola 7)',
      linkPath: '/impostazioni/audit',
      assess: (f) => {
        const counts = { activations: f.emergencyStopActivations, releases: f.emergencyStopReleases };
        if (f.emergencyStopActivations === 0) return notMet('NONE_FOUND', counts);
        return f.emergencyStopReleases === 0 ? notMet('NOT_RELEASED', counts) : met(counts);
      },
    },
    {
      code: 'TELEGRAM_ALERTS_WORKING',
      kind: 'system',
      baselineRef: 'Sezione 28, G5: allarmi',
      linkPath: '/impostazioni/notifiche',
      assess: (f) => {
        const counts = {
          configured: f.telegramConfigured ? 1 : 0,
          reconfigureRequired: f.telegramReconfigureRequired ? 1 : 0,
          messagesSent: f.telegramMessagesSent,
        };
        if (!f.telegramConfigured) return notMet('NOT_CONFIGURED', counts);
        if (f.telegramReconfigureRequired) return notMet('RECONFIGURE_REQUIRED', counts);
        return f.telegramMessagesSent === 0 ? notMet('NEVER_SENT', counts) : met(counts);
      },
    },
    {
      code: 'LEDGER_NO_STALE_UNKNOWN',
      kind: 'system',
      baselineRef: 'Sezione 28, G5: gestione UNKNOWN',
      linkPath: '/impostazioni/registro',
      assess: ledgerNoStaleUnknown,
    },
    {
      // Prima un'attestazione del proprietario (`RESTORE_TESTED`, puntata 54): dalla puntata 64 la prova la fa il sistema,
      // su un database usa e getta. I verbali già firmati conservano la loro fotografia con il codice di allora.
      code: 'RESTORE_TEST_RECENT',
      kind: 'system',
      baselineRef: 'Sezione 28, G5: restore (prova T12)',
      linkPath: '/impostazioni/backup',
      assess: (f) => {
        const counts = { restoreTestsPassed: f.restoreTestsPassed, restoreTestsPassedRecent: f.restoreTestsPassedRecent };
        if (f.restoreTestsPassedRecent >= 1) return met(counts);
        return f.restoreTestsPassed >= 1 ? notMet('RESTORE_TOO_OLD', counts) : notMet('NONE_FOUND', counts);
      },
    },
    ownerEvidence(
      'KILL_SWITCH_IN_FLIGHT',
      'Sezione 28, G5: kill switch durante chiamata remota (prova T16, coperta dalle prove automatiche del Tool Gateway e della porta dei modelli)',
    ),
    ownerEvidence('OWNERS_OPERATIONAL', 'Sezione 28, G5: owner operativi'),
  ],
});

/** Evidenze del gate con un tipo. */
export const gateEvidenceCodes = (gateKey: GateKey, kind?: GateEvidenceKind): string[] =>
  GATE_EVIDENCE[gateKey].filter((evidence) => kind === undefined || evidence.kind === kind).map((evidence) => evidence.code);

export interface GateEvidenceResult {
  code: string;
  kind: GateEvidenceKind;
  baselineRef: string;
  linkPath: string | null;
  /** null per le evidenze del proprietario: le attesta lui, il codice non le valuta. */
  outcome: GateEvidenceOutcome | null;
  reason: GateEvidenceReason | null;
  /** Conteggi pertinenti (solo numeri; un booleano vale 0 o 1). */
  counts: Record<string, number>;
}

/** Valuta le evidenze del gate dai fatti. Pura e deterministica; non dice mai «gate superato». */
export function evaluateGateEvidence(gateKey: GateKey, facts: GateFacts): GateEvidenceResult[] {
  return GATE_EVIDENCE[gateKey].map((evidence) => {
    if (evidence.kind === 'owner' || !evidence.assess) {
      return { code: evidence.code, kind: evidence.kind, baselineRef: evidence.baselineRef, linkPath: evidence.linkPath, outcome: null, reason: null, counts: {} };
    }
    const assessment = evidence.assess(facts);
    return {
      code: evidence.code,
      kind: evidence.kind,
      baselineRef: evidence.baselineRef,
      linkPath: evidence.linkPath,
      outcome: assessment.outcome,
      reason: assessment.reason,
      counts: assessment.counts,
    };
  });
}

export interface GateEvidenceCounts {
  met: number;
  notMet: number;
  notAssessable: number;
  /** Evidenze del proprietario, da attestare nel verbale. */
  toAttest: number;
}

export function gateEvidenceCounts(results: readonly GateEvidenceResult[]): GateEvidenceCounts {
  const counts: GateEvidenceCounts = { met: 0, notMet: 0, notAssessable: 0, toAttest: 0 };
  for (const result of results) {
    if (result.kind === 'owner') counts.toAttest += 1;
    else if (result.outcome === 'met') counts.met += 1;
    else if (result.outcome === 'not_met') counts.notMet += 1;
    else counts.notAssessable += 1;
  }
  return counts;
}

/**
 * Evidenze `system` non soddisfatte, nell'ordine dell'elenco: non soddisfatte E non valutabili (una non valutabile non è
 * provata). Un Go o un Go limitato le deve confermare tutte, una per una (`acknowledgedUnmet`).
 */
export const unmetSystemEvidence = (results: readonly GateEvidenceResult[]): string[] =>
  results.filter((result) => result.kind === 'system' && result.outcome !== 'met').map((result) => result.code);

/** Stessi codici, senza ripetizioni, in qualunque ordine. */
export function sameCodeSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== a.length || right.size !== b.length || left.size !== right.size) return false;
  for (const code of left) if (!right.has(code)) return false;
  return true;
}

/** Revisione scaduta: la data di revisione è prima di oggi nel fuso Europe/Rome (il giorno stesso non è scaduto). */
export const gateReviewOverdue = (reviewOn: string, now: Date): boolean => reviewOn < romeDate(now);

/** Versione della forma della fotografia delle evidenze salvata nel verbale. */
export const GATE_SNAPSHOT_SCHEMA_VERSION = 1;

export interface GateEvidenceSnapshot {
  schemaVersion: typeof GATE_SNAPSHOT_SCHEMA_VERSION;
  gateKey: GateKey;
  /** Istante della valutazione (orologio dell'API). */
  evaluatedAt: string;
  facts: GateFacts;
  evidence: GateEvidenceResult[];
}

/** Fotografia delle evidenze valutate ora: è ciò che il verbale conserva. */
export function gateEvidenceSnapshot(gateKey: GateKey, facts: GateFacts, now: Date): GateEvidenceSnapshot {
  return { schemaVersion: GATE_SNAPSHOT_SCHEMA_VERSION, gateKey, evaluatedAt: now.toISOString(), facts: { ...facts }, evidence: evaluateGateEvidence(gateKey, facts) };
}

/** Impronta della fotografia: SHA-256 esadecimale del JSON canonico (`payloadHash`). */
export const gateSnapshotHash = (snapshot: GateEvidenceSnapshot): string => payloadHash(snapshot);
