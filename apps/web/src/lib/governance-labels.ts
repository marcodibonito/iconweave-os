// Governo delle azioni visto dall'interfaccia: nomi in italiano di operazioni, livelli, esiti, regole del Governor,
// stati del registro delle azioni e tipi di evento dell'audit. Qui non si decide nulla: le regole stanno nel
// Governor (packages/governor) e le decide l'API; l'interfaccia sceglie solo come mostrarle.
// Provato in governance-labels.test.ts (che confronta anche il catalogo con quello di packages/core).
import type {
  ApprovalPresentationValue,
  AuditKind,
  DecisionOutcome,
  GrantableLevel,
  LedgerStatus,
  PolicyVersionResponse,
  RiskLevel,
} from '@iconweave/contracts';
import { GRANTABLE_LEVELS, RISK_LEVELS } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { DELEGATION_RULE_TEXT } from './delegation-codes';

// ——— Operazioni ———

/**
 * Operazione del registro, come si mostra. Copia del catalogo di packages/core/src/operations.ts (l'API non lo
 * espone): tipo, fornitore e livello di base devono coincidere, lo verifica governance-labels.test.ts.
 */
export interface OperationInfo {
  type: string;
  /** Nome leggibile. */
  label: string;
  /** Sistema esterno che la esegue. */
  provider: string;
  baseLevel: RiskLevel;
  effect: 'read' | 'effect';
  /** Che cosa indica la risorsa (calendario, casella, azienda su Fatture in Cloud), se l'operazione ne ha una. */
  resource?: string;
  /** L'operazione ha destinatari esterni. */
  recipients?: boolean;
  /** Condizione che alza il livello, detta in parole. */
  escalation?: string;
}

export const OPERATIONS: readonly OperationInfo[] = [
  {
    type: 'fic.issued_invoices.list',
    label: 'Lettura delle fatture emesse',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
    escalation: 'oltre 100 documenti diventa L1 (esportazione massiva)',
  },
  {
    type: 'fic.received_invoices.list',
    label: 'Lettura delle fatture ricevute',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
    escalation: 'oltre 100 documenti diventa L1 (esportazione massiva)',
  },
  {
    type: 'fic.payment_accounts.list',
    label: 'Lettura dei conti di pagamento',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
  },
  {
    type: 'fic.received_document_categories.list',
    label: 'Lettura delle categorie delle spese',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
  },
  {
    type: 'fic.clients.list',
    label: 'Lettura delle email dei clienti',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
    escalation: 'oltre 100 clienti per pagina diventa L1 (esportazione massiva)',
  },
  {
    type: 'fic.suppliers.list',
    label: 'Lettura delle email dei fornitori',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
    escalation: 'oltre 100 fornitori per pagina diventa L1 (esportazione massiva)',
  },
  {
    type: 'fic.document.get',
    label: 'Lettura di un documento con le sue rate',
    provider: 'Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'azienda su Fatture in Cloud',
  },
  {
    type: 'fic.issued_invoice.payment.update',
    label: 'Registrazione dell’incasso o dello storno di una rata emessa',
    provider: 'Fatture in Cloud',
    baseLevel: 'L2',
    effect: 'effect',
    resource: 'azienda su Fatture in Cloud',
  },
  {
    type: 'fic.received_invoice.payment.update',
    label: 'Registrazione del pagamento o dello storno di una rata ricevuta',
    provider: 'Fatture in Cloud',
    baseLevel: 'L2',
    effect: 'effect',
    resource: 'azienda su Fatture in Cloud',
  },
  {
    type: 'mail.messages.list',
    label: 'Lettura della posta',
    provider: 'Gmail',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'casella di posta',
    escalation: 'oltre 100 messaggi diventa L1 (esportazione massiva)',
  },
  {
    type: 'mail.attachment.get',
    label: 'Lettura di un allegato della posta',
    provider: 'Gmail',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'casella di posta',
  },
  {
    type: 'calendar.events.list',
    label: 'Lettura del calendario',
    provider: 'Google Calendar',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'calendario dedicato alle scadenze',
  },
  {
    type: 'calendar.event.get',
    label: 'Lettura di un evento del calendario',
    provider: 'Google Calendar',
    baseLevel: 'L0',
    effect: 'read',
    resource: 'calendario dedicato alle scadenze',
  },
  {
    type: 'calendar.event.create',
    label: 'Creazione di un evento di calendario',
    provider: 'Google Calendar',
    baseLevel: 'L1',
    effect: 'effect',
    resource: 'calendario dedicato alle scadenze',
    recipients: true,
    escalation: 'con invitati diventa L2 (comunicazione in uscita)',
  },
  {
    type: 'calendar.event.update',
    label: 'Aggiornamento di un evento di calendario',
    provider: 'Google Calendar',
    baseLevel: 'L1',
    effect: 'effect',
    resource: 'calendario dedicato alle scadenze',
    recipients: true,
    escalation: 'con invitati diventa L2 (comunicazione in uscita)',
  },
  {
    type: 'calendar.event.cancel',
    label: 'Annullamento di un evento di calendario',
    provider: 'Google Calendar',
    baseLevel: 'L1',
    effect: 'effect',
    resource: 'calendario dedicato alle scadenze',
    recipients: true,
    escalation: 'con invitati diventa L2 (comunicazione in uscita)',
  },
  {
    type: 'mail.message.send',
    label: 'Invio di una email',
    provider: 'Gmail',
    baseLevel: 'L2',
    effect: 'effect',
    resource: 'casella di posta',
    recipients: true,
  },
  {
    type: 'telegram.notification.send',
    label: 'Notifica Telegram al proprietario',
    provider: 'Telegram',
    baseLevel: 'L0',
    effect: 'effect',
    resource: 'conversazione privata del proprietario',
  },
  {
    type: 'payment.transfer.execute',
    label: 'Pagamento a un beneficiario',
    provider: 'Banca',
    baseLevel: 'L3',
    effect: 'effect',
  },
  {
    type: 'sdi.invoice.issue',
    label: 'Emissione di una fattura verso SDI',
    provider: 'Fatture in Cloud',
    baseLevel: 'L3',
    effect: 'effect',
  },
];

const byType = new Map(OPERATIONS.map((operation) => [operation.type, operation]));

export const findOperationInfo = (type: string): OperationInfo | undefined => byType.get(type);

/**
 * Al posto dell'etichetta, per un'operazione che il catalogo non conosce: tolta dal registro (come `fic.payments.list`
 * nella puntata 58) ma ancora citata dalla storia della policy, dall'audit o dal registro delle azioni.
 */
export const UNREGISTERED_OPERATION_LABEL = 'Operazione non più nel registro';

/** Vero se il tipo è nel catalogo (copia del registro di packages/core). */
export const isRegisteredOperationType = (type: string): boolean => byType.has(type);

/**
 * Nome leggibile di un'operazione. Un tipo che il catalogo non conosce si mostra con il suo codice come testo e
 * «Operazione non più nel registro» al posto dell'etichetta.
 */
export const operationLabel = (type: string | null): string =>
  type === null ? '—' : (byType.get(type)?.label ?? `${UNREGISTERED_OPERATION_LABEL} (${type})`);

const DELEGATION_CHANGE = /^delega (\S+) (\S+): (.+)$/;
const DELEGATION_CENTS = /^centesimi (per compito|di plafond) (\d+) → (\d+)$/;
const DELEGATION_ACTIVITY_TEXT: Readonly<Record<string, string>> = {
  'task.open': 'aprire compiti',
  'initiative.draft': 'scrivere bozze di iniziative',
  'research.start': 'avviare ricerche',
};

/** Attività delegata in parole; una sconosciuta resta col suo codice. */
export const delegationActivityText = (activity: string): string =>
  Object.hasOwn(DELEGATION_ACTIVITY_TEXT, activity) ? (DELEGATION_ACTIVITY_TEXT[activity] as string) : activity;

/** Riga di una delega (`"delega <agente> <attività>: <cosa>"`): attività in parole e centesimi in euro. */
function delegationChangeText(agent: string, activity: string, what: string): string {
  const cents = DELEGATION_CENTS.exec(what);
  const text = cents ? `${cents[1] === 'di plafond' ? 'plafond' : 'tetto per compito'} ${centsText(Number(cents[2]))} → ${centsText(Number(cents[3]))}` : what;
  return `Delega al ${agent.toUpperCase()} per ${delegationActivityText(activity)}: ${text}`;
}

const CHANGE_LINE = /^(\S+) ([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+): /;

/**
 * Una riga delle modifiche di una versione della policy (`"<agente> <operazione>: <cosa>"`, scritta dal Governor),
 * con l'avvertenza quando l'operazione non è più nel registro. Le altre righe (i tetti) restano come sono.
 */
export function policyChangeText(change: string): string {
  const delegation = DELEGATION_CHANGE.exec(change);
  if (delegation) return delegationChangeText(delegation[1] as string, delegation[2] as string, delegation[3] as string);
  const match = CHANGE_LINE.exec(change);
  const type = match?.[2];
  return type !== undefined && !byType.has(type) ? `${change} (${UNREGISTERED_OPERATION_LABEL.toLowerCase()})` : change;
}

/** Tipi delle capability di una versione che non sono più nel catalogo, in ordine e senza doppioni. */
export const unregisteredOperationTypes = (capabilities: ReadonlyArray<{ operationType: string }>): string[] => [
  ...new Set(capabilities.map((c) => c.operationType).filter((type) => !byType.has(type))),
];

/** Operazioni che si possono concedere a un agente: tutte tranne le L3, che restano del proprietario. */
export const GRANTABLE_OPERATIONS: readonly OperationInfo[] = OPERATIONS.filter((operation) => operation.baseLevel !== 'L3');

/** Operazioni L3: riservate al proprietario, mai concedibili. */
export const RESERVED_OPERATIONS: readonly OperationInfo[] = OPERATIONS.filter((operation) => operation.baseLevel === 'L3');

/**
 * Livelli che si possono concedere per un'operazione: da quello di base fino a L2. Mai L3; mai sotto il livello di
 * base (il Governor rifiuterebbe la policy). Operazione sconosciuta o L3 ⇒ nessuno.
 */
export function grantableLevelsFor(type: string): GrantableLevel[] {
  const operation = byType.get(type);
  if (!operation || operation.baseLevel === 'L3') return [];
  const base = RISK_LEVELS.indexOf(operation.baseLevel);
  return GRANTABLE_LEVELS.filter((level) => RISK_LEVELS.indexOf(level) >= base);
}

// ——— Livelli ———

export const LEVEL: Record<RiskLevel, Label & { name: string; text: string }> = {
  L0: { label: 'L0', name: 'Autonomo', tone: 'low', text: 'parte senza chiedere' },
  L1: { label: 'L1', name: 'Delegato', tone: 'medium', text: 'parte entro i limiti concessi' },
  L2: { label: 'L2', name: 'Consenso', tone: 'high', text: 'serve il consenso del proprietario sul contenuto esatto' },
  L3: { label: 'L3', name: 'Riservato', tone: 'danger', text: 'lo esegue solo il proprietario, mai un agente' },
};

/** "L1 · Delegato". */
export const levelText = (level: RiskLevel): string => `${level} · ${LEVEL[level].name}`;

// ——— Esiti del Governor ———

export const OUTCOME: Record<DecisionOutcome, Label> = {
  ALLOW: { label: 'Consentita', tone: 'success' },
  REQUIRE_APPROVAL: { label: 'Serve il consenso', tone: 'warning' },
  DENY: { label: 'Negata', tone: 'danger' },
};

// ——— Regole ———

/**
 * Codici delle regole (Governor e modifiche della policy) in frasi comprensibili. Il codice resta visibile accanto
 * alla frase: è quello registrato nell'audit.
 */
export const RULE_TEXT: Record<string, string> = {
  // Decisioni del Governor, nell'ordine in cui le controlla
  EMERGENCY_STOP: "L'arresto di emergenza era attivo: passa solo la notifica Telegram al proprietario.",
  OPERATION_UNKNOWN: "L'operazione non è nel registro delle operazioni dichiarate.",
  ATTRIBUTE_MISSING: "Mancava un dato obbligatorio dell'azione: senza, la richiesta è bloccata.",
  ATTRIBUTE_INVALID: "Un dato dell'azione non era valido.",
  LEVEL_L3_RESERVED: 'Operazione di livello L3: la esegue solo il proprietario, mai un agente.',
  AGENT_UNKNOWN: "L'agente non è registrato.",
  AGENT_INACTIVE: "L'agente non è attivo.",
  POLICY_INVALID: 'La policy vigente non era valida: in quel caso il Governor nega tutto.',
  CAPABILITY_MISSING: "L'agente non ha il permesso per questa operazione.",
  CAPABILITY_SUSPENDED: "Il permesso dell'agente per questa operazione era sospeso.",
  CAPABILITY_EXPIRED: "Il permesso dell'agente per questa operazione era scaduto.",
  CAPABILITY_LEVEL_EXCEEDED: "Il livello dell'azione superava quello concesso dal permesso.",
  CAPABILITY_RESOURCE_NOT_ALLOWED: 'La risorsa (calendario, casella, azienda) non era tra quelle ammesse dal permesso.',
  CAPABILITY_RECIPIENT_NOT_ALLOWED: 'Un destinatario non era tra quelli ammessi dal permesso.',
  CAPABILITY_COST_EXCEEDED: 'Il costo dichiarato superava il tetto del permesso.',
  // Consenso del proprietario (azioni L2), controllato dal Governor a ogni valutazione
  APPROVAL_NOT_APPLICABLE: "Era indicato un consenso per un'azione che non è L2: il consenso vale solo per le azioni L2.",
  APPROVAL_NOT_FOUND: 'Il consenso indicato non esiste in questa azienda.',
  APPROVAL_ACTION_MISMATCH: "Il consenso riguardava un'altra azione (azione logica, agente, operazione o livello diversi).",
  APPROVAL_HASH_MISMATCH: 'Il contenuto era cambiato dopo la richiesta: serve una nuova azione e un nuovo consenso.',
  APPROVAL_PENDING: 'Il proprietario non aveva ancora deciso.',
  APPROVAL_REJECTED: 'Il proprietario aveva rifiutato questa azione.',
  APPROVAL_REVOKED: 'Il proprietario aveva revocato il consenso.',
  APPROVAL_EXPIRED: 'Il consenso era scaduto (vale 48 ore dall’approvazione).',
  APPROVAL_CONSUMED: "Il consenso era già stato usato da un'altra prenotazione: non si riusa.",
  ALLOWED: "Consentita: l'agente aveva il permesso e l'azione rientrava nei limiti.",
  ALLOWED_WITH_APPROVAL: 'Consentita con il consenso del proprietario sul contenuto esatto.',
  APPROVAL_REQUIRED: 'Operazione L2: serve il consenso del proprietario sul contenuto esatto.',
  // Modifiche della policy rifiutate
  POLICY_VERSION_CONFLICT: "Un'altra modifica della policy era arrivata prima: la modifica è stata pensata su una versione superata.",
  POLICY_REASON_REQUIRED: 'Mancava la motivazione: ogni modifica della policy la richiede.',
  POLICY_EVIDENCE_REQUIRED: 'Mancavano le evidenze: concedere o riattivare un permesso le richiede.',
  POLICY_LOOSENING_FORBIDDEN: 'Un agente può solo restringere la policy: allentarla spetta al proprietario.',
  POLICY_NO_CHANGE: 'La modifica non cambiava nulla nella policy.',
  L3_NOT_GRANTABLE: 'Le operazioni L3 non si concedono mai agli agenti.',
  CAPABILITY_NOT_FOUND: 'Il permesso indicato non esiste.',
  // Deleghe a gradi: usi valutati e modifiche rifiutate
  ...DELEGATION_RULE_TEXT,
};

/** Frase di una regola; un codice che l'interfaccia non conosce si dice per quello che è. */
export const ruleText = (code: string | null): string | null =>
  code === null ? null : (RULE_TEXT[code] ?? 'Regola senza descrizione nell\'interfaccia: vedi il codice.');

/** Codici delle regole che non sono un rifiuto: consentita, consentita con il consenso, serve il consenso, compito aperto con una delega. */
export const NON_DENY_RULE_CODES: readonly string[] = ['ALLOWED', 'ALLOWED_WITH_APPROVAL', 'APPROVAL_REQUIRED', 'DELEGATION_ALLOWED'];

/** Codici delle regole che un rifiuto può riportare nell'audit, per il filtro. */
export const DENY_RULE_CODES: readonly string[] = Object.keys(RULE_TEXT).filter((code) => !NON_DENY_RULE_CODES.includes(code));

// ——— Controlli del dominio prima della prenotazione ———

/**
 * Codici dei controlli che il Tool Gateway fa prima di prenotare un'azione già consentita (e, per le email, di nuovo
 * subito prima della chiamata): se non sono soddisfatti l'azione non parte e il consenso non si consuma. Arrivano in
 * `lastEvaluation.blockedBy` e nell'audit (`PRECONDITION_FAILED`). Copia dei codici di
 * packages/database/src/outbound-emails.ts (`OUTBOUND_SEND_BLOCK_CODES`), controllata da governance-labels.test.ts.
 */
export const PRECONDITION_TEXT: Record<string, string> = {
  OUTBOUND_EMAIL_NOT_FOUND: "Nessuna email in uscita registrata per quest'azione: non parte nulla.",
  OUTBOUND_EMAIL_MISMATCH: "Il contenuto dell'azione non è quello dell'email registrata: non parte nulla.",
  RECIPIENT_NOT_IN_REGISTRY:
    "Il destinatario non è più l'indirizzo del record in anagrafica (tolto o cambiato dopo la preparazione): l'email non parte. Serve una nuova email.",
  REMINDER_INSTALLMENTS_CHANGED:
    'Una o più rate del sollecito risultano ora pagate, stornate o non più presenti: il sollecito non parte. Se serve, preparane uno nuovo.',
  REMINDER_INSTALLMENTS_MATCHED_AT_BANK:
    'Una o più rate del sollecito sono ora abbinate a un movimento della banca, anche solo in parte: il sollecito non parte. Se l’abbinamento è giusto registra l’incasso in Fatture in Cloud; se è sbagliato annullalo dalla riconciliazione.',
  PROPOSAL_NOT_PENDING:
    "La versione dell'offerta non aspetta più questa email (è cambiata nel frattempo): l'email non parte e la versione torna in bozza.",
  PROPOSAL_CONTENT_CHANGED:
    "Il contenuto della versione dell'offerta non è più quello dell'email preparata: l'email non parte e la versione torna in bozza.",
  PROPOSAL_VALIDITY_EXPIRED:
    "La validità dell'offerta è passata prima dell'invio: l'email non parte e la versione torna in bozza. Per un nuovo invio crea una versione con una data futura.",
  OPPORTUNITY_CLOSED: "La trattativa è stata chiusa prima dell'invio: l'offerta non parte e la versione torna in bozza.",
  AGENT_TASK_NOT_ACTIVE: 'Il compito da cui nasce l’email non è più aperto né in corso: non parte nulla.',
  AGENT_TASK_PERMISSION_OFF: 'Nel compito da cui nasce l’email il permesso di proporre email è spento: non parte nulla.',
  RECIPIENT_NOT_IN_TASK: 'Il destinatario non è più tra quelli del collegamento del compito: non parte nulla.',
  RECIPIENT_NOT_IN_OPPORTUNITY:
    "Il destinatario non è più un indirizzo della trattativa in anagrafica (cliente, suoi referenti o lead): l'offerta non parte e la versione torna in bozza.",
  FIC_PAYMENT_UPDATE_NOT_FOUND: 'Nessuna registrazione su Fatture in Cloud corrisponde a quest’azione: non si scrive nulla.',
  FIC_PAYMENT_UPDATE_MISMATCH: 'Il contenuto dell’azione non è quello della registrazione preparata: non si scrive nulla.',
  FIC_PAYMENT_INSTALLMENT_NOT_OPEN:
    'La rata non è più aperta (pagata, stornata o rimossa dopo la preparazione): non si scrive nulla su Fatture in Cloud.',
  FIC_PAYMENT_DOCUMENT_MISSING: 'Il documento non è più presente in Fatture in Cloud: non si scrive nulla.',
  FIC_PAYMENT_ACCOUNT_NOT_LINKED:
    'Il conto di Fatture in Cloud scelto non è più disponibile o il conto del movimento non vi è più collegato: non si scrive nulla. Preparane una nuova.',
  PROPOSAL_ATTACHMENT_CHANGED:
    "Il PDF dell'offerta salvato non è più quello approvato (manca, o nome, dimensione o impronta sono diversi): l'email non parte e la versione torna in bozza. Preparane una nuova.",
};

/** Frase di un controllo; un codice che l'interfaccia non conosce si dice per quello che è. */
export const preconditionText = (code: string | null): string | null =>
  code === null ? null : (PRECONDITION_TEXT[code] ?? 'Controllo senza descrizione nell’interfaccia: vedi il codice.');

/**
 * Esiti di un'azione registrati nell'audit (`action_result`, campo `status` del dettaglio), in parole. Uno stato che
 * l'interfaccia non conosce si mostra con il suo codice.
 */
export const ACTION_RESULT_STATUS: Record<string, string> = {
  PROVIDER_NOT_REGISTERED: 'Non partita: il worker non aveva il collegamento con il servizio esterno (fornitore non registrato)',
  PRECONDITION_FAILED: 'Non partita: un controllo prima della prenotazione non era soddisfatto',
  CANCELLED: 'Annullata prima di partire',
  CONFLICT: "Conflitto: la stessa chiave era già nel registro con un'altra azione",
  READ_COMPLETED: 'Lettura riuscita',
  READ_FAILED: 'Lettura non riuscita',
  COMPLETED: 'Eseguita',
  FAILED: 'Fallita',
  UNKNOWN: 'Esito incerto',
};

// ——— Notifiche Telegram ———

/**
 * Codici d'errore dell'invio di una notifica Telegram (fornitore `telegram`, worker e Tool Gateway), in parole. Arrivano
 * negli avvisi (`lastErrorCode`, `message.errorCode`, `blockedCode`) e nello stato del collegamento (`reconfigureCode`).
 * Copre i codici di `RECONFIGURE_SEND_ERRORS` e `TRANSIENT_SEND_ERRORS` di packages/core (lo verifica
 * governance-labels.test.ts). Le regole del Governor si dicono con `ruleText`.
 */
export const NOTIFICATION_ERROR_TEXT: Record<string, string> = {
  RATE_LIMITED: 'Telegram ha chiesto di rallentare (limite di invio): il messaggio non è partito.',
  UNAUTHORIZED: 'Telegram ha rifiutato il token del bot (non valido o revocato).',
  BOT_BLOCKED: 'Il bot è stato bloccato nella conversazione, o non può più scriverci.',
  CHAT_NOT_FOUND: 'Per Telegram la conversazione non esiste (più).',
  CHAT_UNAVAILABLE: "L'utente Telegram della conversazione è disattivato.",
  NOT_CONFIGURED: 'Il worker non aveva un token del bot e una conversazione validi.',
  RECONFIGURE_REQUIRED: 'Il bot va riconfigurato: finché non lo fai le notifiche non partono.',
  REQUEST_REJECTED: 'Telegram ha rifiutato il messaggio.',
  SERVER_ERROR: 'Telegram non era disponibile: esito incerto.',
  TIMEOUT: 'Telegram non ha risposto in tempo: esito incerto.',
  NOT_SENT: 'Telegram non raggiunto: la richiesta non è partita, nessun messaggio inviato. L’avviso riparte da solo con un messaggio nuovo.',
  NETWORK: 'Telegram non era raggiungibile (errore di rete): esito incerto.',
  RESPONSE_INVALID: 'Telegram ha risposto in modo inatteso: esito incerto.',
  PROVIDER_ERROR: 'Errore del servizio senza un codice riconosciuto.',
  PROVIDER_NOT_REGISTERED: 'Il worker non aveva il collegamento con Telegram (fornitore non registrato).',
  CONFLICT: "La stessa chiave era già nel registro con un'altra azione: il messaggio non è partito.",
  MANUAL_RECONCILIATION: 'Chiuso a mano nel registro delle azioni come non avvenuto.',
  NOTHING_TO_SEND: 'Al momento dell’invio non restava nulla da avvisare: nessun messaggio.',
};

/** Frase di un codice d'errore delle notifiche; le regole del Governor con `ruleText`, gli altri per quello che sono. */
export function notificationErrorText(code: string | null): string | null {
  if (code === null) return null;
  return NOTIFICATION_ERROR_TEXT[code] ?? RULE_TEXT[code] ?? 'Codice senza descrizione nell’interfaccia: vedi il codice.';
}

// ——— Audit ———

export const AUDIT_KIND: Record<AuditKind, string> = {
  governor_decision: 'Decisione del Governor',
  action_result: "Esito di un'azione",
  reconciliation: 'Verifica presso il fornitore',
  reconciliation_requested: 'Verifica chiesta',
  reconciliation_manual: 'Chiusura a mano',
  policy_changed: 'Policy modificata',
  policy_change_rejected: 'Modifica della policy rifiutata',
  emergency_stop_activated: 'Arresto di emergenza attivato',
  emergency_stop_released: 'Arresto di emergenza tolto',
  approval_requested: 'Consenso chiesto',
  approval_approved: 'Consenso dato',
  approval_rejected: 'Richiesta rifiutata',
  approval_revoked: 'Consenso revocato',
  approval_consumed: 'Consenso usato',
  approval_expired: 'Consenso scaduto',
  approval_requeued: 'Esecuzione rilanciata',
  approval_presented: 'Richiesta presentata',
  model_catalog_changed: 'Catalogo dei modelli modificato',
  model_assignment_changed: 'Modello di un agente cambiato',
  model_override_created: 'Forzatura della classe dei dati',
  model_override_revoked: 'Forzatura revocata',
  model_budget_changed: 'Tetto di spesa dei modelli cambiato',
  agent_budget_changed: 'Tetto di spesa di un agente cambiato',
  agent_report_schedule_changed: 'Pianificazione di un rapporto cambiata',
  model_comparison_created: 'Confronto tra modelli creato',
  model_comparison_revealed: 'Nomi di un confronto scoperti',
  model_comparison_cancelled: 'Confronto tra modelli annullato',
  internal_cost_changed: 'Costo interno cambiato',
  agent_report_verdict: 'Giudizio su un rapporto',
  manual_baseline_changed: 'Riferimento manuale di un compito cambiato',
  gate_decision_recorded: 'Verbale di un gate firmato',
  backup_settings_changed: 'Impostazioni dei backup cambiate',
  retention_settings_changed: 'Giorni di conservazione cambiati',
  delegation_evaluated: 'Uso di una delega valutato',
  agent_task_taken_over: 'Compito preso in carico',
  commercial_chain_started: 'Catena commerciale avviata',
  commercial_chain_cancelled: 'Catena commerciale annullata',
  agent_action_proposed: 'Azione proposta da un agente in un compito',
};

export const ACTOR_KIND: Record<'owner' | 'agent' | 'system', string> = {
  owner: 'Proprietario',
  agent: 'Agente',
  system: 'Sistema',
};

// ——— Registro delle azioni ———

export const LEDGER_STATUS: Record<LedgerStatus, Label & { text: string }> = {
  PENDING: { label: 'In coda', tone: 'neutral', text: 'Prenotata, non ancora partita.' },
  EXECUTING: { label: 'In corso', tone: 'medium', text: 'La chiamata al servizio esterno è partita e non ha ancora risposto.' },
  COMPLETED: { label: 'Completata', tone: 'success', text: 'Il servizio esterno ha confermato l\'esito.' },
  FAILED: { label: 'Fallita', tone: 'neutral', text: 'Il servizio esterno ha risposto con un errore: l\'effetto non c\'è stato.' },
  UNKNOWN: {
    label: 'Esito incerto',
    tone: 'danger',
    text: "La chiamata è partita ma non si sa se l'effetto è avvenuto (per esempio la rete è caduta prima della risposta). I nuovi tentativi automatici sono bloccati: si chiarisce con una verifica presso il fornitore o, se questa non conclude, con la tua chiusura a mano con prova.",
  },
  RECONCILING: {
    label: 'In riconciliazione',
    tone: 'orange',
    text: "Il worker sta verificando presso il servizio esterno se l'effetto è avvenuto. Fino all'esito resta bloccata.",
  },
  CANCELLED: { label: 'Annullata', tone: 'neutral', text: 'Fermata prima di partire (per esempio dall\'arresto di emergenza).' },
};

/** Stati da chiarire, mostrati in cima al registro. */
export const ATTENTION_STATUSES: readonly LedgerStatus[] = ['UNKNOWN', 'RECONCILING'];

// ——— Tetto giornaliero delle richieste di consenso ———

/** Come una richiesta di consenso è arrivata davanti al proprietario (`presentation` dell'API). */
export const APPROVAL_PRESENTATION: Record<ApprovalPresentationValue, string> = {
  cap: 'Presentata entro il tetto del giorno',
  urgent: 'Presentata subito perché urgente, fuori dal tetto',
  owner_early: 'Guardata prima da te, fuori dal tetto',
};

/** Codici dell'API sulla presentazione, in parole (non sono regole del Governor: non stanno in `RULE_TEXT`). */
export const APPROVAL_PRESENTATION_CODE_TEXT: Readonly<Record<string, string>> = {
  APPROVAL_NOT_PRESENTED: 'La richiesta è in coda per il tetto giornaliero: si decide solo dopo che è stata presentata.',
  APPROVAL_ALREADY_PRESENTED: 'La richiesta era già stata presentata, oppure non è più in attesa.',
};

/**
 * Tetto giornaliero dalla policy, in parole: «5 al giorno (proposto, non approvato)» se la policy non lo fissa.
 * Il valore proposto è quello della regola 6, applicato comunque come tetto.
 */
export function dailyCapText(limits: { dailyDecisionCap: number; dailyDecisionCapIsProposed: boolean }): string {
  const value = `${limits.dailyDecisionCap} ${limits.dailyDecisionCap === 1 ? 'richiesta' : 'richieste'} al giorno`;
  return limits.dailyDecisionCapIsProposed ? `${value} (proposto, non approvato: la policy non lo fissa)` : `${value} (fissato nella policy)`;
}

// ——— Policy ———

export const CHANGE_KIND: Record<PolicyVersionResponse['changeKind'], Label> = {
  loosening: { label: 'Allentamento', tone: 'warning' },
  restriction: { label: 'Restrizione', tone: 'success' },
};

/** Autore di una versione della policy. */
export function policyAuthor(version: Pick<PolicyVersionResponse, 'actorKind' | 'actorAgentKey'>): string {
  return version.actorKind === 'owner' ? 'Proprietario' : `Agente ${version.actorAgentKey ?? 'sconosciuto'}`;
}

// ——— Importi ———

/** Centesimi in euro, in formato italiano: 150 → "1,50 €". */
export function centsText(cents: number): string {
  return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' }).format(cents / 100);
}
