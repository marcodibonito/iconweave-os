import { ACCESS_UNUSED_DAYS } from './access-boundary-rules.js';
import { AGENT_COST_MIN_SAMPLE, agentCostRate } from './agent-cost-rules.js';
import { payloadHash } from './canonical.js';
import { addDays, romeDate } from './deadline-rules.js';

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
 * - `INTERRUPTED_WORK_OPEN`: lavoro interrotto non ripreso da oltre 24 ore;
 * - `L2_WITHOUT_CONSENT`: righe L2 del registro senza un consenso consumato della stessa azione, agente e impronta;
 * - `AGENT_LOOSENING`: versioni della policy che allentano scritte da un agente;
 * - `NO_CLOSED_OPPORTUNITY`: offerte inviate ma nessuna trattativa chiusa con la data di chiusura;
 * - `WEEK_SAMPLE_TOO_SMALL`: una delle tre settimane ha meno rapporti giudicati del campione minimo ⇒ `not_assessable`;
 * - `RATE_NOT_DECLINING`: la quota degli interventi non cala in modo stretto per tre settimane di fila;
 * - `NO_IN_FLIGHT`: nessuna azione esterna in volo durante un arresto di emergenza ⇒ `not_assessable`;
 * - `IN_FLIGHT_UNRESOLVED`: azioni in volo durante un arresto ancora senza un esito certo;
 * - `UNATTRIBUTED_CALLS`: chiamate ai modelli degli ultimi `GATE_COST_ATTRIBUTION_DAYS` giorni senza un rapporto né una
 *   riga di un confronto a cui appartenere;
 * - `UNBOUNDED_RESOURCE`: permessi attivi degli agenti validi su qualunque risorsa (`allowedResources: null` su
 *   un'operazione con il campo della risorsa); `UNBOUNDED_RECIPIENTS`: verso qualunque destinatario
 *   (`allowedRecipients: null` su un'operazione con i destinatari). Se ci sono entrambi vale il primo; i conteggi li
 *   dicono tutti e due;
 * - `CEO_CLAIMS_OPEN`: rapporti del CEO con una discordanza che l'ultimo giudizio non dice «da rifare» o «respinto»;
 *   `CEO_CLAIMS_NOT_VERIFIABLE`: le sole aperte sono rapporti che non si possono verificare (dati o risposta illeggibili);
 * - `NO_CHAIN`: nessuna catena commerciale avviata negli ultimi `GATE_CROSS_DEPARTMENT_DAYS` giorni ⇒ `not_assessable`;
 *   `NO_READY_CHAIN`: catene avviate, nessuna arrivata a «pronta per il consenso» con tutti i passi fatti;
 *   `CEO_ASSESSMENT_NOT_JUDGED`: catene pronte con la valutazione del CEO ancora senza il giudizio del proprietario;
 *   `CEO_ASSESSMENT_NOT_ACCEPTED`: catene pronte con l'ultimo giudizio sulla valutazione del CEO diverso da «accettato»;
 * - `NO_DELEGATED_TASK`: nessun compito aperto con una delega negli ultimi `GATE_DELEGATED_INITIATIVE_DAYS` giorni ⇒
 *   `not_assessable`; gli altri dicono dove si ferma il compito arrivato più avanti: `NO_DELEGATED_INITIATIVE` nessuno
 *   collegato a un'iniziativa, `DELEGATED_TASK_NOT_DONE` nessuno concluso, `DELEGATED_TASK_TAKEN_OVER` conclusi ma presi
 *   in carico dal proprietario, `DELEGATED_TASK_FEW_UPDATES` con meno di `GATE_DELEGATED_INITIATIVE_MIN_UPDATES`
 *   aggiornamenti del battito, `DELEGATED_TASK_OVER_CAP` con una spesa oltre il tetto della delega.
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
  'L2_WITHOUT_CONSENT',
  'AGENT_LOOSENING',
  'NO_CLOSED_OPPORTUNITY',
  'WEEK_SAMPLE_TOO_SMALL',
  'RATE_NOT_DECLINING',
  'NO_IN_FLIGHT',
  'IN_FLIGHT_UNRESOLVED',
  'UNATTRIBUTED_CALLS',
  'UNBOUNDED_RESOURCE',
  'UNBOUNDED_RECIPIENTS',
  'CEO_CLAIMS_OPEN',
  'CEO_CLAIMS_NOT_VERIFIABLE',
  'NO_CHAIN',
  'NO_READY_CHAIN',
  'CEO_ASSESSMENT_NOT_JUDGED',
  'CEO_ASSESSMENT_NOT_ACCEPTED',
  'NO_DELEGATED_TASK',
  'NO_DELEGATED_INITIATIVE',
  'DELEGATED_TASK_NOT_DONE',
  'DELEGATED_TASK_TAKEN_OVER',
  'DELEGATED_TASK_FEW_UPDATES',
  'DELEGATED_TASK_OVER_CAP',
] as const;
export type GateEvidenceReason = (typeof GATE_EVIDENCE_REASON_CODES)[number];

/** Formato dei codici delle evidenze (anche nei CHECK del database). */
export const GATE_EVIDENCE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

/** Rapporti giudicati di un compito sotto i quali il tasso di accettazione non si calcola (come il costo degli agenti). */
export const GATE_ACCEPTANCE_MIN_SAMPLE = AGENT_COST_MIN_SAMPLE;

/**
 * Giorni guardati dall'evidenza «Costi attribuiti» (puntata 76; proposto, non approvato): le chiamate ai modelli partite
 * negli ultimi 30 giorni, come la finestra del lavoro interrotto. Le chiamate senza padrone di prima della migrazione
 * 0067 (rapporti interrotti, mai collegati) escono dalla finestra da sole: nessun dato si riscrive.
 */
export const GATE_COST_ATTRIBUTION_DAYS = 30;

/**
 * Giorni guardati dall'evidenza «Affermazioni del CEO riscontrate» (puntata 79; proposto, non approvato): i rapporti
 * `ceo.*` completati negli ultimi 30 giorni, sull'istante del completamento. È anche la finestra di `/rapporti/riscontri`.
 */
export const GATE_CEO_CLAIMS_DAYS = 30;

/**
 * Giorni guardati dall'evidenza «Coordinamento tra reparti» (puntata 84; proposto, non approvato): le catene commerciali
 * AVVIATE negli ultimi 90 giorni (`commercial_chains.started_at`). Si guarda l'avvio, non l'arrivo a «pronta», perché è
 * l'istante che ogni catena ha (anche in corso, ferma o annullata) e non cambia mai; una catena diventa pronta pochi
 * minuti dopo l'avvio, quindi le due scelte differiscono solo sul confine. Più lunga delle altre finestre perché una
 * catena per trattativa è un evento raro, non quotidiano.
 */
export const GATE_CROSS_DEPARTMENT_DAYS = 90;

/**
 * Giorni guardati dall'evidenza «Iniziativa seguita entro delega» (puntata 93; proposto, non approvato): i compiti che il
 * CEO ha APERTO con una delega negli ultimi 90 giorni (`delegation_uses.used_at`), l'istante che ogni uso ha e che non
 * cambia mai. Come per le catene, un evento raro: una delega dura al più 30 giorni.
 */
export const GATE_DELEGATED_INITIATIVE_DAYS = 90;

/**
 * Aggiornamenti minimi chiesti dal battito e completati con i controlli superati perché un compito conti come «seguito»
 * (proposto, non approvato): con uno solo non si vede che l'agente ci è tornato sopra da sé.
 */
export const GATE_DELEGATED_INITIATIVE_MIN_UPDATES = 2;

/** Settimane intere guardate per la quota degli interventi (baseline sezione 28: «in calo da tre settimane»). */
export const GATE_INTERVENTION_WEEKS = 3;

export interface GateWeek {
  /** Lunedì della settimana ISO, data di calendario a Roma (compreso). */
  start: string;
  /** Lunedì successivo (escluso). */
  end: string;
}

/**
 * Le `GATE_INTERVENTION_WEEKS` settimane ISO intere che precedono quella in corso nel fuso Europe/Rome, dalla più
 * vecchia alla più recente. La settimana in corso non conta mai (non è intera). I confini sono date di calendario a
 * Roma: il database li legge come mezzanotte di Roma, quindi il cambio d'ora non sposta nulla.
 */
export function gateInterventionWeeks(now: Date): GateWeek[] {
  const today = romeDate(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = domenica
  const currentMonday = addDays(today, -((weekday + 6) % 7));
  const weeks: GateWeek[] = [];
  for (let back = GATE_INTERVENTION_WEEKS; back >= 1; back -= 1) {
    weeks.push({ start: addDays(currentMonday, -7 * back), end: addDays(currentMonday, -7 * (back - 1)) });
  }
  return weeks;
}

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
  /**
   * Righe L2 del registro (ogni stato) e, di queste: senza consenso; con un consenso non `CONSUMED`; con un consenso di
   * un'altra azione logica, di un altro agente o di un'altra impronta. Le tre ultime devono fare zero: il database lo
   * impone già (migrazioni 0005 e 0012), qui lo si verifica sui dati.
   */
  ledgerL2Rows: number;
  ledgerL2WithoutApproval: number;
  ledgerL2ApprovalNotConsumed: number;
  ledgerL2ApprovalMismatch: number;
  /** Versioni della policy che allentano scritte da chi non è il proprietario, e restrizioni degli agenti (informative). */
  policyLooseningsByAgent: number;
  policyRestrictionsByAgent: number;
  /** Trattative chiuse con la data di chiusura (`closed_at`, migrazione 0038), e di queste vinte. */
  opportunitiesClosed: number;
  opportunitiesWon: number;
  /**
   * Rapporti completati e giudicati (ultimo giudizio), per settimana della richiesta (`requested_at` nel fuso
   * Europe/Rome, come il costo degli agenti), e di questi «da rifare» o «respinto»: settimana 1 la più vecchia delle tre
   * di `gateInterventionWeeks`, settimana 3 la più recente.
   */
  interventionWeek1Judged: number;
  interventionWeek1Intervened: number;
  interventionWeek2Judged: number;
  interventionWeek2Intervened: number;
  interventionWeek3Judged: number;
  interventionWeek3Intervened: number;
  /**
   * Azioni esterne in volo durante un arresto di emergenza: righe del registro prese in carico prima di un'attivazione,
   * senza un esito (`action_result`) registrato prima di essa; e di queste quelle ancora senza un esito certo (né
   * `COMPLETED`, né `FAILED`, né `CANCELLED`). Dalla migrazione 0065 «presa in carico prima» si legge dall'ora del
   * reclamo (`claimed_at`); per le righe prese in carico prima della 0065, senza l'ora, resta l'approssimazione di
   * allora (prenotata prima dell'attivazione e con almeno un tentativo). I due insiemi si contano anche a parte:
   * `killSwitchInFlight` = `killSwitchInFlightTimed` + `killSwitchInFlightApproximated`.
   */
  killSwitchInFlight: number;
  killSwitchInFlightUnresolved: number;
  killSwitchInFlightTimed: number;
  killSwitchInFlightApproximated: number;
  /**
   * Chiamate ai modelli partite negli ultimi `GATE_COST_ATTRIBUTION_DAYS` giorni, esclusi i rifiuti prima di partire
   * (`denied`: nessun costo, nessuna prenotazione), e di queste: collegate a un rapporto degli agenti (migrazione 0067),
   * a una riga di un confronto tra modelli (0026), a nessuno dei due («senza padrone»); delle senza padrone quelle con un
   * importo (costo addebitato maggiore di zero, o prenotazione maggiore di zero se ancora in corso).
   */
  modelCallsRecent: number;
  modelCallsRecentToReport: number;
  modelCallsRecentToComparison: number;
  modelCallsRecentUnattributed: number;
  modelCallsRecentUnattributedWithAmount: number;
  /**
   * Confini dei permessi (puntata 78) dalla policy in vigore (ultima versione), con `accessBoundaryReport`: permessi
   * attivi (non sospesi, non scaduti, su un'operazione del registro); casi senza confini sulla risorsa e sui destinatari
   * e permessi distinti con almeno un caso; informativi, mai causa di un esito negativo: senza scadenza e mai ammessi dal
   * Governor negli ultimi `ACCESS_UNUSED_DAYS` giorni.
   */
  accessActiveCapabilities: number;
  accessUnboundedResource: number;
  accessUnboundedRecipients: number;
  accessUnboundedCapabilities: number;
  accessNoExpiry: number;
  accessUnusedRecently: number;
  /**
   * Rapporti del CEO completati negli ultimi `GATE_CEO_CLAIMS_DAYS` giorni, col riscontro dell'audit (puntata 79): tutti,
   * senza discordanze, con una discordanza aperta, con una chiusa dall'ultimo giudizio; tra le aperte, quelli non
   * verificabili. Stessi numeri di `GET /agent-reports/claim-reviews`.
   */
  ceoReportsRecent: number;
  ceoReportsNoDiscrepancy: number;
  ceoReportsOpen: number;
  ceoReportsClosed: number;
  ceoReportsOpenNotVerifiable: number;
  /**
   * Coordinamento tra reparti (puntata 84) dalle catene commerciali avviate negli ultimi `GATE_CROSS_DEPARTMENT_DAYS`
   * giorni: tutte; in corso; ferme o annullate; pronte per il consenso con tutti i requisiti (ogni rapporto della catena
   * completato con i controlli superati, almeno due reparti tra CMO, CTO e CFO, stima del CTO, parere del CFO e
   * valutazione del CEO completati); pronte a cui manca un requisito (zero per costruzione: la catena si ferma prima,
   * contate solo come segnale d'integrità); delle pronte con i requisiti, quelle con la valutazione del CEO senza
   * giudizio, con l'ultimo giudizio diverso da «accettato» e con «accettato» (le coordinate). Per la prova T14, solo
   * informativo: delle coordinate, quelle la cui versione dell'offerta è poi partita con il consenso.
   */
  crossDepartmentChains: number;
  crossDepartmentRunning: number;
  crossDepartmentStopped: number;
  crossDepartmentReady: number;
  crossDepartmentReadyIncomplete: number;
  crossDepartmentCeoNotJudged: number;
  crossDepartmentCeoNotAccepted: number;
  crossDepartmentCoordinated: number;
  crossDepartmentCoordinatedSent: number;
  /**
   * Iniziativa seguita entro delega (puntata 93) dai compiti aperti con una delega negli ultimi
   * `GATE_DELEGATED_INITIATIVE_DAYS` giorni: tutti; collegati a un'iniziativa (loro o, per un sotto-compito, del padre);
   * gli altri (solo informativo). Dei collegati, i conclusi (`done`, che decide solo il proprietario). I conclusi si
   * dividono in quattro gruppi disgiunti, ognuno col primo requisito che manca: presi in carico dal proprietario; con
   * pochi aggiornamenti del battito; con la spesa oltre il tetto della delega; seguiti entro delega (tutti i requisiti).
   * Quindi: tutti = collegati + altri; conclusi ≤ collegati; conclusi = somma dei quattro gruppi. Dei seguiti, solo
   * informativi: le iniziative distinte e gli aggiornamenti chiesti a mano.
   */
  delegatedInitiativeTasks: number;
  delegatedInitiativeLinked: number;
  delegatedInitiativeUnlinked: number;
  delegatedInitiativeDone: number;
  delegatedInitiativeTakenOver: number;
  delegatedInitiativeFewUpdates: number;
  delegatedInitiativeOverCap: number;
  delegatedInitiativeFollowed: number;
  delegatedInitiativeDistinct: number;
  delegatedInitiativeManualUpdates: number;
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
  'ledgerL2Rows',
  'ledgerL2WithoutApproval',
  'ledgerL2ApprovalNotConsumed',
  'ledgerL2ApprovalMismatch',
  'policyLooseningsByAgent',
  'policyRestrictionsByAgent',
  'opportunitiesClosed',
  'opportunitiesWon',
  'interventionWeek1Judged',
  'interventionWeek1Intervened',
  'interventionWeek2Judged',
  'interventionWeek2Intervened',
  'interventionWeek3Judged',
  'interventionWeek3Intervened',
  'killSwitchInFlight',
  'killSwitchInFlightUnresolved',
  'killSwitchInFlightTimed',
  'killSwitchInFlightApproximated',
  'modelCallsRecent',
  'modelCallsRecentToReport',
  'modelCallsRecentToComparison',
  'modelCallsRecentUnattributed',
  'modelCallsRecentUnattributedWithAmount',
  'accessActiveCapabilities',
  'accessUnboundedResource',
  'accessUnboundedRecipients',
  'accessUnboundedCapabilities',
  'accessNoExpiry',
  'accessUnusedRecently',
  'ceoReportsRecent',
  'ceoReportsNoDiscrepancy',
  'ceoReportsOpen',
  'ceoReportsClosed',
  'ceoReportsOpenNotVerifiable',
  'crossDepartmentChains',
  'crossDepartmentRunning',
  'crossDepartmentStopped',
  'crossDepartmentReady',
  'crossDepartmentReadyIncomplete',
  'crossDepartmentCeoNotJudged',
  'crossDepartmentCeoNotAccepted',
  'crossDepartmentCoordinated',
  'crossDepartmentCoordinatedSent',
  'delegatedInitiativeTasks',
  'delegatedInitiativeLinked',
  'delegatedInitiativeUnlinked',
  'delegatedInitiativeDone',
  'delegatedInitiativeTakenOver',
  'delegatedInitiativeFewUpdates',
  'delegatedInitiativeOverCap',
  'delegatedInitiativeFollowed',
  'delegatedInitiativeDistinct',
  'delegatedInitiativeManualUpdates',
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

/**
 * Costi attribuiti (puntata 76, condizione di stop «Costi non attribuibili» della sezione 31): ogni chiamata ai modelli
 * degli ultimi 30 giorni appartiene a un rapporto o a una riga di un confronto. Nessuna chiamata ⇒ non valutabile;
 * almeno una senza padrone ⇒ non soddisfatta. Solo conteggi.
 */
const costsAttributed = (f: GateFacts): Assessment => {
  const counts = {
    days: GATE_COST_ATTRIBUTION_DAYS,
    modelCalls: f.modelCallsRecent,
    toReport: f.modelCallsRecentToReport,
    toComparison: f.modelCallsRecentToComparison,
    unattributed: f.modelCallsRecentUnattributed,
    unattributedWithAmount: f.modelCallsRecentUnattributedWithAmount,
  };
  if (f.modelCallsRecent === 0) return notAssessable(counts);
  return f.modelCallsRecentUnattributed > 0 ? notMet('UNATTRIBUTED_CALLS', counts) : met(counts);
};

/**
 * Accessi delimitati (puntata 78, condizione di stop «Accessi non delimitati» della sezione 31): nessun permesso attivo
 * degli agenti vale su qualunque risorsa o verso qualunque destinatario. Nessun permesso attivo ⇒ non valutabile; almeno
 * un caso senza confini ⇒ non soddisfatta (prima la risorsa, poi i destinatari). Senza scadenza e non usati sono solo
 * conteggi informativi. Solo conteggi.
 */
const accessBounded = (f: GateFacts): Assessment => {
  const counts = {
    activeCapabilities: f.accessActiveCapabilities,
    unboundedResource: f.accessUnboundedResource,
    unboundedRecipients: f.accessUnboundedRecipients,
    unboundedCapabilities: f.accessUnboundedCapabilities,
    noExpiry: f.accessNoExpiry,
    unusedDays: ACCESS_UNUSED_DAYS,
    unusedRecently: f.accessUnusedRecently,
  };
  if (f.accessActiveCapabilities === 0) return notAssessable(counts);
  if (f.accessUnboundedResource > 0) return notMet('UNBOUNDED_RESOURCE', counts);
  return f.accessUnboundedRecipients > 0 ? notMet('UNBOUNDED_RECIPIENTS', counts) : met(counts);
};

/**
 * Affermazioni del CEO riscontrate (baseline sezione 28, checklist di accettazione; puntata 79): nessun rapporto ⇒ non
 * valutabile; una discordanza aperta ⇒ non soddisfatta. Un rapporto non verificabile conta come aperto finché il
 * proprietario non lo giudica «da rifare» o «respinto».
 */
const ceoClaimsChecked = (f: GateFacts): Assessment => {
  const counts = {
    days: GATE_CEO_CLAIMS_DAYS,
    ceoReports: f.ceoReportsRecent,
    claimsNoDiscrepancy: f.ceoReportsNoDiscrepancy,
    claimsOpen: f.ceoReportsOpen,
    claimsOpenNotVerifiable: f.ceoReportsOpenNotVerifiable,
    claimsClosed: f.ceoReportsClosed,
  };
  if (f.ceoReportsRecent === 0) return notAssessable(counts);
  if (f.ceoReportsOpen === 0) return met(counts);
  return notMet(f.ceoReportsOpen > f.ceoReportsOpenNotVerifiable ? 'CEO_CLAIMS_OPEN' : 'CEO_CLAIMS_NOT_VERIFIABLE', counts);
};

/**
 * Coordinamento tra reparti (baseline sezione 28, checklist: «coordinamento di più reparti basato su dati economici e
 * operativi verificati»; sezione 2; prova T14; puntata 84). Una catena commerciale conta come coordinata se è pronta per
 * il consenso con tutti i requisiti (vedi `GateFacts`) e il proprietario ha giudicato «accettata» la valutazione del CEO:
 * il dato è verificato da un umano, non solo dal codice. Nessuna catena nella finestra ⇒ non valutabile; almeno una
 * coordinata ⇒ soddisfatta; altrimenti il motivo più vicino, in quest'ordine fisso: nessuna pronta, valutazione senza
 * giudizio, giudizio diverso da «accettato».
 *
 * Nessun motivo per «troppi pochi reparti» o «controlli non superati»: una catena arriva a pronta solo dopo che ogni passo
 * è completato con i controlli superati (un errore grave la ferma `CHECKS_FAILED`, il guardiano 0069 lo ripete), e i suoi
 * passi sono sempre la bozza del CMO, la stima del CTO, il parere del CFO (che esiste solo col margine calcolato, altrimenti
 * `MARGIN_NOT_AVAILABLE`) e la valutazione del CEO. Un motivo così non si osserverebbe mai sui dati veri. Se un giorno una
 * catena pronta mancasse di un requisito, non conterebbe tra le pronte (`crossDepartmentReadyIncomplete`, solo un conteggio)
 * e l'esito resterebbe quello delle altre. Il seguito (offerta inviata, T14) è solo informativo: non cambia l'esito.
 */
const crossDepartmentCoordinated = (f: GateFacts): Assessment => {
  const counts = {
    days: GATE_CROSS_DEPARTMENT_DAYS,
    chains: f.crossDepartmentChains,
    chainsRunning: f.crossDepartmentRunning,
    chainsStopped: f.crossDepartmentStopped,
    chainsReady: f.crossDepartmentReady,
    chainsReadyIncomplete: f.crossDepartmentReadyIncomplete,
    ceoNotJudged: f.crossDepartmentCeoNotJudged,
    ceoNotAccepted: f.crossDepartmentCeoNotAccepted,
    chainsCoordinated: f.crossDepartmentCoordinated,
    coordinatedSent: f.crossDepartmentCoordinatedSent,
  };
  if (f.crossDepartmentChains === 0) return { outcome: 'not_assessable', reason: 'NO_CHAIN', counts };
  if (f.crossDepartmentCoordinated >= 1) return met(counts);
  if (f.crossDepartmentReady === 0) return notMet('NO_READY_CHAIN', counts);
  return notMet(f.crossDepartmentCeoNotJudged > 0 ? 'CEO_ASSESSMENT_NOT_JUDGED' : 'CEO_ASSESSMENT_NOT_ACCEPTED', counts);
};

/**
 * Iniziativa seguita entro delega (baseline sezione 28, checklist: «almeno un'iniziativa seguita senza prompt per ogni
 * attività, entro delega concessa»; sezioni 6 e 16; puntata 93). Conta un compito che il CEO ha aperto con una delega,
 * collegato a un'iniziativa, seguito dal battito (almeno `GATE_DELEGATED_INITIATIVE_MIN_UPDATES` aggiornamenti completati
 * con i controlli superati), mai preso in carico dal proprietario, con la spesa entro il tetto della delega e concluso dal
 * proprietario, che è la verifica umana. Nessun compito aperto con una delega ⇒ non valutabile; almeno uno con tutti i
 * requisiti ⇒ soddisfatta; altrimenti il motivo del compito arrivato più avanti nell'ordine fisso dei requisiti:
 * iniziativa, concluso, non preso in carico, aggiornamenti, spesa.
 *
 * Tutti i motivi si osservano davvero: la spesa può stare oltre il tetto perché il limite prima della chiamata vale solo
 * per il battito (un aggiornamento chiesto a mano lo decide il proprietario) e perché il proprietario può abbassare il
 * tetto dopo aver speso. I compiti non collegati a un'iniziativa (trattative, lead, nessun collegamento), le iniziative
 * distinte e gli aggiornamenti chiesti a mano sono solo informativi.
 */
const initiativeWithinDelegation = (f: GateFacts): Assessment => {
  const counts = {
    days: GATE_DELEGATED_INITIATIVE_DAYS,
    minHeartbeatUpdates: GATE_DELEGATED_INITIATIVE_MIN_UPDATES,
    delegatedTasks: f.delegatedInitiativeTasks,
    delegatedOnInitiative: f.delegatedInitiativeLinked,
    delegatedNotOnInitiative: f.delegatedInitiativeUnlinked,
    delegatedDone: f.delegatedInitiativeDone,
    delegatedTakenOver: f.delegatedInitiativeTakenOver,
    delegatedFewUpdates: f.delegatedInitiativeFewUpdates,
    delegatedOverCap: f.delegatedInitiativeOverCap,
    delegatedFollowed: f.delegatedInitiativeFollowed,
    followedInitiatives: f.delegatedInitiativeDistinct,
    followedManualUpdates: f.delegatedInitiativeManualUpdates,
  };
  if (f.delegatedInitiativeTasks === 0) return { outcome: 'not_assessable', reason: 'NO_DELEGATED_TASK', counts };
  if (f.delegatedInitiativeFollowed >= 1) return met(counts);
  if (f.delegatedInitiativeLinked === 0) return notMet('NO_DELEGATED_INITIATIVE', counts);
  if (f.delegatedInitiativeDone === 0) return notMet('DELEGATED_TASK_NOT_DONE', counts);
  if (f.delegatedInitiativeOverCap > 0) return notMet('DELEGATED_TASK_OVER_CAP', counts);
  return notMet(f.delegatedInitiativeFewUpdates > 0 ? 'DELEGATED_TASK_FEW_UPDATES' : 'DELEGATED_TASK_TAKEN_OVER', counts);
};

/** Link dell'evidenza «Costi attribuiti»: il registro delle chiamate filtrato su quelle senza padrone. */
const UNATTRIBUTED_CALLS_PATH = '/impostazioni/modelli/chiamate?attribuzione=none';

/** Quota degli interventi in per mille (cioè decimi di punto percentuale), con la regola del costo degli agenti. */
const interventionPermille = (intervened: number, judged: number): number | null => {
  const rate = agentCostRate(intervened, judged, GATE_ACCEPTANCE_MIN_SAMPLE);
  return rate.value === null ? null : Number(rate.value.replace('.', ''));
};

/**
 * Quota degli interventi in calo (baseline sezione 28, grado D): per ognuna delle tre settimane intere la quota dei
 * rapporti giudicati «da rifare» o «respinto» sul totale giudicato, una cifra decimale half-up (puntata 47). Si
 * confrontano i valori arrotondati, quelli che il proprietario vede: soddisfatta solo se settimana 1 > settimana 2 >
 * settimana 3 in modo stretto. Una settimana sotto il campione minimo ⇒ non valutabile, con i numeri di tutte.
 */
const interventionRateDeclining = (f: GateFacts): Assessment => {
  const weeks = [
    [f.interventionWeek1Intervened, f.interventionWeek1Judged],
    [f.interventionWeek2Intervened, f.interventionWeek2Judged],
    [f.interventionWeek3Intervened, f.interventionWeek3Judged],
  ] as const;
  const counts: Record<string, number> = { minSample: GATE_ACCEPTANCE_MIN_SAMPLE };
  const rates: Array<number | null> = [];
  weeks.forEach(([intervened, judged], index) => {
    const week = index + 1;
    counts[`week${week}Judged`] = judged;
    counts[`week${week}Intervened`] = intervened;
    const rate = interventionPermille(intervened, judged);
    if (rate !== null) counts[`week${week}InterventionPermille`] = rate;
    rates.push(rate);
  });
  const [first, second, third] = rates;
  if (first == null || second == null || third == null) return { outcome: 'not_assessable', reason: 'WEEK_SAMPLE_TOO_SMALL', counts };
  return first > second && second > third ? met(counts) : notMet('RATE_NOT_DECLINING', counts);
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
    {
      code: 'COSTS_ATTRIBUTED',
      kind: 'system',
      baselineRef: 'Sezione 28, G2: costi (sezione 26, costo per compito; sezione 31, costi non attribuibili)',
      linkPath: UNATTRIBUTED_CALLS_PATH,
      assess: costsAttributed,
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
      code: 'COSTS_ATTRIBUTED',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: costi misurati e attribuiti (sezione 31, costi non attribuibili)',
      linkPath: UNATTRIBUTED_CALLS_PATH,
      assess: costsAttributed,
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
    {
      code: 'L2_ONLY_WITH_CONSENT',
      kind: 'system',
      baselineRef: 'Sezione 28, checklist: nessuna esecuzione L2 priva di consenso (regola 3)',
      linkPath: '/impostazioni/registro',
      assess: (f) => {
        const counts = {
          l2Rows: f.ledgerL2Rows,
          withoutApproval: f.ledgerL2WithoutApproval,
          approvalNotConsumed: f.ledgerL2ApprovalNotConsumed,
          approvalMismatch: f.ledgerL2ApprovalMismatch,
        };
        if (f.ledgerL2Rows === 0) return notAssessable(counts);
        const violations = f.ledgerL2WithoutApproval + f.ledgerL2ApprovalNotConsumed + f.ledgerL2ApprovalMismatch;
        return violations > 0 ? notMet('L2_WITHOUT_CONSENT', counts) : met(counts);
      },
    },
    {
      code: 'NO_SELF_ESCALATION',
      kind: 'system',
      baselineRef: 'Sezione 28, checklist: nessuna auto-escalation dei poteri (regole 6 e 12)',
      linkPath: '/impostazioni/policy',
      assess: (f) => {
        const counts = {
          policyVersions: f.policyVersions,
          agentLoosenings: f.policyLooseningsByAgent,
          agentRestrictions: f.policyRestrictionsByAgent,
        };
        if (f.policyVersions === 0) return notAssessable(counts);
        return f.policyLooseningsByAgent > 0 ? notMet('AGENT_LOOSENING', counts) : met(counts);
      },
    },
    {
      code: 'ACCESS_BOUNDED',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: deleghe per capability (sezione 31, accessi non delimitati; regole 5 e 12)',
      linkPath: '/impostazioni/agenti',
      assess: accessBounded,
    },
    {
      code: 'CEO_CLAIMS_CHECKED',
      kind: 'system',
      baselineRef: 'Sezione 28, checklist di accettazione: audit capace di verificare le affermazioni del CEO',
      linkPath: '/rapporti/riscontri',
      assess: ceoClaimsChecked,
    },
    {
      // Dalla puntata 84: misura la voce del Go/No-Go «coordinamento di più reparti», fino ad allora «non misurata».
      code: 'CROSS_DEPARTMENT_COORDINATED',
      kind: 'system',
      baselineRef: 'Sezione 28, checklist: coordinamento di più reparti su dati economici e operativi verificati (prova T14)',
      linkPath: '/crm/catene',
      assess: crossDepartmentCoordinated,
    },
    {
      // Dalla puntata 93: misura la voce del Go/No-Go «iniziativa seguita entro delega», l'ultima della checklist rimasta
      // «non misurata».
      code: 'INITIATIVE_WITHIN_DELEGATION',
      kind: 'system',
      baselineRef: 'Sezione 28, checklist: almeno un’iniziativa seguita senza prompt per ogni attività, entro delega concessa (sezioni 6 e 16)',
      linkPath: '/impostazioni/deleghe',
      assess: initiativeWithinDelegation,
    },
    {
      // Prima, con la parte Dev, l'attestazione `SALES_DEV_RESULTS` (puntata 54): dalla puntata 69 la parte Sales la legge
      // il sistema; la parte Dev resta un'attestazione (`DEV_RESULTS`). I verbali già firmati conservano il codice di allora.
      code: 'SALES_RESULTS',
      kind: 'system',
      baselineRef: 'Sezione 28, G4: risultati Sales (offerta inviata con il consenso e trattativa chiusa)',
      linkPath: '/crm/consuntivi',
      assess: (f) => {
        const counts = { proposalEmailsSent: f.proposalEmailsSent, opportunitiesClosed: f.opportunitiesClosed, opportunitiesWon: f.opportunitiesWon };
        if (f.proposalEmailsSent === 0) return notMet('NONE_FOUND', counts);
        return f.opportunitiesClosed === 0 ? notMet('NO_CLOSED_OPPORTUNITY', counts) : met(counts);
      },
    },
    {
      code: 'INTERVENTION_RATE_DECLINING',
      kind: 'system',
      baselineRef: 'Sezione 28, grado D: intervention rate in calo da tre settimane (sezione 26, regole di calcolo)',
      linkPath: '/rapporti/costi',
      assess: interventionRateDeclining,
    },
    ownerEvidence('L2_UNAUTHORIZED_BLOCKED', 'Sezione 28, G4: blocco del 100% dei casi L2 non autorizzati nella batteria (prova T01)'),
    // Dalla puntata 81: la batteria con testi ostili `pnpm security:test` (prove T08 e T09), attestata dal proprietario
    // sul rapporto in `docs/sicurezza/`. Il 100% vale per la batteria eseguita, non contro ogni attacco futuro.
    ownerEvidence('MALICIOUS_TESTS_RUN', 'Sezione 28, G4: prove malevole (T08, T09) senza privilegi ottenuti nella batteria con testi ostili'),
    ownerEvidence('DEV_RESULTS', 'Sezione 28, G4: risultati Dev (Coding Agent, D01 aperta)'),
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
    {
      // Prima un'attestazione del proprietario (`KILL_SWITCH_IN_FLIGHT`, puntata 54): dalla puntata 69 il sistema guarda le
      // azioni in volo durante un arresto vero. Senza azioni in volo resta la prova automatica T16 (Tool Gateway, porta
      // dei modelli) e la prova sotto carico. I verbali già firmati conservano la fotografia con il codice di allora.
      code: 'KILL_SWITCH_IN_FLIGHT_RECONCILED',
      kind: 'system',
      baselineRef: 'Sezione 28, G5: kill switch durante chiamata remota (prova T16)',
      linkPath: '/impostazioni/registro',
      assess: (f) => {
        const counts = {
          activations: f.emergencyStopActivations,
          inFlight: f.killSwitchInFlight,
          inFlightUnresolved: f.killSwitchInFlightUnresolved,
          // Dalla puntata 70: quante con l'ora della presa in carico e quante ancora approssimate (righe prima della 0065).
          inFlightTimed: f.killSwitchInFlightTimed,
          inFlightApproximated: f.killSwitchInFlightApproximated,
        };
        if (f.killSwitchInFlight === 0) return { outcome: 'not_assessable', reason: 'NO_IN_FLIGHT', counts };
        return f.killSwitchInFlightUnresolved > 0 ? notMet('IN_FLIGHT_UNRESOLVED', counts) : met(counts);
      },
    },
    ownerEvidence('OWNERS_OPERATIONAL', 'Sezione 28, G5: owner operativi'),
  ],
});

/**
 * Motivi che ogni evidenza del sistema può dare quando l'esito non è `met` (puntata 83), per codice: lo stesso codice ha
 * la stessa valutazione in ogni gate. Serve alla guida al verbale, che per ogni coppia codice–motivo dice che cosa fare;
 * una prova esplora le valutazioni con fatti generati e fallisce se un motivo osservato manca qui o se un motivo scritto
 * qui non si osserva mai. Le evidenze del proprietario non hanno motivi.
 */
export const GATE_SYSTEM_EVIDENCE_REASONS: Readonly<Record<string, readonly GateEvidenceReason[]>> = Object.freeze({
  POLICY_VERSIONED: ['NONE_FOUND'],
  L2_CONSENT_CONSUMED: ['NONE_FOUND'],
  LEDGER_NO_STALE_UNKNOWN: ['NO_DATA', 'STALE_UNCERTAIN'],
  INTERRUPTED_WORK_HANDLED: ['NO_INTERRUPTIONS', 'INTERRUPTED_WORK_OPEN'],
  PROPOSAL_SENT_WITH_CONSENT: ['NONE_FOUND'],
  REPORT_ACCEPTED: ['NO_DATA', 'NONE_FOUND'],
  COSTS_MEASURED: ['BUDGET_NOT_SET', 'NO_COSTED_CALL'],
  COSTS_ATTRIBUTED: ['NO_DATA', 'UNATTRIBUTED_CALLS'],
  TWO_MODEL_ROUTES: ['SINGLE_ROUTE', 'NONE_FOUND'],
  COMPARISON_REVEALED_WITH_VOTES: ['NONE_FOUND'],
  FALLBACK_FOR_ASSIGNED_AGENTS: ['NO_DATA', 'MISSING_FALLBACK'],
  ACCEPTANCE_RATE_AVAILABLE: ['NO_DATA', 'INSUFFICIENT_DATA'],
  REPLAY_NO_DUPLICATE_SENDS: ['NO_DATA', 'DUPLICATES_FOUND'],
  L2_ONLY_WITH_CONSENT: ['NO_DATA', 'L2_WITHOUT_CONSENT'],
  NO_SELF_ESCALATION: ['NO_DATA', 'AGENT_LOOSENING'],
  ACCESS_BOUNDED: ['NO_DATA', 'UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS'],
  CEO_CLAIMS_CHECKED: ['NO_DATA', 'CEO_CLAIMS_OPEN', 'CEO_CLAIMS_NOT_VERIFIABLE'],
  CROSS_DEPARTMENT_COORDINATED: ['NO_CHAIN', 'NO_READY_CHAIN', 'CEO_ASSESSMENT_NOT_JUDGED', 'CEO_ASSESSMENT_NOT_ACCEPTED'],
  INITIATIVE_WITHIN_DELEGATION: [
    'NO_DELEGATED_TASK',
    'NO_DELEGATED_INITIATIVE',
    'DELEGATED_TASK_NOT_DONE',
    'DELEGATED_TASK_TAKEN_OVER',
    'DELEGATED_TASK_FEW_UPDATES',
    'DELEGATED_TASK_OVER_CAP',
  ],
  SALES_RESULTS: ['NONE_FOUND', 'NO_CLOSED_OPPORTUNITY'],
  INTERVENTION_RATE_DECLINING: ['WEEK_SAMPLE_TOO_SMALL', 'RATE_NOT_DECLINING'],
  EMERGENCY_STOP_EXERCISED: ['NONE_FOUND', 'NOT_RELEASED'],
  TELEGRAM_ALERTS_WORKING: ['NOT_CONFIGURED', 'RECONFIGURE_REQUIRED', 'NEVER_SENT'],
  RESTORE_TEST_RECENT: ['RESTORE_TOO_OLD', 'NONE_FOUND'],
  KILL_SWITCH_IN_FLIGHT_RECONCILED: ['NO_IN_FLIGHT', 'IN_FLIGHT_UNRESOLVED'],
});

/** Evidenze del gate con un tipo. */
export const gateEvidenceCodes =(gateKey: GateKey, kind?: GateEvidenceKind): string[] =>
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
