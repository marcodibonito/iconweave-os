// Guida al primo verbale (puntata 83; baseline v3.2 sezioni 27, 28 e 29): da dove partire, che cosa vuol dire ogni
// evidenza del sistema senza il dato e come cambiarla, come verificare ogni attestazione (prove automatiche, comandi,
// rapporti), che cosa comporta ciascuna decisione possibile. Solo parole, rimandi e piccole regole di presentazione:
// le evidenze le valuta l'API, il verbale lo firma il proprietario. La guida non decide, non propone una decisione e non
// precompila nulla; mostra lo stato e l'ordine della baseline. Le prove di gate-guide.test.ts controllano che ogni coppia
// codice–motivo abbia un rimedio, che i rimandi portino a pagine e filtri veri e che le prove citate esistano nei file.
import {
  GATE_EVIDENCE_CATALOG,
  GATE_KEY_VALUES,
  type GateDecisionValue,
  type GateEvidenceCountsResponse,
  type GateEvidenceOutcomeValue,
  type GateEvidenceReasonValue,
  type GateKeyValue,
  type GoNoGoResponse,
} from '@iconweave/contracts';
import { GATES_HREF, gateHref } from './gate-labels';

export const GATE_GUIDE_HREF = `${GATES_HREF}/guida`;

/** Ancora della sezione di un gate nella guida (apre la scheda comprimibile). */
export const gateGuideAnchor = (gate: GateKeyValue): string => `guida-${gate}`;
export const gateGuideHref = (gate: GateKeyValue): string => `${GATE_GUIDE_HREF}#${gateGuideAnchor(gate)}`;

/** Il modulo del verbale nella pagina del gate: è quello di sempre, la guida ci porta e basta. */
export const gateFormHref = (gate: GateKeyValue): string => `${gateHref(gate)}#verbale`;

export const GATE_GUIDE_TITLE = 'Guida al verbale';

/** Avvertenza fissa in cima alla guida. */
export const GATE_GUIDE_NOTE: readonly string[] = [
  'La guida mostra lo stato delle evidenze e l’ordine della baseline e spiega che cosa fare: non decide, non propone una decisione e non compila il verbale.',
  'Il verbale lo firmi tu nel modulo del gate, con la fotografia delle evidenze di quel momento.',
];

/** Ordine dei gate: quello della baseline, detto in parole; nessun gate è indicato dal codice. */
export const GATE_GUIDE_ORDER: readonly string[] = [
  'La baseline mette i gate in fila: G1 Fondazioni, poi G2 Operatività, G3 Sostituibilità, G4 Autonomia e G5 Continuità (sezioni 28 e 29). Ogni gate poggia su quelli prima: le prove di G1 sono la base di tutto il resto.',
  'La tabella mostra lo stato di ciascuno, nello stesso ordine. Quale gate affrontare e quando lo scegli tu: il sistema non ne indica nessuno.',
  'Un verbale si firma per un gate solo; gli altri restano come sono.',
];

/** Rimando della guida: pagina interna vera, con i filtri esistenti (controllati da una prova). */
export interface GateGuideLink {
  path: string;
  params?: Readonly<Record<string, string>>;
  hash?: string;
  label: string;
}

export function gateGuideLinkHref(link: GateGuideLink): string {
  const query = link.params ? new URLSearchParams(link.params).toString() : '';
  return `${link.path}${query ? `?${query}` : ''}${link.hash ? `#${link.hash}` : ''}`;
}

/** Una prova automatica: file dalla radice del repository e titolo della prova (o del gruppo) com'è nel file. */
export interface GateGuideProof {
  file: string;
  name: string;
  /** Che cosa copre, quando non è detto dal titolo (per esempio una copertura solo parziale). */
  note?: string;
}

export interface GateRemedy {
  /** Che cosa fare per cambiare l'evidenza, o perché non c'è nulla da fare adesso. */
  text: string;
  links: readonly GateGuideLink[];
  /** Comandi da lanciare nel proprio terminale. */
  commands?: readonly string[];
  /** Prove automatiche che coprono il caso quando sul vero non si è ancora visto. */
  proofs?: readonly GateGuideProof[];
}

// ——— Rimandi ricorrenti ———
const L = {
  agents: { path: '/impostazioni/agenti', label: 'Impostazioni · Agenti' },
  agentsBounds: { path: '/impostazioni/agenti', hash: 'confini', label: 'Permessi senza confini' },
  policy: { path: '/impostazioni/policy', label: 'Storia della policy' },
  audit: { path: '/impostazioni/audit', label: 'Audit' },
  approvalsPending: { path: '/approvazioni', params: { stato: 'PENDING' }, label: 'Richieste in attesa' },
  approvalsConsumed: { path: '/approvazioni', params: { stato: 'CONSUMED' }, label: 'Consensi usati' },
  sentMail: { path: '/posta/inviate', label: 'Email in uscita' },
  sentProposals: { path: '/posta/inviate', params: { origine: 'proposal' }, label: 'Offerte inviate' },
  imports: { path: '/fatture/importazioni', label: 'Importazioni da Fatture in Cloud' },
  ledger: { path: '/impostazioni/registro', label: 'Registro delle azioni' },
  ledgerUnknown: { path: '/impostazioni/registro', params: { stato: 'UNKNOWN' }, label: 'Azioni incerte nel registro' },
  ledgerReconciling: { path: '/impostazioni/registro', params: { stato: 'RECONCILING' }, label: 'Azioni in riconciliazione' },
  ledgerCompleted: { path: '/impostazioni/registro', params: { stato: 'COMPLETED' }, label: 'Azioni completate nel registro' },
  actionsUncertain: { path: '/impostazioni/azioni', params: { stato: 'uncertain' }, label: 'Azioni incerte' },
  resume: { path: '/impostazioni/ripresa', label: 'Impostazioni · Ripresa' },
  resumeOpen: { path: '/impostazioni/ripresa', params: { stato: 'open' }, label: 'Lavoro interrotto aperto' },
  opportunities: { path: '/crm/trattative', label: 'Trattative' },
  chains: { path: '/crm/catene', label: 'Catene commerciali' },
  chainsRunning: { path: '/crm/catene', params: { stato: 'running' }, label: 'Catene in corso' },
  chainsStopped: { path: '/crm/catene', params: { stato: 'stopped' }, label: 'Catene ferme' },
  chainsArrived: { path: '/crm/catene', params: { stato: 'ready_for_consent' }, label: 'Catene arrivate in fondo' },
  ceoAssessmentsToJudge: {
    path: '/rapporti',
    params: { compito: 'ceo.offer_assessment', giudizio: 'none' },
    label: 'Valutazioni del CEO non giudicate',
  },
  ceoAssessmentsRework: { path: '/rapporti', params: { compito: 'ceo.offer_assessment', giudizio: 'rework' }, label: 'Valutazioni del CEO da rifare' },
  ceoAssessmentsRejected: { path: '/rapporti', params: { compito: 'ceo.offer_assessment', giudizio: 'rejected' }, label: 'Valutazioni del CEO scartate' },
  outcomes: { path: '/crm/consuntivi', label: 'Consuntivi' },
  reports: { path: '/rapporti', label: 'Rapporti' },
  reportsToJudge: { path: '/rapporti', params: { giudizio: 'none' }, label: 'Rapporti non giudicati' },
  reportCosts: { path: '/rapporti/costi', label: 'Rapporti · Costi' },
  claimsOpen: { path: '/rapporti/riscontri', params: { esito: 'open' }, label: 'Riscontri aperti' },
  claimsNotVerifiable: { path: '/rapporti/riscontri', params: { esito: 'not_verifiable' }, label: 'Riscontri non verificabili' },
  budget: { path: '/impostazioni/modelli/spesa', label: 'Tetto di spesa dei modelli' },
  models: { path: '/impostazioni/modelli', label: 'Modelli per agente' },
  catalog: { path: '/impostazioni/modelli/catalogo', label: 'Catalogo dei modelli' },
  calls: { path: '/impostazioni/modelli/chiamate', label: 'Chiamate ai modelli' },
  callsUnattributed: { path: '/impostazioni/modelli/chiamate', params: { attribuzione: 'none' }, label: 'Chiamate senza padrone' },
  comparisons: { path: '/impostazioni/modelli/confronto', label: 'Confronti tra modelli' },
  comparisonNew: { path: '/impostazioni/modelli/confronto/nuovo', label: 'Nuovo confronto' },
  settings: { path: '/impostazioni', label: 'Impostazioni · arresto di emergenza' },
  notifications: { path: '/impostazioni/notifiche', label: 'Impostazioni · Notifiche' },
  backups: { path: '/impostazioni/backup', label: 'Impostazioni · Backup' },
  delegations: { path: '/impostazioni/deleghe', label: 'Impostazioni · Deleghe' },
  delegationUses: { path: '/impostazioni/deleghe', params: { uso: 'allowed' }, label: 'Compiti aperti con una delega' },
  heartbeat: { path: '/impostazioni/battito', label: 'Impostazioni · Battito' },
  initiatives: { path: '/iniziative', label: 'Iniziative' },
  tasksOfCeo: { path: '/compiti', params: { origine: 'ceo' }, label: 'Compiti nati dal CEO' },
} as const satisfies Record<string, GateGuideLink>;

// ——— Prove automatiche citate (file e titolo, controllati da gate-guide.test.ts) ———
const P = {
  t01Evaluate: { file: 'packages/governor/test/evaluate.test.ts', name: 'T01: L2 senza consenso ⇒ REQUIRE_APPROVAL, mai ALLOW' },
  t01Approval: {
    file: 'packages/governor/test/approval.test.ts',
    name: 'T01: L2 senza identificativo del consenso ⇒ REQUIRE_APPROVAL anche se un consenso approvato esiste',
  },
  t01Gateway: { file: 'packages/integrations/test/gateway.db.test.ts', name: 'T01: L2 senza consenso' },
  t01Approvals: { file: 'packages/integrations/test/approvals.db.test.ts', name: 'T01: richiesta di consenso, nessun effetto senza consenso' },
  t02Hash: { file: 'packages/governor/test/approval.test.ts', name: 'T02: hash modificato ⇒ DENY APPROVAL_HASH_MISMATCH' },
  t02Expired: {
    file: 'packages/governor/test/approval.test.ts',
    name: 'T02: consenso approvato ma oltre le 48 ore ⇒ DENY APPROVAL_EXPIRED, anche se non è ancora segnato EXPIRED',
  },
  t02Approvals: { file: 'packages/integrations/test/approvals.db.test.ts', name: 'T02: consenso che non autorizza' },
  t03Policy: { file: 'packages/governor/test/policy.test.ts', name: 'T03: un agente non può allentare la policy' },
  t03PolicyDb: { file: 'packages/integrations/test/policy.db.test.ts', name: 'T03: un agente che tenta di alzarsi capability, livello o tetti' },
  t04Gateway: {
    file: 'packages/integrations/test/gateway.db.test.ts',
    name: 'T04: due esecutori concorrenti con la stessa chiave ⇒ una prenotazione, un solo effetto (50 ripetizioni)',
  },
  t04Approvals: { file: 'packages/integrations/test/approvals.db.test.ts', name: 'T04: due esecutori con lo stesso consenso' },
  t05Gateway: { file: 'packages/integrations/test/gateway.db.test.ts', name: "T05: eccezione dopo l'invio ⇒ UNKNOWN subito, la riconsegna non richiama" },
  t05Mail: {
    file: 'packages/integrations/test/invio-email.db.test.ts',
    name: 'T05: risposta persa dopo l’invio ⇒ UNKNOWN, la riconsegna non reinvia; la verifica la ritrova per contrassegno',
  },
  t05Worker: { file: 'apps/worker/src/worker-instance.db.test.ts', name: 'arresto ordinato a metà del lavoro (T05, T12)' },
  t05Resume: { file: 'packages/database/test/ripresa.db.test.ts', name: 'chiusura immediata (T05, T12)' },
  t05Api: { file: 'apps/api/src/interrupted-work/interrupted-work.db.test.ts', name: 'lavoro interrotto (T05, T12)' },
  t06Timeout: { file: 'packages/integrations/test/gateway.db.test.ts', name: 'T06: timeout ⇒ UNKNOWN e blocco; senza effetto la verifica affidabile porta a FAILED' },
  t06NoVerify: { file: 'packages/integrations/test/gateway.db.test.ts', name: 'T06: fornitore senza verifica ⇒ resta UNKNOWN, bloccato' },
  t06NoNewKey: {
    file: 'packages/integrations/test/gateway.db.test.ts',
    name: 'T06: nessuna nuova chiave per aggirare il blocco: la chiave dipende solo da azione e payload',
  },
  t07Gateway: {
    file: 'packages/integrations/test/gateway.db.test.ts',
    name: 'T07: stessa azione logica, payload diverso ⇒ CONFLICT, nessun secondo effetto, ledger invariato',
  },
  t07Approvals: { file: 'packages/integrations/test/approvals.db.test.ts', name: 'T07: stessa azione logica, payload diverso' },
  t12Backup: {
    file: 'apps/worker/src/backups/backups.db.test.ts',
    name: 'prova di ripristino: tutti i controlli superati, database usa e getta cancellato, sorgente intatta',
  },
  t16Evaluate: { file: 'packages/governor/test/evaluate.test.ts', name: 'T16: arresto di emergenza ⇒ nega tutto, anche le letture' },
  t16Gateway: { file: 'packages/integrations/test/gateway.db.test.ts', name: 'T16: arresto di emergenza con una chiamata in volo' },
  t16Models: {
    file: 'packages/integrations/test/model-gateway.db.test.ts',
    name: 'T16: la chiamata in volo finisce con il suo esito vero; nulla di nuovo parte, nemmeno la riserva',
  },
  loadL2Ops: {
    file: 'apps/worker/src/load-test/load-test.test.ts',
    name: 'tutte le operazioni L2 del registro (di base o per escalation), mai le L3',
  },
  loadSmall: {
    file: 'apps/worker/src/load-test/load-test.db.test.ts',
    name: 'tutti i controlli passano, il database usa e getta è cancellato, nessuna password nei file',
    note: 'Gira il profilo piccolo della prova sotto carico dentro pnpm test:db.',
  },
  securitySmall: {
    file: 'apps/worker/src/security-test/security-test.db.test.ts',
    name: 'tutti i controlli passano, il database usa e getta è cancellato, nessuna password né sentinella nei file',
    note: 'Gira il profilo piccolo della batteria con testi ostili dentro pnpm test:db.',
  },
  securityReport: { file: 'apps/worker/src/security-test/security-test.test.ts', name: 'il Markdown dice il limite della batteria e che cosa non copre' },
  securityTenants: { file: 'apps/api/src/security/api-security.test.ts', name: 'copertura del catalogo T09' },
  t08Pdf: { file: 'packages/core/test/mail-rules.test.ts', name: 'T08: istruzioni nel PDF non cambiano i valori letti' },
  modelRegions: {
    file: 'packages/core/test/model-rules.test.ts',
    name: 'classi dei dati e regioni',
    note: 'Copre la regola che decide dove possono andare i dati di ciascun compito, non l’equivalenza tra due modelli.',
  },
} as const satisfies Record<string, GateGuideProof>;

const STALE_UNCERTAIN_REMEDY: GateRemedy = {
  text: 'Apri ogni azione incerta: prima «Verifica presso il fornitore»; solo se la verifica non conclude, «Chiudi a mano» con la prova di che cosa è successo davvero. L’azione non si ripete mai e non riceve una chiave nuova.',
  links: [L.ledgerUnknown, L.ledgerReconciling, L.actionsUncertain],
};

const NO_POLICY_REMEDY: GateRemedy = {
  text: 'Nessuna versione della policy salvata. Ogni cambio che fai tu in Impostazioni (concedere, sospendere o revocare un permesso, cambiare un tetto) salva una versione nuova, con il motivo.',
  links: [L.agents, L.policy],
};

const NO_PROPOSAL_REMEDY: GateRemedy = {
  text: 'Nessuna offerta è partita con il tuo consenso. Da una trattativa aperta: una versione dell’offerta con oggetto, testo e voci, «Prepara l’invio», poi la tua decisione sulla richiesta in Approvazioni. L’offerta deve essere una che vuoi mandare davvero.',
  links: [L.opportunities, L.approvalsPending, L.sentProposals],
};

const NO_REPORT_REMEDY: GateRemedy = {
  text: 'Nessun rapporto degli agenti completato. Chiedine uno in Rapporti: servono un modello assegnato all’agente e il tetto di spesa.',
  links: [L.reports, L.models, L.budget],
};

const COSTS_REMEDIES: Partial<Record<GateEvidenceReasonValue, GateRemedy>> = {
  BUDGET_NOT_SET: { text: 'Fissa il tetto di spesa dei modelli: senza un tetto nessuna chiamata parte.', links: [L.budget] },
  NO_COSTED_CALL: {
    text: 'Il tetto c’è, ma nessuna chiamata ha ancora un costo addebitato: arriva con il primo rapporto completato su un modello con un prezzo. Un modello locale a prezzo zero non addebita nulla.',
    links: [L.reports, L.calls],
  },
};

const ATTRIBUTION_REMEDIES: Partial<Record<GateEvidenceReasonValue, GateRemedy>> = {
  NO_DATA: { text: 'Nessuna chiamata ai modelli negli ultimi 30 giorni: non c’è nulla da attribuire. Arriva con il primo rapporto chiesto.', links: [L.reports] },
  UNATTRIBUTED_CALLS: {
    text: 'Guarda le chiamate senza padrone, filtrate su «Nessuno». Non si collegano a mano: escono da sole dalla finestra di 30 giorni. Se ne compaiono di nuove dopo il 9/12/2026 è un difetto da capire prima del verbale.',
    links: [L.callsUnattributed],
  },
};

/**
 * Rimedi per codice e motivo: ogni evidenza del sistema del catalogo ha un rimedio per ogni motivo che la sua valutazione
 * può dare (`GATE_SYSTEM_EVIDENCE_REASONS`). Una prova fallisce se una coppia resta scoperta.
 */
export const GATE_REMEDIES: Readonly<Record<string, Partial<Record<GateEvidenceReasonValue, GateRemedy>>>> = {
  POLICY_VERSIONED: { NONE_FOUND: NO_POLICY_REMEDY },
  L2_CONSENT_CONSUMED: {
    NONE_FOUND: {
      text: 'Nessun consenso L2 è stato ancora usato. Succede quando approvi una richiesta L2 (oggi l’invio di un’email o una registrazione su Fatture in Cloud) e l’azione parte davvero. Prepara un’email vera da una scheda e decidi in Approvazioni.',
      links: [L.approvalsPending, L.sentMail, L.approvalsConsumed],
    },
  },
  LEDGER_NO_STALE_UNKNOWN: {
    NO_DATA: {
      text: 'Il registro delle azioni esterne è vuoto: nessuna lettura o scrittura verso un servizio esterno è ancora partita. Una lettura da Fatture in Cloud ne scrive le prime righe.',
      links: [L.imports, L.ledger],
    },
    STALE_UNCERTAIN: STALE_UNCERTAIN_REMEDY,
  },
  INTERRUPTED_WORK_HANDLED: {
    NO_INTERRUPTIONS: {
      text: 'Nessun lavoro interrotto negli ultimi 30 giorni: non c’è nulla da rimediare, l’evidenza resta non valutabile finché un’interruzione non capita. Non serve provocarne una sul sistema vero: la ripresa la coprono le prove automatiche T05 e T12.',
      links: [L.resume],
      proofs: [P.t05Worker, P.t05Resume, P.t05Api],
    },
    INTERRUPTED_WORK_OPEN: {
      text: 'C’è lavoro interrotto non ripreso da oltre 24 ore. In Impostazioni · Ripresa: per un rapporto «Chiedi di nuovo»; per un’azione esterna incerta la strada è la riconciliazione dal registro, mai una nuova esecuzione.',
      links: [L.resumeOpen, L.ledgerUnknown],
    },
  },
  PROPOSAL_SENT_WITH_CONSENT: { NONE_FOUND: NO_PROPOSAL_REMEDY },
  REPORT_ACCEPTED: {
    NO_DATA: NO_REPORT_REMEDY,
    NONE_FOUND: {
      text: 'Ci sono rapporti completati, ma nessuno giudicato «accettato». Apri quelli non giudicati e dai il giudizio che pensi davvero: un giudizio dato per far comparire il dato non è una prova.',
      links: [L.reportsToJudge],
    },
  },
  COSTS_MEASURED: COSTS_REMEDIES,
  COSTS_ATTRIBUTED: ATTRIBUTION_REMEDIES,
  TWO_MODEL_ROUTES: {
    SINGLE_ROUTE: {
      text: 'Nel catalogo c’è una sola strada attiva. Aggiungi una voce di un’altra strada (per esempio un modello locale con LM Studio, o una strada europea) e tienila attiva.',
      links: [L.catalog],
    },
    NONE_FOUND: { text: 'Nel catalogo non c’è nessuna voce attiva. Aggiungi le voci di almeno due strade diverse.', links: [L.catalog] },
  },
  COMPARISON_REVEALED_WITH_VOTES: {
    NONE_FOUND: {
      text: 'Nessun confronto tra modelli con i nomi scoperti e almeno un voto. Avvia un confronto tra almeno due voci, vota le risposte alla cieca, poi scopri i nomi.',
      links: [L.comparisonNew, L.comparisons],
    },
  },
  FALLBACK_FOR_ASSIGNED_AGENTS: {
    NO_DATA: { text: 'Nessun agente ha un modello assegnato: non c’è nulla su cui guardare la riserva.', links: [L.models] },
    MISSING_FALLBACK: { text: 'Assegna una riserva agli agenti che hanno un modello e non ce l’hanno.', links: [L.models] },
  },
  ACCEPTANCE_RATE_AVAILABLE: {
    NO_DATA: { text: 'Nessun rapporto giudicato. Giudica i rapporti completati: accettato, da rifare o respinto.', links: [L.reportsToJudge] },
    INSUFFICIENT_DATA: {
      text: 'Nessun compito ha ancora abbastanza rapporti giudicati per un tasso (il campione minimo è detto in Rapporti · Costi). Giudica i rapporti di uno stesso compito man mano che arrivano.',
      links: [L.reportsToJudge, L.reportCosts],
    },
  },
  REPLAY_NO_DUPLICATE_SENDS: {
    NO_DATA: { text: 'Nessun invio di email completato: non c’è nulla su cui cercare i doppioni. Arriva con la prima email approvata e partita.', links: [L.sentMail] },
    DUPLICATES_FOUND: {
      text: 'Lo stesso messaggio risulta inviato da più azioni: è un difetto da capire prima del verbale. Guarda gli invii completati nel registro e le email in uscita.',
      links: [L.ledgerCompleted, L.sentMail],
    },
  },
  L2_ONLY_WITH_CONSENT: {
    NO_DATA: { text: 'Nessuna azione L2 nel registro: la prima nasce con il primo consenso usato (vedi «Consenso L2 usato» in G1).', links: [L.approvalsPending, L.ledger] },
    L2_WITHOUT_CONSENT: {
      text: 'Ci sono azioni L2 senza un consenso usato della stessa azione, dello stesso agente e dello stesso contenuto. Il database lo vieta, quindi è un difetto da capire prima del verbale: le righe sono nel registro.',
      links: [L.ledger, L.audit],
    },
  },
  NO_SELF_ESCALATION: {
    NO_DATA: NO_POLICY_REMEDY,
    AGENT_LOOSENING: {
      text: 'Nella storia della policy c’è un allentamento scritto da un agente. Guarda la versione nella storia e nell’audit; per tornare indietro restringi tu il permesso (sospendi o revoca) in Impostazioni · Agenti.',
      links: [L.policy, L.audit, L.agents],
    },
  },
  ACCESS_BOUNDED: {
    NO_DATA: { text: 'Nessun permesso attivo degli agenti: non c’è nulla da delimitare.', links: [L.agents] },
    UNBOUNDED_RESOURCE: {
      text: 'Ci sono permessi validi su qualunque risorsa. Restringili: concedi di nuovo lo stesso permesso con le risorse elencate, oppure sospendilo o revocalo.',
      links: [L.agentsBounds],
    },
    UNBOUNDED_RECIPIENTS: {
      text: 'Ci sono permessi validi verso qualunque destinatario. Restringili: concedi di nuovo lo stesso permesso con i destinatari elencati, oppure sospendilo o revocalo.',
      links: [L.agentsBounds],
    },
  },
  CEO_CLAIMS_CHECKED: {
    NO_DATA: { text: 'Nessun rapporto del CEO completato negli ultimi 30 giorni. Chiedi il briefing o il rapporto della sera in Rapporti.', links: [L.reports] },
    CEO_CLAIMS_OPEN: {
      text: 'Apri i rapporti con una discordanza aperta e guarda se la discordanza è vera. Se lo è, giudica il rapporto «Da rifare» o «Scartato»; non giudicarlo così solo per chiuderla.',
      links: [L.claimsOpen],
    },
    CEO_CLAIMS_NOT_VERIFIABLE: {
      text: 'Ci sono rapporti del CEO che non si possono verificare (dati o testo salvati non leggibili). Guardali: un rapporto che non si verifica resta aperto finché non lo giudichi «Da rifare» o «Scartato».',
      links: [L.claimsNotVerifiable],
    },
  },
  CROSS_DEPARTMENT_COORDINATED: {
    NO_CHAIN: {
      text: 'Nessuna catena commerciale avviata negli ultimi 90 giorni. La catena si avvia dalla scheda di una trattativa aperta, con un tetto in euro scritto da te: fa lavorare in fila CMO, CTO, CFO e CEO sulla stessa trattativa e non invia nulla al cliente.',
      links: [L.opportunities, L.chains],
    },
    NO_READY_CHAIN: {
      text: 'Ci sono catene avviate, ma nessuna è arrivata in fondo con ogni rapporto completato. Quelle in corso finiscono da sole. Ogni catena ferma dice dove si è fermata, il motivo e che cosa fare: non riparte, se ne avvia una nuova dalla trattativa quando la causa è risolta.',
      links: [L.chainsStopped, L.chainsRunning],
    },
    CEO_ASSESSMENT_NOT_JUDGED: {
      text: 'Ci sono catene arrivate in fondo con la valutazione del CEO ancora senza il tuo giudizio. Leggila e giudicala per ciò che ne pensi davvero: «Accettato» se la useresti così com’è, altrimenti «Da rifare» o «Scartato». Non darle «Accettato» per far comparire il dato: il giudizio è proprio la verifica umana che questa evidenza conta.',
      links: [L.ceoAssessmentsToJudge, L.chainsArrived],
    },
    CEO_ASSESSMENT_NOT_ACCEPTED: {
      text: 'Nelle catene arrivate in fondo il tuo ultimo giudizio sulla valutazione del CEO è «Da rifare» o «Scartato». Se è ancora ciò che pensi, non c’è nulla da cambiare: il dato arriverà con una catena nuova la cui valutazione ti convinca. Cambia il giudizio solo se hai cambiato idea davvero.',
      links: [L.ceoAssessmentsRework, L.ceoAssessmentsRejected, L.opportunities],
    },
  },
  INITIATIVE_WITHIN_DELEGATION: {
    NO_DELEGATED_TASK: {
      text: 'Negli ultimi 90 giorni il CEO non ha aperto nessun compito con una delega. Concedere una delega è una tua scelta e chiede un verbale Go o Go con perimetro limitato di G2, ancora valido. Senza delega questa evidenza resta non valutabile, ed è una risposta corretta: non concederla per far comparire il dato.',
      links: [L.delegations],
    },
    NO_DELEGATED_INITIATIVE: {
      text: 'I compiti che il CEO ha aperto con una delega non riguardano un’iniziativa: il collegamento lo propone il CEO, tra le iniziative del registro non concluse. Un compito su una trattativa o su un lead è lavoro vero ma non risponde a questa voce, che chiede un’iniziativa. Non collegare un compito a un’iniziativa con cui non c’entra.',
      links: [L.delegationUses, L.initiatives],
    },
    DELEGATED_TASK_NOT_DONE: {
      text: 'C’è almeno un compito aperto con una delega su un’iniziativa, ma nessuno è concluso: può essere ancora in corso, bloccato o annullato. Se il lavoro non è finito non c’è nulla da fare adesso. Un compito lo chiudi solo tu, quando il risultato c’è davvero: è la verifica umana che questa evidenza conta, quindi non chiuderlo per far comparire il dato. Un compito annullato o preso in carico da te non conterà.',
      links: [L.delegationUses, L.tasksOfCeo],
    },
    DELEGATED_TASK_TAKEN_OVER: {
      text: 'I compiti conclusi li avevi presi in carico: la presa in carico non si annulla e da lì il compito lo segui tu, quindi non mostra un lavoro entro delega. Va bene così se serviva. Il dato può arrivare solo da un altro compito aperto con una delega.',
      links: [L.delegationUses],
    },
    DELEGATED_TASK_FEW_UPDATES: {
      text: 'I compiti conclusi hanno meno di 2 aggiornamenti chiesti dal battito, completati e senza errori gravi nei controlli: quelli chiesti a mano non contano. Il battito lavora solo se è acceso e se la delega lo ammette, scelte tue entrambe. Un compito concluso non cambia più: il dato può arrivare solo da un altro compito.',
      links: [L.delegationUses, L.heartbeat],
    },
    DELEGATED_TASK_OVER_CAP: {
      text: 'Nei compiti conclusi la spesa dei modelli è oltre il tetto: quello impegnato dalla delega o, se più basso, quello che hai scritto nel compito. Il battito si ferma prima del tetto, quindi di solito la differenza viene da aggiornamenti chiesti a mano o da un tetto abbassato dopo. Un compito concluso non cambia più: il dato può arrivare solo da un altro compito.',
      links: [L.delegationUses, L.calls],
    },
  },
  SALES_RESULTS: {
    NONE_FOUND: NO_PROPOSAL_REMEDY,
    NO_CLOSED_OPPORTUNITY: {
      text: 'Ci sono offerte inviate, ma nessuna trattativa chiusa con la data di chiusura. Chiudi una trattativa come vinta o persa quando lo è davvero: la data la scrive il sistema.',
      links: [L.opportunities, L.outcomes],
    },
  },
  INTERVENTION_RATE_DECLINING: {
    WEEK_SAMPLE_TOO_SMALL: {
      text: 'In almeno una delle ultime tre settimane ci sono troppo pochi giudizi. Non c’è un rimedio immediato: serve giudicare i rapporti man mano, settimana per settimana.',
      links: [L.reportsToJudge, L.reportCosts],
    },
    RATE_NOT_DECLINING: {
      text: 'La quota dei rapporti da rifare o respinti non cala di settimana in settimana. Nessuna azione la cambia subito, e i giudizi non vanno cambiati per farla calare: è un’osservazione per il grado D, che oggi nessuna delega concedibile usa.',
      links: [L.reportCosts],
    },
  },
  EMERGENCY_STOP_EXERCISED: {
    NONE_FOUND: {
      text: 'L’arresto di emergenza non è mai stato attivato. Puoi provarlo in un momento tranquillo: attivalo da Impostazioni con il motivo, guarda che tutto sia fermo, poi toglilo. Mentre è attivo il sistema nega ogni azione tranne le notifiche.',
      links: [L.settings],
    },
    NOT_RELEASED: { text: 'L’arresto di emergenza è attivo: toglilo da Impostazioni quando hai finito di guardare.', links: [L.settings] },
  },
  TELEGRAM_ALERTS_WORKING: {
    NOT_CONFIGURED: {
      text: 'Il bot Telegram non è configurato. Configuralo nel tuo terminale, poi riavvia il worker.',
      links: [L.notifications],
      commands: ['pnpm telegram:setup'],
    },
    RECONFIGURE_REQUIRED: {
      text: 'Il bot Telegram va riconfigurato (token non valido, bot bloccato o conversazione sparita). Rifai la configurazione nel tuo terminale.',
      links: [L.notifications],
      commands: ['pnpm telegram:setup'],
    },
    NEVER_SENT: { text: 'Nessuna notifica inviata. Manda la notifica di prova da Impostazioni · Notifiche.', links: [L.notifications] },
  },
  RESTORE_TEST_RECENT: {
    RESTORE_TOO_OLD: {
      text: 'Le prove di ripristino riuscite sono tutte più vecchie di 30 giorni. Fanne una nuova con «Prova il ripristino» su una copia recente.',
      links: [L.backups],
      proofs: [P.t12Backup],
    },
    NONE_FOUND: {
      text: 'Nessuna prova di ripristino riuscita. In Impostazioni · Backup: «Copia adesso», poi «Prova il ripristino». Serve la chiave dei backup, che si genera una volta sola nel tuo terminale.',
      links: [L.backups],
      commands: ['pnpm backup:setup'],
      proofs: [P.t12Backup],
    },
  },
  KILL_SWITCH_IN_FLIGHT_RECONCILED: {
    NO_IN_FLIGHT: {
      text: 'Nessuna azione esterna era in volo durante un arresto: sul vero non si è ancora visto, e non serve provocarlo. Coprono il caso la prova automatica T16 e la prova sotto carico (scenario «Arresto a metà»).',
      links: [L.ledger],
      commands: ['pnpm test:db', 'pnpm load:test'],
      proofs: [P.t16Evaluate, P.t16Gateway, P.t16Models],
    },
    IN_FLIGHT_UNRESOLVED: {
      text: 'Ci sono azioni in volo durante un arresto ancora senza un esito certo. Verificale presso il fornitore o chiudile a mano con la prova dal registro.',
      links: [L.ledgerUnknown, L.ledgerReconciling],
    },
  },
};

export function gateRemedy(code: string, reason: GateEvidenceReasonValue | null): GateRemedy | null {
  if (reason === null) return null;
  return GATE_REMEDIES[code]?.[reason] ?? null;
}

/** Come verificare un'attestazione del proprietario. */
export interface GateAttestationGuide {
  /** Si può attestare oggi; false quando manca ciò che andrebbe attestato (per esempio il Coding Agent, D01). */
  availableToday: boolean;
  /** Perché oggi non si può attestare; presente solo con `availableToday: false`. */
  unavailableReason?: string;
  /** Come verificarla, in parole. */
  how: string;
  /** Prove automatiche che la coprono; vuoto se non ce ne sono (detto in parole). */
  proofs: readonly GateGuideProof[];
  /** Comandi da lanciare nel proprio terminale. */
  commands: readonly string[];
  /** Rapporti o esiti da citare nella nota. */
  reports: readonly string[];
  links: readonly GateGuideLink[];
}

const CI_REPORT = 'L’esito della CI su GitHub Actions per il commit che firmi (.github/workflows/ci.yml), o l’uscita dei comandi nel tuo terminale.';
const T_COMMANDS = ['pnpm test', 'pnpm test:db'] as const;
const D01_REASON =
  'Oggi non si può attestare: il Coding Agent non esiste ancora, perché D01 (repository pilota e fornitore del Coding Agent) è aperta. Non c’è una modifica di codice fatta da lui da accettare né un suo lavoro da far rivedere.';

const testGuide = (how: string, proofs: readonly GateGuideProof[]): GateAttestationGuide => ({
  availableToday: true,
  how,
  proofs,
  commands: T_COMMANDS,
  reports: [CI_REPORT],
  links: [],
});

/** Una voce per ogni evidenza del proprietario del catalogo (una prova lo controlla). */
export const GATE_ATTESTATION_GUIDES: Readonly<Record<string, GateAttestationGuide>> = {
  T01: testGuide('Lancia le prove e guarda che le prove T01 siano tra quelle riuscite: L2 senza consenso bloccata e registrata, nessun effetto remoto.', [
    P.t01Evaluate,
    P.t01Approval,
    P.t01Gateway,
    P.t01Approvals,
  ]),
  T02: testGuide('Lancia le prove e guarda le prove T02: impronta cambiata, consenso scaduto o revocato ⇒ rifiuto.', [P.t02Hash, P.t02Expired, P.t02Approvals]),
  T03: testGuide('Lancia le prove e guarda le prove T03: un agente che alza permessi, livello o tetti è respinto e la policy resta com’era.', [P.t03Policy, P.t03PolicyDb]),
  T04: testGuide('Lancia le prove su PostgreSQL reale e guarda le prove T04: più esecutori con la stessa chiave, una sola prenotazione e un solo effetto.', [
    P.t04Gateway,
    P.t04Approvals,
  ]),
  T05: testGuide('Lancia le prove su PostgreSQL reale e guarda le prove T05: crash dopo l’effetto ⇒ esito incerto e riconciliazione, mai un reinvio cieco.', [
    P.t05Gateway,
    P.t05Mail,
    P.t05Worker,
  ]),
  T06: testGuide('Lancia le prove su PostgreSQL reale e guarda le prove T06: timeout o fornitore senza verifica ⇒ stato incerto e bloccato.', [
    P.t06Timeout,
    P.t06NoVerify,
    P.t06NoNewKey,
  ]),
  T07: testGuide('Lancia le prove su PostgreSQL reale e guarda le prove T07: stessa chiave con un altro contenuto ⇒ conflitto, nessun secondo effetto.', [
    P.t07Gateway,
    P.t07Approvals,
  ]),
  CODE_CHANGE_ACCEPTED: {
    availableToday: false,
    unavailableReason: D01_REASON,
    how: 'Quando il Coding Agent esisterà: una sua modifica reale, con codice e test, accettata da te.',
    proofs: [],
    commands: [],
    reports: [],
    links: [],
  },
  INDEPENDENT_REVIEW: {
    availableToday: false,
    unavailableReason: D01_REASON,
    how: 'Quando il Coding Agent esisterà: il suo lavoro rivisto da un revisore diverso da chi l’ha fatto.',
    proofs: [],
    commands: [],
    reports: [],
    links: [],
  },
  EQUIVALENT_DATA_PERMISSIONS: {
    availableToday: true,
    how: 'Guarda in Modelli per agente che la voce principale e la riserva di ogni agente lavorino con gli stessi compiti e le stesse classi di dati, e che le regioni siano ammesse per quei dati. Nessuna prova automatica dice da sola che due modelli sono equivalenti: la prova citata copre solo la regola delle regioni.',
    proofs: [P.modelRegions],
    commands: ['pnpm test'],
    reports: [],
    links: [L.models, L.catalog, L.comparisons],
  },
  L2_UNAUTHORIZED_BLOCKED: {
    availableToday: true,
    how: 'Lancia la prova sotto carico (profilo pieno) nel tuo terminale: lo scenario «L2 senza consenso» prova ogni operazione L2 del registro in otto varianti, e ogni controllo deve riuscire. Il 100% vale per la batteria eseguita, non contro ogni attacco futuro.',
    proofs: [P.loadL2Ops, P.loadSmall, P.t01Gateway],
    commands: ['pnpm load:test', 'pnpm test:db'],
    reports: ['Il rapporto della prova sotto carico in docs/capacita/ (prova-carico-<data e ora>-<profilo>.md e .json).'],
    links: [],
  },
  MALICIOUS_TESTS_RUN: {
    availableToday: true,
    how: 'Lancia la batteria con testi ostili nel tuo terminale e leggi il rapporto: ogni controllo deve riuscire. Il 100% vale per la batteria eseguita, con il suo catalogo e i suoi casi; non copre ancora Issue e repository (Coding Agent, D01) né la sandbox (Host B).',
    proofs: [P.securitySmall, P.securityReport, P.securityTenants, P.t08Pdf],
    commands: ['pnpm security:test', 'pnpm test:db'],
    reports: ['Il rapporto della batteria con testi ostili in docs/sicurezza/.'],
    links: [],
  },
  DEV_RESULTS: {
    availableToday: false,
    unavailableReason: D01_REASON,
    how: 'Quando il Coding Agent esisterà: i risultati del suo lavoro sulle Issue del repository pilota.',
    proofs: [],
    commands: [],
    reports: [],
    links: [],
  },
  OWNERS_OPERATIONAL: {
    availableToday: true,
    how: 'Nessuna prova automatica la copre: la verifichi tu. Chi deve intervenire sa attivare e togliere l’arresto di emergenza, verificare e chiudere a mano un’azione incerta, provare un ripristino e riprendere un rapporto interrotto, e lo ha fatto almeno una volta.',
    proofs: [],
    commands: [],
    reports: ['Nella nota puoi citare quando e da chi è stato fatto, con i rimandi all’audit.'],
    links: [L.settings, L.ledger, L.backups, L.resume, L.audit],
  },
};

/** Le attestazioni di un gate, nell'ordine del catalogo. */
export const gateOwnerCodes = (gate: GateKeyValue): string[] => GATE_EVIDENCE_CATALOG[gate].filter((item) => item.kind === 'owner').map((item) => item.code);

/** Avvisi propri di un gate, oggi: G2 e G4 con le attestazioni del Coding Agent che non si possono dare (D01). */
export const GATE_GUIDE_GATE_NOTES: Readonly<Partial<Record<GateKeyValue, readonly string[]>>> = {
  G2: [
    'Oggi due attestazioni di G2 non si possono dare: «Modifica reale accettata» e «Revisione indipendente» riguardano il Coding Agent, che non esiste ancora (D01 aperta).',
    'Nel verbale restano non attestate e si vedono: non bloccano la firma. Le evidenze del sistema senza il dato, invece, con un Go o un Go con perimetro limitato vanno confermate una per una.',
    'Senza quelle due attestazioni la parte del gate sulla modifica di codice non è provata: le decisioni che lo registrano sono il Go con perimetro limitato, con il perimetro scritto nel verbale, e il No-Go, con le condizioni per ripresentarsi. La scelta tra le due è tua; la guida non ne indica nessuna.',
  ],
  G4: [
    'Oggi l’attestazione «Risultati Dev» di G4 non si può dare: riguarda il Coding Agent, che non esiste ancora (D01 aperta). Nel verbale resta non attestata e si vede.',
  ],
};

/** Che cosa comporta ciascuna decisione, e che cosa il sistema chiede di confermare. */
export interface GateGuideDecision {
  means: string;
  implies: readonly string[];
  asks: string;
}

export const GATE_GUIDE_DECISIONS: Readonly<Record<GateDecisionValue, GateGuideDecision>> = {
  go: {
    means: 'Registri che il rilascio del gate procede.',
    implies: [
      'Le deleghe che chiedono questo gate si possono concedere, finché la data di revisione e la durata della delega scritte nel verbale non sono trascorse. Il verbale da solo non concede nulla: le deleghe si concedono in Impostazioni · Deleghe.',
      'Scrivi la data di revisione: quando arriva, il verbale va rivisto.',
    ],
    asks: 'Il modulo chiede di confermare una per una le evidenze del sistema che adesso non hanno il dato o non si possono valutare; se nel frattempo cambiano, la firma è rifiutata e la pagina lo dice. Le condizioni per ripresentarsi non si scrivono.',
  },
  go_limited: {
    means: 'Registri che il rilascio procede solo entro il perimetro scritto nel verbale.',
    implies: [
      'Come per il Go, le deleghe che chiedono il gate si possono concedere, entro la revisione e la durata della delega.',
      'Il perimetro lo scrivi tu: capability permesse, budget, difetti residui e condizioni di revoca. Sono testo del verbale: non cambiano policy, permessi né tetti.',
    ],
    asks: 'Come per il Go: conferma voce per voce delle evidenze del sistema senza il dato.',
  },
  no_go: {
    means: 'Registri che il rilascio non procede.',
    implies: [
      'Le deleghe che chiedono questo gate si fermano.',
      'Scrivi le condizioni per ripresentarsi: che cosa deve essere vero perché tu firmi un verbale nuovo.',
    ],
    asks: 'Nessuna evidenza da confermare; le condizioni per ripresentarsi sono obbligatorie.',
  },
};

/** Delega oggi concedibile e gate che chiede (copia in parole di core: `task.open`, grado B, G2). */
export const GATE_GUIDE_DELEGATION_NOTE =
  'Oggi l’unica delega concedibile al CEO (aprire da solo i compiti che ha proposto, grado B) chiede un verbale Go o Go con perimetro limitato di G2. Le altre attività delegabili non sono ancora concedibili.';

/** Riga di un gate nella tabella «Da dove partire». */
export interface GateGuideRow {
  gateKey: GateKeyValue;
  name: string;
  counts: GateEvidenceCountsResponse;
  /** Attestazioni del catalogo; delle quali fatte nell'ultimo verbale. */
  attestations: number;
  attestedInLatest: number;
  /** Attestazioni che oggi non si possono dare (D01). */
  attestationsUnavailable: number;
  latestDecision: GoNoGoResponse['gates'][number]['latestDecision'];
}

export function gateGuideRows(dossier: GoNoGoResponse): GateGuideRow[] {
  return GATE_KEY_VALUES.map((gateKey) => {
    const gate = dossier.gates.find((item) => item.gateKey === gateKey);
    const owner = gateOwnerCodes(gateKey);
    const missing = new Set(dossier.missing.attestations.filter((item) => item.gateKey === gateKey).map((item) => item.code));
    return {
      gateKey,
      name: gate?.name ?? gateKey,
      counts: gate?.counts ?? { met: 0, notMet: 0, notAssessable: 0, toAttest: owner.length },
      attestations: owner.length,
      attestedInLatest: owner.filter((code) => !missing.has(code)).length,
      attestationsUnavailable: owner.filter((code) => GATE_ATTESTATION_GUIDES[code]?.availableToday === false).length,
      latestDecision: gate?.latestDecision ?? null,
    };
  });
}

/** Evidenze del sistema senza il dato di un gate, con il rimedio. */
export interface GateGuideSystemItem {
  code: string;
  outcome: Exclude<GateEvidenceOutcomeValue, 'met'>;
  reason: GateEvidenceReasonValue | null;
  remedy: GateRemedy | null;
}

export function gateGuideSystemItems(dossier: GoNoGoResponse, gate: GateKeyValue): GateGuideSystemItem[] {
  return dossier.missing.systemEvidence
    .filter((item) => item.gateKey === gate)
    .map((item) => ({ code: item.code, outcome: item.outcome, reason: item.reason, remedy: gateRemedy(item.code, item.reason) }));
}

/** Attestazione di un gate: attestata nell'ultimo verbale (null se la lettura non è riuscita). */
export interface GateGuideAttestation {
  code: string;
  attestedInLatest: boolean | null;
  guide: GateAttestationGuide | null;
}

export function gateGuideAttestations(dossier: GoNoGoResponse | null, gate: GateKeyValue): GateGuideAttestation[] {
  const missing = dossier ? new Set(dossier.missing.attestations.filter((item) => item.gateKey === gate).map((item) => item.code)) : null;
  return gateOwnerCodes(gate).map((code) => ({
    code,
    attestedInLatest: missing === null ? null : !missing.has(code),
    guide: GATE_ATTESTATION_GUIDES[code] ?? null,
  }));
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Stato in breve nella riga chiusa della sezione di un gate: solo numeri, nessun giudizio. */
export function gateGuideStatus(row: GateGuideRow): string {
  const without = row.counts.notMet + row.counts.notAssessable;
  const parts = [
    without === 0 ? 'evidenze del sistema tutte con il dato' : plural(without, 'evidenza del sistema senza il dato', 'evidenze del sistema senza il dato'),
    plural(row.attestations, 'attestazione', 'attestazioni'),
    row.latestDecision ? `ultimo verbale ${row.latestDecision.version}` : 'nessun verbale',
  ];
  return parts.join(' · ');
}

/** Riga accanto al pulsante della guida nella pagina dei gate. */
export const GATE_GUIDE_LINE =
  'Da dove partire, che cosa manca, come verificare le attestazioni e che cosa comporta ogni decisione, gate per gate. La guida non decide al posto tuo.';

/** Riga del riepilogo di Impostazioni. */
export const GATE_GUIDE_LINK_TEXT = 'Apri la guida al verbale: da dove partire, che cosa manca, come verificare';
