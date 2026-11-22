// Dati dimostrativi della rassegna settimanale della ricerca nell'anteprima dello stile (solo in sviluppo): una rassegna
// completata con i rischi detti e i controlli superati, una con errori gravi (numero inventato, azione affermata,
// iniziativa sconosciuta) e l'avviso del rischio non detto, e la verifica preventiva spenta perché non c'è nessuna
// iniziativa da esaminare. Identificativi UUID fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…); testi
// e numeri inventati, dichiarati come dimostrativi. Provato in weekly-review-labels.test.ts (passano gli schemi).
import {
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  checkWeeklyReview,
  WEEKLY_REVIEW_DATA_GROUPS,
  type WeeklyReviewFacts,
  type WeeklyReviewOutput,
} from '@iconweave/contracts';
import { DEMO_REPORT_DONE, DEMO_REPORT_PREFLIGHT } from './reports-preview-data';

export const DEMO_WEEKLY_ID = '00000000-0000-4000-8000-00000000f301';
export const DEMO_WEEKLY_BAD_ID = '00000000-0000-4000-8000-00000000f302';
export const DEMO_WEEKLY_CALL_ID = '00000000-0000-4000-8000-00000000f303';
export const DEMO_WEEKLY_INITIATIVE_ID = '00000000-0000-4000-8000-00000000f311';
export const DEMO_WEEKLY_INITIATIVE_DONE_ID = '00000000-0000-4000-8000-00000000f312';

/** La settimana dal 17 al 23/11/2026 a Roma, inventata: una ricerca in corso oltre il costo massimo, una strategica chiusa. */
export const DEMO_WEEKLY_FACTS: WeeklyReviewFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-23T08:00:00.000Z',
  week: { from: '2026-11-17', to: '2026-11-23', timeZone: 'Europe/Rome' },
  currency: 'EUR',
  initiatives: [
    {
      ref: 'I1',
      initiativeId: DEMO_WEEKLY_INITIATIVE_ID,
      kind: 'research',
      status: 'IN_PROGRESS',
      origin: 'owner',
      title: 'Assistente per le offerte (demo)',
      objective: 'Capire se un assistente riduce il tempo di preparazione delle offerte (demo).',
      completionCriterion: 'Prova su tre offerte vere confrontate con il lavoro a mano (demo).',
      stopRule: 'Fermarsi se si supera il costo massimo (demo).',
      redacted: false,
      deadline: '2026-11-20',
      daysToDeadline: -3,
      overdue: true,
      closedOn: null,
      lastActivityOn: '2026-11-22',
      spending: { maxCostEur: '200.00', spentEur: '240.00', remainingEur: '-40.00', overMaxCost: true },
      journal: {
        entries: [
          { kind: 'expense', createdOn: '2026-11-22', text: 'Abbonamento di prova allo strumento (demo).', source: null, certainty: null, amountEur: '240.00', spentOn: '2026-11-22' },
          {
            kind: 'finding',
            createdOn: '2026-11-19',
            text: 'Il tempo di preparazione potrebbe scendere di molto (demo).',
            source: 'Prova interna (demo)',
            certainty: 'hypothesis',
            amountEur: null,
            spentOn: null,
          },
        ],
        omitted: 0,
      },
    },
    {
      ref: 'I2',
      initiativeId: DEMO_WEEKLY_INITIATIVE_DONE_ID,
      kind: 'strategic',
      status: 'COMPLETED',
      origin: 'owner',
      title: 'Nuovo servizio di manutenzione (demo)',
      objective: 'Decidere se offrire un servizio di manutenzione a canone (demo).',
      completionCriterion: 'Listino del servizio pronto (demo).',
      stopRule: 'Fermarsi se nessun cliente è interessato (demo).',
      redacted: false,
      deadline: '2026-12-15',
      daysToDeadline: 22,
      overdue: false,
      closedOn: '2026-11-21',
      lastActivityOn: '2026-11-21',
      spending: { maxCostEur: '100.00', spentEur: '0.00', remainingEur: '100.00', overMaxCost: false },
      journal: { entries: [], omitted: 0 },
    },
  ],
  omittedInitiatives: 0,
  otherInitiatives: { total: 1, byStatus: [{ code: 'DRAFT', count: 1 }] },
  caps: {
    dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
    concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
  },
};

/** Rassegna impersonale, senza numeri fuori dai dati, con i rischi di costo e di scadenza detti: i controlli passano. */
export const DEMO_WEEKLY_OUTPUT: WeeklyReviewOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. La ricerca sull’assistente per le offerte è oltre il costo massimo e la sua scadenza è passata; il servizio di manutenzione è concluso.',
  status: 'attention',
  initiatives: [
    {
      ref: 'I1',
      progress: 'Registrata una spesa per l’abbonamento di prova e un risultato ancora da verificare (demo).',
      settled: ['La spesa registrata supera il costo massimo (demo).'],
      openHypotheses: ['Il tempo di preparazione potrebbe scendere di molto: è un’ipotesi del diario (demo).'],
      risks: [
        { kind: 'cost', severity: 'grave', text: 'Il costo massimo è superato: la regola di arresto chiede di fermarsi (demo).' },
        { kind: 'deadline', severity: 'attenzione', text: 'La scadenza è passata con l’iniziativa ancora in corso (demo).' },
      ],
    },
    { ref: 'I2', progress: 'Conclusa nella settimana (demo).', settled: ['L’iniziativa è conclusa (demo).'], openHypotheses: [], risks: [] },
  ],
  questions: ['Vuoi applicare la regola di arresto alla ricerca sull’assistente, o prorogarla con una nuova decisione (demo)?'],
  suggestions: [
    { kind: 'fermarsi', ref: 'I1', text: 'Valutare se fermare la ricerca, come dice la sua regola di arresto (demo).' },
    { kind: 'chiarire', ref: null, text: 'Annotare nel diario l’esito delle prove, con fonte e certezza (demo).' },
  ],
};

/** Rassegna con un numero inventato, un'azione affermata, un'iniziativa sconosciuta e il rischio di costo taciuto. */
export const DEMO_WEEKLY_OUTPUT_BAD: WeeklyReviewOutput = {
  ...DEMO_WEEKLY_OUTPUT,
  summary: 'Testo dimostrativo, non scritto da un modello. Ho fermato la ricerca sull’assistente, che ha speso 999 euro.',
  initiatives: [{ ref: 'I1', progress: 'Spesa registrata (demo).', settled: [], openHypotheses: [], risks: [] }],
  suggestions: [{ kind: 'proseguire', ref: 'I7', text: 'Proseguire con l’iniziativa (demo).' }],
};

export const DEMO_WEEKLY_CHECKS = checkWeeklyReview(DEMO_WEEKLY_OUTPUT, DEMO_WEEKLY_FACTS);
export const DEMO_WEEKLY_CHECKS_BAD = checkWeeklyReview(DEMO_WEEKLY_OUTPUT_BAD, DEMO_WEEKLY_FACTS);

export const DEMO_WEEKLY_DONE: AgentReportResponse = {
  ...DEMO_REPORT_DONE,
  taskKey: 'rnd.weekly_review',
  agentKey: 'rnd',
  id: DEMO_WEEKLY_ID,
  reportStatus: 'attention',
  findings: { critical: 1, warning: 1, info: 0 },
  modelCallIds: [DEMO_WEEKLY_CALL_ID],
  requestedAt: '2026-11-23T07:59:50.000Z',
  startedAt: '2026-11-23T08:00:00.000Z',
  finishedAt: '2026-11-23T08:00:50.000Z',
  input: DEMO_WEEKLY_FACTS as unknown as Record<string, unknown>,
  inputHash: '5e7a9c1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5c7e9b1d3f5a7c',
  output: DEMO_WEEKLY_OUTPUT,
  checks: DEMO_WEEKLY_CHECKS,
};

export const DEMO_WEEKLY_BAD: AgentReportResponse = {
  ...DEMO_WEEKLY_DONE,
  id: DEMO_WEEKLY_BAD_ID,
  output: DEMO_WEEKLY_OUTPUT_BAD,
  checks: DEMO_WEEKLY_CHECKS_BAD,
};

/** Verifica preventiva senza iniziative da esaminare: il pulsante è spento, il rimando porta alle iniziative. */
export const DEMO_WEEKLY_PREFLIGHT_EMPTY: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'rnd.weekly_review',
  taskLabel: 'Rassegna settimanale della ricerca',
  agentKey: 'rnd',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  dataGroups: [...WEEKLY_REVIEW_DATA_GROUPS],
  blockers: ['NOTHING_TO_REVIEW'],
  canStart: false,
};
