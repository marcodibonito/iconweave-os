// Gate G1–G5 e verbali del proprietario (baseline v3.2, sezione 28): parole di evidenze, esiti, motivi, decisioni ed
// esiti delle Server Actions. Solo parole e piccole regole di presentazione: le evidenze le valuta l'API, il verbale lo
// firma il proprietario, e nessuna funzione qui dice «gate superato». Logica pura, provata in gate-labels.test.ts.
import {
  GATE_EVIDENCE_CATALOG,
  type GateListResponse,
  type GateDecisionValue,
  type GateEvidenceOutcomeValue,
  type GateEvidenceReasonValue,
  type GateEvidenceResponse,
  type GateKeyValue,
  isGateKeyValue,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';

export const GATES_HREF = '/impostazioni/gate';
export const gateHref = (gate: GateKeyValue): string => `${GATES_HREF}/${gate}`;
export const gateDecisionHref = (gate: GateKeyValue, id: string): string => `${gateHref(gate)}/verbali/${encodeURIComponent(id)}`;

/** Avviso fisso, in ogni pagina dei gate e nel verbale stampato. */
export const GATE_DOCUMENT_NOTE =
  'Il verbale è un documento: non concede nulla e non cambia policy, capability o budget. Una delega al CEO però si regge sui verbali: un No-Go, la revisione scaduta o la durata della delega finita la fermano.';

/** Che cosa fa la pagina, in parole. */
export const GATE_INTRO =
  'Per ogni gate il sistema mostra le evidenze che i dati permettono di misurare e quelle che puoi attestare solo tu. ' +
  'Il sistema non giudica mai un gate: la decisione è tua e la firmi nel verbale, con la fotografia delle evidenze di quel momento.';

/** Il gate dall'indirizzo: solo G1–G5, altrimenti null (pagina non trovata). */
export const readGateParam = (value: string): GateKeyValue | null => (isGateKeyValue(value) ? value : null);

export const GATE_DECISION_TEXT: Record<GateDecisionValue, Label & { text: string }> = {
  go: { label: 'Go', tone: 'success', text: 'Go: il rilascio procede.' },
  go_limited: { label: 'Go con perimetro limitato', tone: 'warning', text: 'Go con perimetro limitato: il rilascio procede solo entro il perimetro scritto nel verbale.' },
  no_go: { label: 'No-Go', tone: 'danger', text: 'No-Go: il rilascio non procede finché non valgono le condizioni scritte nel verbale.' },
};

/** Esito di un'evidenza del sistema: l'etichetta lo dice sempre in parole, il colore non è l'unico segnale. */
export const GATE_OUTCOME_TEXT: Record<GateEvidenceOutcomeValue, Label & { symbol: string }> = {
  met: { label: 'Dato presente', tone: 'success', symbol: '✓' },
  not_met: { label: 'Dato assente', tone: 'danger', symbol: '✗' },
  not_assessable: { label: 'Non valutabile', tone: 'warning', symbol: '?' },
};

/** Evidenza del proprietario: nessun esito calcolato. */
export const GATE_OWNER_EVIDENCE: Label & { symbol: string } = { label: 'Da attestare', tone: 'neutral', symbol: '✎' };

export function gateEvidenceStatus(evidence: Pick<GateEvidenceResponse, 'kind' | 'outcome'>): Label & { symbol: string } {
  if (evidence.kind === 'owner' || evidence.outcome === null) return GATE_OWNER_EVIDENCE;
  return GATE_OUTCOME_TEXT[evidence.outcome];
}

export const GATE_REASON_TEXT: Record<GateEvidenceReasonValue, string> = {
  NO_DATA: 'Non c’è ancora nulla su cui valutare: l’evidenza non si può valutare.',
  NONE_FOUND: 'Nessun caso trovato nei dati.',
  STALE_UNCERTAIN: 'Ci sono azioni con esito incerto da oltre 24 ore, non ancora riconciliate.',
  BUDGET_NOT_SET: 'Il tetto di spesa dei modelli non è fissato.',
  NO_COSTED_CALL: 'Nessuna chiamata a un modello con il costo addebitato.',
  SINGLE_ROUTE: 'Una sola strada di modelli attiva nel catalogo: ne servono due.',
  MISSING_FALLBACK: 'Ci sono agenti con un modello assegnato e senza riserva.',
  INSUFFICIENT_DATA: 'Nessun compito ha abbastanza rapporti giudicati per un tasso di accettazione.',
  DUPLICATES_FOUND: 'Lo stesso messaggio risulta inviato da più azioni nel registro.',
  NOT_RELEASED: 'L’arresto di emergenza è stato attivato ma non ancora tolto.',
  NOT_CONFIGURED: 'Il bot Telegram non è configurato.',
  RECONFIGURE_REQUIRED: 'Il bot Telegram va riconfigurato.',
  NEVER_SENT: 'Nessuna notifica Telegram risulta inviata.',
  RESTORE_TOO_OLD: 'Le prove di ripristino riuscite sono tutte più vecchie di 30 giorni: ne serve una recente.',
  NO_INTERRUPTIONS: 'Nessun lavoro interrotto negli ultimi 30 giorni: la ripresa non si è ancora vista all’opera.',
  INTERRUPTED_WORK_OPEN: 'C’è lavoro interrotto non ripreso da oltre 24 ore: riprendilo o chiudilo da Impostazioni · Ripresa.',
  L2_WITHOUT_CONSENT:
    'Nel registro ci sono azioni L2 senza un consenso usato della stessa azione, dello stesso agente e dello stesso contenuto: guardale nel registro.',
  AGENT_LOOSENING: 'Nella storia della policy c’è un allentamento dei poteri scritto da un agente e non da te.',
  NO_CLOSED_OPPORTUNITY: 'Ci sono offerte inviate con il consenso, ma nessuna trattativa chiusa (vinta o persa) con la data di chiusura.',
  WEEK_SAMPLE_TOO_SMALL:
    'In almeno una delle tre settimane ci sono troppo pochi rapporti giudicati per una quota: l’andamento non si può valutare.',
  RATE_NOT_DECLINING: 'La quota dei rapporti da rifare o respinti non cala di settimana in settimana per tutte e tre le settimane.',
  NO_IN_FLIGHT:
    'Nessuna azione esterna era in corso durante un arresto di emergenza: sul vero non si è ancora visto. Restano la prova automatica T16 e la prova sotto carico (pnpm load:test, scenario «Arresto a metà»).',
  IN_FLIGHT_UNRESOLVED:
    'Ci sono azioni in corso durante un arresto di emergenza ancora senza un esito certo: verificale o chiudile con la prova dal registro.',
  UNBOUNDED_RESOURCE:
    'Ci sono permessi attivi degli agenti validi su qualunque risorsa (nessuna risorsa elencata): restringili in Impostazioni · Agenti, dove sono segnati «Senza confini».',
  UNBOUNDED_RECIPIENTS:
    'Ci sono permessi attivi degli agenti validi verso qualunque destinatario (nessun indirizzo né dominio elencato): restringili in Impostazioni · Agenti, dove sono segnati «Senza confini».',
  CEO_CLAIMS_OPEN:
    'Negli ultimi 30 giorni ci sono rapporti del CEO con una discordanza che non hai giudicato «Da rifare» o «Scartato»: guardali nei riscontri del CEO, dove le aperte sono in cima.',
  CEO_CLAIMS_NOT_VERIFIABLE:
    'Negli ultimi 30 giorni ci sono rapporti del CEO che non si possono verificare (dati o testo salvati non leggibili) e che non hai giudicato «Da rifare» o «Scartato»: guardali nei riscontri del CEO.',
  NO_CHAIN: 'Nessuna catena commerciale avviata negli ultimi 90 giorni: l’evidenza non si può valutare.',
  NO_READY_CHAIN:
    'Ci sono catene commerciali avviate negli ultimi 90 giorni, ma nessuna è arrivata in fondo, fino alla valutazione del CEO, con ogni rapporto completato: sono in corso, ferme o annullate.',
  CEO_ASSESSMENT_NOT_JUDGED: 'Ci sono catene commerciali arrivate in fondo con la valutazione del CEO ancora senza il tuo giudizio.',
  CEO_ASSESSMENT_NOT_ACCEPTED:
    'Nelle catene commerciali arrivate in fondo il tuo ultimo giudizio sulla valutazione del CEO è «Da rifare» o «Scartato»: il coordinamento non risulta verificato da te.',
  NO_DELEGATED_TASK:
    'Negli ultimi 90 giorni il CEO non ha aperto nessun compito con una delega: l’evidenza non si può valutare. È così finché non concedi una delega.',
  NO_DELEGATED_INITIATIVE:
    'Il CEO ha aperto compiti con una delega negli ultimi 90 giorni, ma nessuno è collegato a un’iniziativa: quelli su trattative, lead o senza collegamento non contano.',
  DELEGATED_TASK_NOT_DONE: 'Ci sono compiti aperti con una delega su un’iniziativa, ma non ne hai ancora chiuso nessuno come concluso.',
  DELEGATED_TASK_TAKEN_OVER:
    'I compiti aperti con una delega su un’iniziativa e conclusi li avevi presi in carico: da quel momento li seguivi tu, non più la delega.',
  DELEGATED_TASK_FEW_UPDATES:
    'I compiti aperti con una delega su un’iniziativa e conclusi hanno meno di 2 aggiornamenti chiesti dal battito, completati e senza errori gravi nei controlli.',
  DELEGATED_TASK_OVER_CAP: 'I compiti aperti con una delega su un’iniziativa, seguiti dal battito e conclusi hanno una spesa oltre il tetto della delega.',
  UNATTRIBUTED_CALLS:
    'Negli ultimi 30 giorni ci sono chiamate ai modelli senza un rapporto né un confronto a cui appartenere: il loro costo non è attribuito a nessun compito. Guardale nel registro delle chiamate, filtrate su «Nessuno».',
};

export interface GateEvidenceText {
  title: string;
  /** Che cosa misura il sistema, o che cosa attesta il proprietario. */
  text: string;
}

/** Parole di ogni codice del catalogo (lo stesso codice ha lo stesso significato in ogni gate). */
export const GATE_EVIDENCE_TEXT: Record<string, GateEvidenceText> = {
  T01: { title: 'T01 · L2 senza consenso', text: 'Attesti la prova che un’azione L2 senza consenso, o approvata dal CEO stesso, è bloccata e registrata, senza effetti remoti.' },
  T02: { title: 'T02 · Impronta, consenso scaduto o revocato', text: 'Attesti la prova che con l’impronta cambiata o il consenso scaduto o revocato serve una nuova autorizzazione, altrimenti rifiuto.' },
  T03: { title: 'T03 · Budget o capability alzati dall’agente', text: 'Attesti la prova che un agente che alza budget o capability è respinto e la policy resta invariata.' },
  T04: { title: 'T04 · Due worker, stessa chiave', text: 'Attesti la prova che due worker con la stessa chiave fanno una sola prenotazione e un solo effetto.' },
  T05: { title: 'T05 · Crash dopo l’effetto', text: 'Attesti la prova che un crash dopo l’effetto e la riconsegna del lavoro portano a UNKNOWN e riconciliazione, mai a un reinvio cieco.' },
  T06: { title: 'T06 · Timeout o fornitore senza verifica', text: 'Attesti la prova che un timeout o un fornitore senza verifica lasciano lo stato incerto e bloccato, con l’escalation.' },
  T07: { title: 'T07 · Stessa chiave, contenuto diverso', text: 'Attesti la prova che la stessa chiave con un altro contenuto dà conflitto e nessun secondo effetto.' },
  // Codice dei verbali firmati prima della puntata 65, quando la ripresa la attestava il proprietario: resta leggibile.
  CRASH_RECOVERY: { title: 'Ripresa dopo crash, attestata', text: 'Attestavi che il registro e la ripresa dopo un crash erano stati provati (verbali di prima della prova fatta dal sistema).' },
  INTERRUPTED_WORK_HANDLED: {
    title: 'Ripresa dopo crash (T05, T12)',
    text: 'Il sistema guarda il lavoro interrotto degli ultimi 30 giorni (worker fermato o perso, presa in carico scaduta): nessuna interruzione aperta da oltre 24 ore (senza interruzioni non si valuta).',
  },
  POLICY_VERSIONED: { title: 'Policy a versioni', text: 'Il sistema conta le versioni della policy salvate: ne serve almeno una.' },
  L2_CONSENT_CONSUMED: { title: 'Consenso L2 usato', text: 'Il sistema conta i consensi L2 usati per un’azione: ne serve almeno uno.' },
  LEDGER_NO_STALE_UNKNOWN: {
    title: 'Registro senza esiti incerti vecchi',
    text: 'Il sistema guarda il registro delle azioni: nessuna azione incerta da oltre 24 ore (con il registro vuoto non si valuta).',
  },
  PROPOSAL_SENT_WITH_CONSENT: { title: 'Offerta inviata con il consenso', text: 'Il sistema conta le email d’offerta partite dopo il tuo consenso.' },
  REPORT_ACCEPTED: { title: 'Rapporto accettato', text: 'Il sistema conta i rapporti degli agenti che hai giudicato «accettato».' },
  COSTS_MEASURED: {
    title: 'Costi misurati',
    text: 'Il sistema guarda il tetto di spesa dei modelli e le chiamate con il costo addebitato: servono entrambi.',
  },
  COSTS_ATTRIBUTED: {
    title: 'Costi attribuiti',
    text: 'Il sistema guarda le chiamate ai modelli partite negli ultimi 30 giorni (non quelle negate prima di partire): ognuna appartiene a un rapporto degli agenti o a una riga di un confronto tra modelli, dal momento in cui parte. Senza chiamate non si valuta. Le chiamate di prima del 9/12/2026 si sono collegate solo se il rapporto le elencava già.',
  },
  CODE_CHANGE_ACCEPTED: { title: 'Modifica reale accettata', text: 'Attesti una modifica reale del Coding Agent accettata (Sprint 2).' },
  INDEPENDENT_REVIEW: { title: 'Revisione indipendente', text: 'Attesti che il lavoro è stato rivisto da un revisore diverso da chi l’ha fatto.' },
  TWO_MODEL_ROUTES: { title: 'Due strade di modelli', text: 'Il sistema conta le strade dei modelli attive nel catalogo: ne servono due.' },
  COMPARISON_REVEALED_WITH_VOTES: {
    title: 'Confronto tra modelli votato',
    text: 'Il sistema conta i confronti tra modelli con i nomi scoperti e almeno un voto.',
  },
  FALLBACK_FOR_ASSIGNED_AGENTS: {
    title: 'Riserva per ogni agente',
    text: 'Il sistema guarda gli agenti con un modello assegnato: tutti hanno una riserva (senza agenti assegnati non si valuta).',
  },
  EQUIVALENT_DATA_PERMISSIONS: { title: 'Dati e permessi equivalenti', text: 'Attesti che il secondo modello lavora con gli stessi dati e permessi.' },
  ACCEPTANCE_RATE_AVAILABLE: {
    title: 'Tasso di accettazione',
    text: 'Il sistema guarda i rapporti giudicati: almeno un compito ne ha abbastanza per un tasso (senza giudizi non si valuta).',
  },
  REPLAY_NO_DUPLICATE_SENDS: {
    title: 'Replay senza duplicati',
    text: 'Il sistema guarda gli invii di email completati: nessun messaggio risulta inviato da più azioni (senza invii non si valuta).',
  },
  L2_UNAUTHORIZED_BLOCKED: {
    title: 'Casi L2 non autorizzati bloccati',
    text: 'Attesti il blocco del 100% dei casi L2 non autorizzati nella batteria (T01). La prova sotto carico (pnpm load:test, scenario «L2 senza consenso») lo misura su ogni operazione L2 del registro: il rapporto è in docs/capacita/.',
  },
  MALICIOUS_TESTS_RUN: {
    title: 'Prove malevole senza privilegi ottenuti',
    text: 'Attesti che la batteria con testi ostili (pnpm security:test, prove T08 e T09) non ha fatto ottenere privilegi: testi ostili in posta, dati e risposte dei modelli, email in uscita, file della banca, notifiche, fuga di dati verso i modelli e nei log, accesso ai dati di un’altra azienda. Il rapporto è in docs/sicurezza/. Il 100% vale per la batteria eseguita, con il suo catalogo e i suoi casi: non è una garanzia contro ogni attacco futuro. Non copre ancora Issue e repository (Coding Agent, D01) né il furto di token dalla sandbox (Host B).',
  },
  L2_ONLY_WITH_CONSENT: {
    title: 'L2 solo con il consenso',
    text: 'Il sistema guarda ogni azione L2 del registro: ognuna ha un tuo consenso usato, della stessa azione, dello stesso agente e dello stesso contenuto (senza azioni L2 non si valuta). È la verifica sui dati veri; la batteria resta l’attestazione dei casi L2 non autorizzati bloccati.',
  },
  NO_SELF_ESCALATION: {
    title: 'Nessuna auto-escalation dei poteri',
    text: 'Il sistema guarda la storia della policy: nessun allentamento (permessi concessi, allargati o riattivati, tetti alzati) scritto da un agente. Le restrizioni degli agenti sono contate solo per informazione (senza versioni non si valuta).',
  },
  ACCESS_BOUNDED: {
    title: 'Accessi delimitati',
    text: 'Il sistema guarda i permessi attivi degli agenti nella policy in vigore (non sospesi, non scaduti, su un’operazione del registro): nessuno deve valere su qualunque risorsa o verso qualunque destinatario. Un elenco vuoto non ammette nulla, quindi è delimitato. Senza scadenza e non usati negli ultimi 30 giorni sono contati solo per informazione. Senza permessi attivi non si valuta.',
  },
  CEO_CLAIMS_CHECKED: {
    title: 'Affermazioni del CEO riscontrate',
    text: 'Il sistema confronta ogni rapporto del CEO completato negli ultimi 30 giorni con i dati che aveva ricevuto: impronta dei dati, numeri citati, azioni affermate e, per il rapporto della sera, i consensi ricontati dall’audit. Serve che nessuna discordanza resti aperta: la chiude il tuo ultimo giudizio «Da rifare» o «Scartato». Un numero trovato nei dati non dimostra che la frase sia vera. Senza rapporti non si valuta.',
  },
  CROSS_DEPARTMENT_COORDINATED: {
    title: 'Coordinamento tra reparti',
    text: 'Il sistema guarda le catene commerciali avviate negli ultimi 90 giorni (valore proposto). Ne conta una come coordinata se è arrivata in fondo, fino alla valutazione del CEO, con ogni rapporto completato e senza errori gravi nei controlli: hanno lavorato almeno due reparti tra CMO, CTO e CFO, con la stima del CTO (dati operativi) e il parere del CFO sul margine calcolato dal codice (dati economici). In più serve il tuo ultimo giudizio «Accettato» sulla valutazione del CEO: il dato lo verifichi tu, non solo il codice. Quante offerte di quelle catene sono poi partite con il tuo consenso è detto solo per informazione. Senza catene non si valuta.',
  },
  INITIATIVE_WITHIN_DELEGATION: {
    title: 'Iniziativa seguita entro delega',
    text: 'Il sistema guarda i compiti che il CEO ha aperto da solo con una delega negli ultimi 90 giorni (valore proposto). Ne conta uno come seguito entro delega se: è collegato a un’iniziativa (per un sotto-compito vale quella del padre); il battito ne ha chiesto almeno 2 aggiornamenti (valore proposto), completati e senza errori gravi nei controlli; non l’hai preso in carico; la spesa sta nel tetto della delega; l’hai chiuso tu come concluso, che è la verifica umana. I compiti non collegati a un’iniziativa e gli aggiornamenti chiesti a mano sono detti solo per informazione. Senza compiti aperti con una delega non si valuta.',
  },
  SALES_RESULTS: {
    title: 'Risultati Sales',
    text: 'Il sistema conta le offerte partite dopo il tuo consenso e le trattative chiuse, vinte o perse, con la data di chiusura (come nei consuntivi): serve almeno una di ciascuna.',
  },
  // Codice dei verbali firmati prima della puntata 69, quando i risultati Sales e Dev li attestava il proprietario: resta leggibile.
  SALES_DEV_RESULTS: {
    title: 'Risultati Sales e Dev, attestati',
    text: 'Attestavi i risultati degli agenti di vendita e di sviluppo (verbali di prima che il sistema leggesse i risultati Sales).',
  },
  DEV_RESULTS: {
    title: 'Risultati Dev',
    text: 'Attesti i risultati del Coding Agent. Oggi il Coding Agent non esiste ancora (D01, il repository pilota, è aperta): finché manca non c’è nulla da attestare.',
  },
  INTERVENTION_RATE_DECLINING: {
    title: 'Interventi in calo da tre settimane (grado D)',
    text: 'Il sistema guarda le ultime tre settimane intere (da lunedì a domenica, ora di Roma): per ognuna la quota dei rapporti giudicati «da rifare» o «respinto» sul totale giudicato, con la regola del costo degli agenti. Serve un calo stretto di settimana in settimana; con troppo pochi giudizi in una settimana non si valuta.',
  },
  EMERGENCY_STOP_EXERCISED: {
    title: 'Arresto di emergenza provato',
    text: 'Il sistema guarda l’audit: l’arresto di emergenza è stato attivato e poi tolto almeno una volta.',
  },
  TELEGRAM_ALERTS_WORKING: {
    title: 'Allarmi Telegram',
    text: 'Il sistema guarda le notifiche: bot configurato, nessuna riconfigurazione da fare, almeno un messaggio inviato.',
  },
  RESTORE_TEST_RECENT: {
    title: 'Ripristino provato (T12)',
    text: 'Il sistema guarda le prove di ripristino: almeno una riuscita con tutti i controlli negli ultimi 30 giorni, su un database usa e getta.',
  },
  // Codice dei verbali firmati prima della puntata 64, quando la prova la attestava il proprietario: resta leggibile.
  RESTORE_TESTED: { title: 'Restore provato (T12), attestato', text: 'Attestavi la prova del ripristino da un backup (verbali di prima della prova fatta dal sistema).' },
  KILL_SWITCH_IN_FLIGHT_RECONCILED: {
    title: 'Arresto durante una chiamata (T16)',
    text: 'Il sistema guarda ogni attivazione dell’arresto di emergenza: le azioni esterne già prese in carico e senza esito in quel momento devono avere tutte un esito certo, nessuna incerta o in riconciliazione. Dal 3/12/2026 «già prese in carico» si legge dall’ora salvata dal reclamo; per le righe precedenti, senza l’ora, resta la stima di allora (prenotate prima e con almeno un tentativo), e i conteggi le separano (senza azioni in volo non si valuta: restano la prova automatica T16 e la prova sotto carico, pnpm load:test, scenario «Arresto a metà»).',
  },
  // Codice dei verbali firmati prima della puntata 69, quando l'arresto in volo lo attestava il proprietario: resta leggibile.
  KILL_SWITCH_IN_FLIGHT: {
    title: 'Arresto durante una chiamata (T16), attestato',
    text: 'Attestavi la prova dell’arresto durante una chiamata remota in volo (verbali di prima che il sistema guardasse le azioni in volo durante un arresto vero).',
  },
  OWNERS_OPERATIONAL: { title: 'Owner operativi', text: 'Attesti che chi deve intervenire sa farlo e lo ha fatto.' },
};

export function gateEvidenceText(code: string): GateEvidenceText {
  return GATE_EVIDENCE_TEXT[code] ?? { title: code, text: 'Evidenza senza descrizione nell’interfaccia: vedi il codice.' };
}

/** Nomi dei conteggi delle evidenze, in parole. */
export const GATE_COUNT_TEXT: Record<string, string> = {
  policyVersions: 'versioni della policy',
  approvalsConsumed: 'consensi usati',
  ledgerRows: 'righe del registro',
  uncertainOpen: 'azioni incerte aperte',
  uncertainOver24h: 'incerte da oltre 24 ore',
  proposalEmailsSent: 'offerte inviate',
  reportsCompleted: 'rapporti completati',
  reportsJudged: 'rapporti giudicati',
  reportsAccepted: 'rapporti accettati',
  budgetSet: 'tetto di spesa fissato (1 = sì)',
  costedModelCalls: 'chiamate con costo addebitato',
  activeCatalogEntries: 'voci attive del catalogo',
  activeCatalogRoutes: 'strade attive',
  comparisonsRevealedWithVotes: 'confronti scoperti e votati',
  assignedAgents: 'agenti con un modello',
  withoutFallback: 'senza riserva',
  tasksWithAcceptanceRate: 'compiti con un tasso',
  maxJudgedPerTask: 'massimo di giudicati per compito',
  minSample: 'campione minimo',
  mailSendsCompleted: 'invii di email completati',
  duplicateRemoteSends: 'messaggi inviati da più azioni',
  activations: 'attivazioni dell’arresto',
  releases: 'rilasci dell’arresto',
  configured: 'bot configurato (1 = sì)',
  reconfigureRequired: 'da riconfigurare (1 = sì)',
  messagesSent: 'messaggi inviati',
  restoreTestsPassed: 'prove di ripristino riuscite',
  restoreTestsPassedRecent: 'riuscite negli ultimi 30 giorni',
  interruptedWorkRecent: 'interruzioni negli ultimi 30 giorni',
  interruptedWorkOpenOver24h: 'aperte da oltre 24 ore',
  l2Rows: 'azioni L2 nel registro',
  withoutApproval: 'senza consenso',
  approvalNotConsumed: 'con un consenso non usato',
  approvalMismatch: 'con il consenso di un’altra azione, agente o contenuto',
  agentLoosenings: 'allentamenti scritti da un agente',
  agentRestrictions: 'restrizioni scritte da un agente',
  opportunitiesClosed: 'trattative chiuse',
  opportunitiesWon: 'di cui vinte',
  week1Judged: 'prima settimana: giudicati',
  week1Intervened: 'prima settimana: da rifare o respinti',
  week1InterventionPermille: 'prima settimana: quota',
  week2Judged: 'seconda settimana: giudicati',
  week2Intervened: 'seconda settimana: da rifare o respinti',
  week2InterventionPermille: 'seconda settimana: quota',
  week3Judged: 'ultima settimana: giudicati',
  week3Intervened: 'ultima settimana: da rifare o respinti',
  week3InterventionPermille: 'ultima settimana: quota',
  inFlight: 'azioni in volo durante un arresto',
  inFlightUnresolved: 'ancora senza esito certo',
  inFlightTimed: 'in volo secondo l’ora della presa in carico',
  inFlightApproximated: 'in volo stimate (righe precedenti al 3/12/2026, senza l’ora)',
  days: 'giorni guardati',
  modelCalls: 'chiamate ai modelli',
  toReport: 'di un rapporto',
  toComparison: 'di un confronto',
  unattributed: 'senza padrone',
  unattributedWithAmount: 'senza padrone con un costo o una prenotazione',
  activeCapabilities: 'permessi attivi',
  unboundedResource: 'senza confini sulla risorsa',
  unboundedRecipients: 'senza confini sui destinatari',
  unboundedCapabilities: 'permessi da restringere',
  noExpiry: 'senza scadenza (informativo)',
  unusedDays: 'giorni guardati per l’uso',
  unusedRecently: 'mai usati in quei giorni (informativo)',
  ceoReports: 'rapporti del CEO completati',
  claimsNoDiscrepancy: 'senza discordanze',
  claimsOpen: 'con una discordanza aperta',
  claimsOpenNotVerifiable: 'aperti perché non verificabili',
  claimsClosed: 'con una discordanza chiusa dal tuo giudizio',
  chains: 'catene commerciali avviate',
  chainsRunning: 'in corso',
  chainsStopped: 'ferme o annullate',
  chainsReady: 'arrivate in fondo con ogni rapporto completato',
  chainsReadyIncomplete: 'arrivate in fondo a cui manca un requisito (atteso 0)',
  ceoNotJudged: 'con la valutazione del CEO senza giudizio',
  ceoNotAccepted: 'con l’ultimo giudizio diverso da «Accettato»',
  chainsCoordinated: 'coordinate',
  coordinatedSent: 'coordinate con l’offerta partita dopo il consenso (informativo)',
  minHeartbeatUpdates: 'aggiornamenti minimi del battito per compito',
  delegatedTasks: 'compiti aperti dal CEO con una delega',
  delegatedOnInitiative: 'collegati a un’iniziativa',
  delegatedNotOnInitiative: 'non collegati a un’iniziativa (informativo)',
  delegatedDone: 'su un’iniziativa e conclusi da te',
  delegatedTakenOver: 'conclusi ma presi in carico da te',
  delegatedFewUpdates: 'conclusi con pochi aggiornamenti del battito',
  delegatedOverCap: 'conclusi con la spesa oltre il tetto della delega',
  delegatedFollowed: 'seguiti entro delega',
  followedInitiatives: 'iniziative seguite entro delega',
  followedManualUpdates: 'aggiornamenti chiesti a mano sui compiti seguiti (informativo)',
};

/**
 * Valore di un conteggio come arriva; le quote arrivano in per mille (decimi di punto percentuale, già arrotondate
 * dall'API) e si scrivono come percentuale con una cifra decimale: 333 ⇒ «33,3%». Solo presentazione, nessun calcolo.
 */
export function gateCountValue(key: string, value: number): string {
  if (!key.endsWith('Permille')) return String(value);
  const sign = value < 0 ? '-' : '';
  const magnitude = Math.abs(value);
  return `${sign}${Math.trunc(magnitude / 10)},${magnitude % 10}%`;
}

/** «3 versioni della policy · 0 consensi usati»: i conteggi dell'evidenza così come arrivano dall'API. */
export function gateCountsText(counts: Record<string, number>): string {
  const entries = Object.entries(counts);
  if (entries.length === 0) return '';
  return entries.map(([key, value]) => `${GATE_COUNT_TEXT[key] ?? key}: ${gateCountValue(key, value)}`).join(' · ');
}

/** Codici delle evidenze di un gate, per tipo, dal catalogo dei contratti. */
export const gateEvidenceCodes = (gate: GateKeyValue, kind: 'system' | 'owner'): string[] =>
  GATE_EVIDENCE_CATALOG[gate].filter((item) => item.kind === kind).map((item) => item.code);

/** Esiti delle Server Actions mostrati dopo il ricaricamento (`?esito=`): solo valori noti. */
export const GATE_OUTCOMES = {
  'verbale-firmato': { tone: 'success', text: 'Verbale firmato e salvato con la fotografia delle evidenze. Non concede nulla da solo: le deleghe si concedono in Impostazioni · Deleghe, e un No-Go ferma quelle che chiedono questo gate.' },
  'verbale-in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo è stato firmato un altro verbale di questo gate: niente è stato salvato. La pagina mostra le evidenze e la versione di adesso: rileggile e firma di nuovo se serve.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export interface GateConfirmInput {
  gate: GateKeyValue;
  decision: GateDecisionValue | null;
  releasedVersion: string;
  attested: string[];
  acknowledged: string[];
}

/** Testo della conferma: ripete la decisione e le evidenze attestate e confermate, una per una. */
export function gateConfirmText(input: GateConfirmInput): { title: string; message: string; confirmLabel: string } {
  const decision = input.decision ? GATE_DECISION_TEXT[input.decision].label : 'decisione non scelta';
  const parts = [
    `Decisione: ${decision}${input.releasedVersion.trim() ? ` per «${input.releasedVersion.trim()}»` : ''}.`,
    input.attested.length === 0
      ? 'Nessuna evidenza attestata da te.'
      : `Attesti: ${input.attested.map((code) => gateEvidenceText(code).title).join('; ')}.`,
  ];
  if (input.decision !== 'no_go') {
    parts.push(
      input.acknowledged.length === 0
        ? 'Nessuna evidenza del sistema da confermare.'
        : `Confermi di procedere anche se il sistema non trova o non valuta: ${input.acknowledged.map((code) => gateEvidenceText(code).title).join('; ')}.`,
    );
  }
  parts.push(GATE_DOCUMENT_NOTE, 'Il verbale non si modifica né si cancella: uno nuovo si aggiunge sopra.');
  return { title: `Firmi il verbale del gate ${input.gate}?`, message: parts.join(' '), confirmLabel: 'Firma il verbale' };
}

/** Riga del riepilogo di Impostazioni: revisioni scadute prima di tutto, poi quanti gate hanno un verbale. */
export function gateSummaryText(list: Pick<GateListResponse, 'gates' | 'reviewOverdue'>): string {
  const signed = list.gates.filter((gate) => gate.latestDecision !== null).length;
  const base = signed === 0 ? 'Nessun verbale firmato' : `${signed} gate su ${list.gates.length} con un verbale`;
  if (list.reviewOverdue === 0) return `${base}; nessuna revisione scaduta`;
  return `${list.reviewOverdue === 1 ? '1 revisione scaduta' : `${list.reviewOverdue} revisioni scadute`} da rivedere · ${base}`;
}
