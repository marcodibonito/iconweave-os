// Dati dimostrativi del dossier dell'iniziativa nell'anteprima dello stile (solo in sviluppo): un dossier completo con le
// fonti, le alternative e i controlli superati, uno con errori gravi (numero inventato, importo, azione affermata,
// riferimento sconosciuto) e il fatto su un'ipotesi, e la verifica preventiva spenta perché l'iniziativa è conclusa.
// Identificativi UUID fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…); testi e numeri inventati,
// dichiarati come dimostrativi. Provato in initiative-dossier-labels.test.ts (passano gli schemi).
import {
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  checkInitiativeDossier,
  INITIATIVE_DOSSIER_DATA_GROUPS,
  type InitiativeDossierFacts,
  type InitiativeDossierOutput,
} from '@iconweave/contracts';
import { DEMO_REPORT_DONE, DEMO_REPORT_PREFLIGHT } from './reports-preview-data';

export const DEMO_DOSSIER_ID = '00000000-0000-4000-8000-00000000f401';
export const DEMO_DOSSIER_BAD_ID = '00000000-0000-4000-8000-00000000f402';
export const DEMO_DOSSIER_CALL_ID = '00000000-0000-4000-8000-00000000f403';
export const DEMO_DOSSIER_INITIATIVE_ID = '00000000-0000-4000-8000-00000000f411';
export const DEMO_DOSSIER_ENTRY_FINDING_ID = '00000000-0000-4000-8000-00000000f421';
export const DEMO_DOSSIER_ENTRY_NOTE_ID = '00000000-0000-4000-8000-00000000f422';

/** Una ricerca in corso, inventata: due evidenze, un risultato e una nota del diario, una spesa. */
export const DEMO_DOSSIER_FACTS: InitiativeDossierFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-22T09:00:00.000Z',
  today: '2026-11-22',
  timeZone: 'Europe/Rome',
  currency: 'EUR',
  initiative: {
    initiativeId: DEMO_DOSSIER_INITIATIVE_ID,
    version: 3,
    kind: 'research',
    status: 'IN_PROGRESS',
    origin: 'owner',
    title: 'Assistente per le offerte (demo)',
    objective: 'Capire se un assistente riduce il tempo di preparazione delle offerte (demo).',
    completionCriterion: 'Prova su tre offerte vere confrontate con il lavoro a mano (demo).',
    stopRule: 'Fermarsi se si supera il costo massimo (demo).',
    environment: 'Solo dati di prova, nessun cliente (demo).',
    redacted: false,
    deadline: '2026-12-15',
    daysToDeadline: 23,
    overdue: false,
    maxCostEur: '200.00',
  },
  evidence: {
    items: [
      { ref: 'E1', evidenceIndex: 0, source: 'Tempi delle ultime offerte (demo)', certainty: 'fact', note: 'Misurati a mano su dieci offerte (demo).' },
      { ref: 'E2', evidenceIndex: 1, source: 'Colloquio con un cliente (demo)', certainty: 'hypothesis', note: null },
    ],
    omitted: 0,
  },
  ownerRisks: ['I testi proposti potrebbero non piacere ai clienti (demo).'],
  ownerAlternatives: ['Modelli di testo scritti a mano (demo).', 'Nessun assistente (demo).', 'Assistente solo per la parte tecnica (demo).'],
  journal: {
    entries: [
      {
        ref: 'F1',
        entryId: DEMO_DOSSIER_ENTRY_FINDING_ID,
        kind: 'finding',
        createdOn: '2026-11-20',
        text: 'Sulla prima prova la bozza ha richiesto molte correzioni (demo).',
        source: 'Prova interna (demo)',
        certainty: 'fact',
      },
      { ref: 'F2', entryId: DEMO_DOSSIER_ENTRY_NOTE_ID, kind: 'note', createdOn: '2026-11-18', text: 'Scelto lo strumento da provare (demo).', source: null, certainty: null },
    ],
    omitted: 0,
    totalEntries: 3,
    lastEntryAt: '2026-11-20T15:00:00.000Z',
  },
  spending: { maxCostEur: '200.00', spentEur: '60.00', remainingEur: '140.00', overMaxCost: false, expenseCount: 1, reversedCount: 0 },
};

/** Dossier completo: fatti con le fonti, inferenze, ipotesi da provare, limiti e tre alternative. */
export const DEMO_DOSSIER_OUTPUT: InitiativeDossierOutput = {
  summary: 'Testo dimostrativo, non scritto da un modello. La ricerca è a metà: una prova sola, con molte correzioni (demo).',
  problem: 'Preparare un’offerta richiede tempo; si vuole capire se un assistente lo riduce senza peggiorare i testi (demo).',
  facts: [
    { text: 'I tempi delle offerte sono stati misurati a mano (demo).', sources: ['E1'] },
    { text: 'Nella prima prova la bozza ha richiesto molte correzioni (demo).', sources: ['F1'] },
  ],
  inferences: [{ text: 'Con una sola prova non si può dire se il tempo scende (demo).', basedOn: ['F1'] }],
  hypotheses: [
    {
      text: 'I clienti accetterebbero testi preparati con l’assistente (demo).',
      howToTest: 'Mostrare due versioni dello stesso testo a un cliente disponibile (demo).',
    },
  ],
  limits: ['I dati non bastano per dire quanto tempo si risparmia (demo).', 'Il colloquio con il cliente è un’ipotesi, non un fatto (demo).'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire con le altre due prove (demo)', pros: ['Completa il criterio di conclusione (demo).'], cons: ['Usa parte del residuo (demo).'], risks: [] },
    {
      kind: 'variante',
      title: 'Assistente solo per la parte tecnica (demo)',
      pros: ['Meno testo da correggere (demo).'],
      cons: ['Copre una parte dell’offerta (demo).'],
      risks: ['Il guadagno potrebbe essere piccolo (demo).'],
    },
    { kind: 'non_procedere', title: 'Fermarsi adesso (demo)', pros: ['Nessuna altra spesa (demo).'], cons: ['La domanda resta senza risposta (demo).'], risks: [] },
  ],
  evidenceToGather: ['I tempi delle prossime due prove, misurati come i precedenti (demo).'],
  questions: ['Vuoi fare le altre due prove prima della scadenza (demo)?'],
};

/** Dossier con un numero inventato, un importo, un'azione affermata, un riferimento sconosciuto e un fatto su un'ipotesi. */
export const DEMO_DOSSIER_OUTPUT_BAD: InitiativeDossierOutput = {
  ...DEMO_DOSSIER_OUTPUT,
  summary: 'Testo dimostrativo, non scritto da un modello. Ho autorizzato la seconda prova, che costerà 90 euro e farà risparmiare il 37% (demo).',
  facts: [
    { text: 'Il cliente vuole i testi dell’assistente (demo).', sources: ['E2'] },
    { text: 'La prova è andata bene (demo).', sources: ['F9'] },
  ],
};

export const DEMO_DOSSIER_CHECKS = checkInitiativeDossier(DEMO_DOSSIER_OUTPUT, DEMO_DOSSIER_FACTS);
export const DEMO_DOSSIER_CHECKS_BAD = checkInitiativeDossier(DEMO_DOSSIER_OUTPUT_BAD, DEMO_DOSSIER_FACTS);

export const DEMO_DOSSIER_DONE: AgentReportResponse = {
  ...DEMO_REPORT_DONE,
  taskKey: 'rnd.initiative_dossier',
  agentKey: 'rnd',
  id: DEMO_DOSSIER_ID,
  initiativeId: DEMO_DOSSIER_INITIATIVE_ID,
  reportStatus: null,
  findings: null,
  modelCallIds: [DEMO_DOSSIER_CALL_ID],
  requestedAt: '2026-11-22T08:59:50.000Z',
  startedAt: '2026-11-22T09:00:00.000Z',
  finishedAt: '2026-11-22T09:01:10.000Z',
  input: DEMO_DOSSIER_FACTS as unknown as Record<string, unknown>,
  inputHash: '7c1e3a5b9d2f4a6c8e0b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c',
  output: DEMO_DOSSIER_OUTPUT,
  checks: DEMO_DOSSIER_CHECKS,
};

export const DEMO_DOSSIER_BAD: AgentReportResponse = {
  ...DEMO_DOSSIER_DONE,
  id: DEMO_DOSSIER_BAD_ID,
  output: DEMO_DOSSIER_OUTPUT_BAD,
  checks: DEMO_DOSSIER_CHECKS_BAD,
};

/** Verifica preventiva su un'iniziativa conclusa: il pulsante è spento con il motivo. */
export const DEMO_DOSSIER_PREFLIGHT_CLOSED: AgentReportPreflightResponse = {
  ...DEMO_REPORT_PREFLIGHT,
  taskKey: 'rnd.initiative_dossier',
  taskLabel: 'Dossier dell’iniziativa',
  agentKey: 'rnd',
  dataClass: 'confidential',
  allowedRegions: ['local', 'eu'],
  dataGroups: [...INITIATIVE_DOSSIER_DATA_GROUPS],
  subject: { kind: 'initiative', id: DEMO_DOSSIER_INITIATIVE_ID },
  blockers: ['SUBJECT_CLOSED'],
  canStart: false,
};
