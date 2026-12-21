import type { CommissionRuleCode } from '@iconweave/core';
import type {
  ActionErrorCode,
  AgentTaskErrorCode,
  BackupApiErrorCode,
  RetentionApiErrorCode,
  BankErrorCode,
  CommercialChainErrorCode,
  ExpenseErrorCode,
  FicEmailErrorCode,
  GateErrorCode,
  InitiativeErrorCode,
  InitiativeJournalErrorCode,
  ModelComparisonErrorCode,
  FicPaymentErrorCode,
  PaymentMatchErrorCode,
} from '@iconweave/contracts';

/**
 * Errori di dominio. Il codice decide la risposta HTTP. Le violazioni delle regole delle provvigioni
 * (`CommissionRuleError` di `@iconweave/core`) arrivano con il loro codice.
 */
export type DomainErrorCode =
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'REFERENCE_INVALID'
  | 'DATA_INVALID'
  | 'STATE_CONFLICT'
  | 'PROPOSAL_STATUS_RESERVED'
  | 'SUPPLIER_KIND_IN_USE'
  // listino e contenuto delle offerte
  | 'SERVICE_ITEM_IN_USE'
  // invio di email
  | 'OUTBOUND_EMAIL_DENIED'
  | 'RECIPIENT_NOT_ALLOWED'
  | 'REMINDER_PENDING'
  | 'NOTHING_OVERDUE'
  | 'TEMPLATE_NOT_CONFIRMED'
  | 'TEMPLATE_INVALID'
  | 'TEMPLATE_VERSION_CONFLICT'
  // invio dell'offerta
  | 'PROPOSAL_NOT_SENDABLE'
  | 'PROPOSAL_SEND_PENDING'
  // notifiche Telegram
  | 'NOTIFICATION_SETTINGS_VERSION_CONFLICT'
  | 'NOTIFICATIONS_NOT_CONFIGURED'
  | 'NOTIFICATION_TEST_PENDING'
  // tema dell'interfaccia
  | 'THEME_VERSION_CONFLICT'
  // un modello per agente
  | 'MODEL_CATALOG_VERSION_CONFLICT'
  | 'MODEL_ASSIGNMENT_VERSION_CONFLICT'
  | 'MODEL_DATA_CLASS_VIOLATION'
  | 'MODEL_FORCE_MISMATCH'
  | 'MODEL_FORCE_NOT_NEEDED'
  | 'MODEL_INACTIVE'
  | 'MODEL_REGION_UNKNOWN'
  | 'MODEL_CAPABILITY_MISSING'
  | 'MODEL_OVERRIDE_ALREADY_REVOKED'
  | 'MODEL_OVERRIDE_NOT_RENEWABLE'
  | 'MODEL_BUDGET_VERSION_CONFLICT'
  | 'MODEL_BUDGET_INVALID'
  | 'AGENT_BUDGET_VERSION_CONFLICT'
  | 'AGENT_BUDGET_INVALID'
  | 'INTERNAL_COST_VERSION_CONFLICT'
  | 'INTERNAL_COST_INVALID'
  // rapporti degli agenti
  | 'AGENT_REPORT_PENDING'
  | 'AGENT_REPORT_TASK_NOT_ALLOWED'
  | 'AGENT_REPORT_AGENT_MISSING'
  | 'AGENT_REPORT_ALREADY_SCHEDULED'
  | 'AGENT_REPORT_SCHEDULE_CHANGED'
  | 'AGENT_REPORT_SCHEDULE_VERSION_CONFLICT'
  | 'AGENT_REPORT_SCHEDULE_BLOCKED'
  | 'AGENT_REPORT_SUBJECT_REQUIRED'
  | 'AGENT_REPORT_PERIOD_REQUIRED'
  | 'AGENT_REPORT_PERIOD_NOT_ALLOWED'
  | 'AGENT_REPORT_PERIOD_INVALID'
  | 'AGENT_REPORT_SUBJECT_NOT_ALLOWED'
  | 'AGENT_REPORT_SUBJECT_NOT_FOUND'
  | 'AGENT_REPORT_SUBJECT_NOT_PENDING'
  | 'AGENT_REPORT_SUBJECT_CLOSED'
  | 'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE'
  | 'AGENT_REPORT_NOTHING_TO_REVIEW'
  | 'AGENT_REPORT_SUBJECT_NOT_OPEN'
  | 'AGENT_REPORT_SUBJECT_AGENT_MISMATCH'
  | 'AGENT_REPORT_HEARTBEAT_NOT_DUE'
  | 'AGENT_REPORT_HEARTBEAT_OFF'
  | 'AGENT_REPORT_DELEGATION_NOT_VALID'
  // compiti degli agenti e battito
  | AgentTaskErrorCode
  // giudizio del proprietario e riferimento manuale (costo degli agenti)
  | 'AGENT_REPORT_VERDICT_VERSION_CONFLICT'
  | 'AGENT_REPORT_NOT_COMPLETED'
  // riscontro dell'audit sulle affermazioni del CEO (puntata 79)
  | 'AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE'
  // ripresa di un rapporto interrotto (puntata 65)
  | 'AGENT_REPORT_NOT_INTERRUPTED'
  | 'AGENT_REPORT_ALREADY_RESUMED'
  | 'MANUAL_BASELINE_VERSION_CONFLICT'
  | 'MANUAL_BASELINE_INVALID'
  // confronto tra modelli (D03)
  | ModelComparisonErrorCode
  // catena commerciale (puntata 82)
  | CommercialChainErrorCode
  // registro delle iniziative (tetti della regola 6)
  | InitiativeErrorCode
  // diario delle iniziative
  | InitiativeJournalErrorCode
  // verbali dei gate G1–G5
  | GateErrorCode
  // conti bancari ed estratti conto
  | BankErrorCode
  // riconciliazione delle rate con i movimenti
  | PaymentMatchErrorCode
  // incassi, pagamenti e storni su Fatture in Cloud
  | FicPaymentErrorCode
  // scelta tra gli indirizzi trovati in Fatture in Cloud
  | FicEmailErrorCode
  // spese: classificazione delle uscite e spese a mano
  | ExpenseErrorCode
  // azioni logiche (verifica di un'azione mai arrivata al registro)
  | ActionErrorCode
  // backup cifrati e prova di ripristino
  | BackupApiErrorCode
  | RetentionApiErrorCode
  // flusso degli eventi in tempo reale: troppi flussi aperti per la stessa sessione
  | 'EVENT_STREAM_LIMIT'
  | CommissionRuleCode;

const statusByCode: Record<DomainErrorCode, number> = {
  NOT_FOUND: 404,
  DUPLICATE: 409,
  REFERENCE_INVALID: 422,
  DATA_INVALID: 422,
  STATE_CONFLICT: 409,
  PROPOSAL_STATUS_RESERVED: 422,
  // l'agente di vendita ha ancora accordi, provvigioni, pagamenti o trattative: non torna fornitore
  SUPPLIER_KIND_IN_USE: 409,
  // voce del listino già usata in un'offerta: codice, importo, valuta e unità bloccati
  SERVICE_ITEM_IN_USE: 409,
  // troppi flussi degli eventi aperti dalla stessa sessione (schede del browser)
  EVENT_STREAM_LIMIT: 429,
  // backup: una sola esecuzione alla volta per tutto il database (corpo con `runId`); worker senza chiave, cartella o
  // comandi (corpo con `issues`); copia non provabile (non riuscita, file tolto); impostazioni cambiate da un'altra
  // pagina; valore non ammesso (`field`)
  BACKUP_RUN_PENDING: 409,
  BACKUP_NOT_CONFIGURED: 409,
  BACKUP_NOT_RESTORABLE: 409,
  BACKUP_SETTINGS_VERSION_CONFLICT: 409,
  BACKUP_SETTINGS_INVALID: 422,
  // conservazione: una sola pulizia alla volta per azienda (corpo con `runId`); senza impostazioni nessuna pulizia;
  // impostazioni cambiate da un'altra pagina; valore non ammesso (`field`)
  RETENTION_RUN_PENDING: 409,
  RETENTION_SETTINGS_MISSING: 409,
  RETENTION_SETTINGS_VERSION_CONFLICT: 409,
  RETENTION_SETTINGS_INVALID: 422,
  // il Governor nega l'invio (per esempio capability mancante): nessuna email, nessuna richiesta di consenso
  OUTBOUND_EMAIL_DENIED: 422,
  // destinatario che non è l'indirizzo del record in anagrafica
  RECIPIENT_NOT_ALLOWED: 422,
  // il cliente ha già un sollecito in attesa di consenso
  REMINDER_PENDING: 409,
  NOTHING_OVERDUE: 422,
  // nessuna versione confermata del modello del sollecito
  TEMPLATE_NOT_CONFIRMED: 409,
  TEMPLATE_INVALID: 422,
  TEMPLATE_VERSION_CONFLICT: 409,
  // versione dell'offerta che non si può inviare (senza oggetto, testo o voci, validità passata, trattativa chiusa,
  // non in bozza, testo oltre i tetti): `field` dice quale dato
  PROPOSAL_NOT_SENDABLE: 422,
  // la versione aspetta già il consenso di una sua email: una sola alla volta
  PROPOSAL_SEND_PENDING: 409,
  // preferenze delle notifiche cambiate da un'altra pagina: rileggerle
  NOTIFICATION_SETTINGS_VERSION_CONFLICT: 409,
  // il worker non ha dichiarato le notifiche configurate (token o conversazione mancanti)
  NOTIFICATIONS_NOT_CONFIGURED: 409,
  // un avviso di prova è già in attesa o in invio
  NOTIFICATION_TEST_PENDING: 409,
  // tema dell'interfaccia cambiato da un'altra pagina: rileggerlo
  THEME_VERSION_CONFLICT: 409,
  // voce del catalogo cambiata da un'altra pagina: rileggerla
  MODEL_CATALOG_VERSION_CONFLICT: 409,
  // assegnazione cambiata nel frattempo (o scritta in concorrenza): rileggerla
  MODEL_ASSIGNMENT_VERSION_CONFLICT: 409,
  // la classe dei dati di un compito non ammette la voce: serve la forzatura confermata (corpo con `violations`)
  MODEL_DATA_CLASS_VIOLATION: 409,
  // le violazioni confermate non coincidono con quelle calcolate adesso (corpo con `violations`)
  MODEL_FORCE_MISMATCH: 409,
  // forzatura chiesta senza nulla da forzare: richiesta sbagliata
  MODEL_FORCE_NOT_NEEDED: 400,
  MODEL_INACTIVE: 422,
  MODEL_REGION_UNKNOWN: 422,
  MODEL_CAPABILITY_MISSING: 422,
  MODEL_OVERRIDE_ALREADY_REVOKED: 409,
  // corpo con `blockedBy`
  MODEL_OVERRIDE_NOT_RENEWABLE: 409,
  MODEL_BUDGET_VERSION_CONFLICT: 409,
  MODEL_BUDGET_INVALID: 422,
  AGENT_BUDGET_VERSION_CONFLICT: 409,
  AGENT_BUDGET_INVALID: 422,
  INTERNAL_COST_VERSION_CONFLICT: 409,
  INTERNAL_COST_INVALID: 422,
  // un rapporto dello stesso compito è già in coda o in corso (corpo con `reportId`)
  AGENT_REPORT_PENDING: 409,
  // compito che non produce rapporti (`field: 'taskKey'`)
  AGENT_REPORT_TASK_NOT_ALLOWED: 422,
  // l'agente del compito non è registrato nell'azienda
  AGENT_REPORT_AGENT_MISSING: 422,
  // solo per i rapporti pianificati (il worker li gestisce da sé): qui per completezza della traduzione
  AGENT_REPORT_ALREADY_SCHEDULED: 409,
  AGENT_REPORT_SCHEDULE_CHANGED: 409,
  // pianificazione cambiata da un'altra pagina: rileggerla
  AGENT_REPORT_SCHEDULE_VERSION_CONFLICT: 409,
  // accensione impossibile adesso (tetto di spesa, agente, modello): corpo con `blockers`
  AGENT_REPORT_SCHEDULE_BLOCKED: 422,
  // qualificazione di un lead: il lead è obbligatorio (`field: 'leadId'`), vietato per gli altri compiti, e deve
  // esistere nell'azienda (riferimento inesistente ⇒ 422 come per gli altri riferimenti)
  AGENT_REPORT_SUBJECT_REQUIRED: 422,
  AGENT_REPORT_PERIOD_REQUIRED: 422,
  AGENT_REPORT_PERIOD_NOT_ALLOWED: 422,
  AGENT_REPORT_PERIOD_INVALID: 422,
  AGENT_REPORT_SUBJECT_NOT_ALLOWED: 422,
  AGENT_REPORT_SUBJECT_NOT_FOUND: 422,
  // smistamento della posta: il candidato è già stato accettato o scartato (`field: 'mailCandidateId'`)
  AGENT_REPORT_SUBJECT_NOT_PENDING: 422,
  // trattativa chiusa (vinta o persa): niente bozza d'offerta
  AGENT_REPORT_SUBJECT_CLOSED: 422,
  AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE: 422,
  AGENT_REPORT_NOTHING_TO_REVIEW: 422,
  // aggiornamento su un compito solo proposto, o di un altro agente
  AGENT_REPORT_SUBJECT_NOT_OPEN: 422,
  AGENT_REPORT_SUBJECT_AGENT_MISMATCH: 422,
  // solo del giro del battito (mai da una richiesta dell'API)
  AGENT_REPORT_HEARTBEAT_NOT_DUE: 409,
  AGENT_REPORT_HEARTBEAT_OFF: 409,
  AGENT_REPORT_DELEGATION_NOT_VALID: 409,
  // compiti: concluso (contenuto fermo, niente note), versione cambiata da un'altra pagina, transizione fuori ciclo,
  // motivo mancante, agente non attivo; battito: versione cambiata, acceso senza intervallo
  AGENT_TASK_NOT_EDITABLE: 409,
  AGENT_TASK_VERSION_CONFLICT: 409,
  AGENT_TASK_TRANSITION_NOT_ALLOWED: 409,
  AGENT_TASK_REASON_REQUIRED: 422,
  AGENT_TASK_CLOSED: 409,
  AGENT_TASK_CLOSURE_NOT_PENDING: 409,
  // risposte alle domande (puntata 98): nessuna domanda aperta in quell'aggiornamento; risposte da correggere
  AGENT_TASK_QUESTIONS_NOT_OPEN: 409,
  AGENT_TASK_ANSWERS_INVALID: 422,
  AGENT_TASK_AGENT_INACTIVE: 422,
  AGENT_TASK_HEARTBEAT_VERSION_CONFLICT: 409,
  AGENT_TASK_HEARTBEAT_INVALID: 422,
  AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED: 422,
  AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED: 422,
  // presa in carico: solo una volta e solo di un compito aperto con una delega
  AGENT_TASK_NOT_DELEGATED: 409,
  AGENT_TASK_ALREADY_TAKEN_OVER: 409,
  // conversazione nel compito (puntata 87): si risponde solo a un aggiornamento completato dello stesso compito
  AGENT_TASK_REPLY_NOT_ALLOWED: 422,
  // sotto-compiti (puntata 88): padre già figlio, concluso, o stesso agente del padre o di un figlio
  AGENT_TASK_PARENT_NOT_ALLOWED: 422,
  // giudizio cambiato da un'altra pagina: rileggerlo
  AGENT_REPORT_VERDICT_VERSION_CONFLICT: 409,
  // si giudica solo un rapporto completato: in coda, in corso, negato o non riuscito è un conflitto di stato
  AGENT_REPORT_NOT_COMPLETED: 409,
  // il riscontro dell'audit riguarda solo i rapporti del CEO
  AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE: 422,
  // Solo un rapporto chiuso da un'interruzione si chiede di nuovo; una sola ripresa per rapporto.
  AGENT_REPORT_NOT_INTERRUPTED: 409,
  AGENT_REPORT_ALREADY_RESUMED: 409,
  // riferimento manuale cambiato da un'altra pagina: rileggerlo
  MANUAL_BASELINE_VERSION_CONFLICT: 409,
  MANUAL_BASELINE_INVALID: 422,
  // confronto tra modelli: voci o condizioni generali che lo fermano (corpo con `blockers` ed `entryBlockers`)
  MODEL_COMPARISON_BLOCKED: 422,
  // prezzi o cambio cambiati dopo l'anteprima: rileggerla
  MODEL_COMPARISON_COST_CHANGED: 409,
  COMMERCIAL_CHAIN_BLOCKED: 422,
  COMMERCIAL_CHAIN_RUNNING: 409,
  COMMERCIAL_CHAIN_COST_CHANGED: 409,
  COMMERCIAL_CHAIN_CAP_BELOW_MAX: 422,
  COMMERCIAL_CHAIN_NOT_RUNNING: 409,
  MODEL_COMPARISON_CAP_BELOW_MAX: 422,
  MODEL_COMPARISON_NOT_CANCELLABLE: 409,
  MODEL_COMPARISON_ALREADY_REVEALED: 409,
  MODEL_COMPARISON_REVEAL_NOT_CONFIRMED: 422,
  MODEL_COMPARISON_NOT_VOTABLE: 409,
  MODEL_COMPARISON_VOTE_INVALID: 422,
  MODEL_COMPARISON_VOTE_VERSION_CONFLICT: 409,
  // iniziative: contenuto fermo fuori da DRAFT, PROPOSED, EVALUATING; versione cambiata da un'altra pagina
  INITIATIVE_NOT_EDITABLE: 409,
  INITIATIVE_VERSION_CONFLICT: 409,
  // transizione non nel ciclo, o da uno stato finale
  INITIATIVE_TRANSITION_NOT_ALLOWED: 409,
  // requisiti mancanti per entrare nello stato (corpo con `blockers`, `field` = il primo)
  INITIATIVE_REQUIREMENTS_MISSING: 422,
  // tetti della regola 6 (corpo con `counts: {cap, used}`): rifiutato, mai in coda
  INITIATIVE_DAILY_CAP_REACHED: 409,
  INITIATIVE_RESEARCH_CAP_REACHED: 409,
  // diario: iniziativa non in AUTHORIZED, IN_PROGRESS, BLOCKED o UNDER_REVIEW (corpo con `status`)
  INITIATIVE_JOURNAL_CLOSED: 409,
  // dato ben formato ma non ammesso (giorno della spesa nel futuro, `field: 'spentOn'`)
  INITIATIVE_JOURNAL_INVALID: 422,
  // si storna solo una spesa
  INITIATIVE_JOURNAL_NOT_REVERSIBLE: 422,
  // la spesa ha già il suo storno
  INITIATIVE_JOURNAL_ALREADY_REVERSED: 409,
  // verbali dei gate: versione del gate cambiata da un'altra pagina
  ACTION_NOT_EXECUTED: 409,
  GATE_DECISION_VERSION_CONFLICT: 409,
  // Go con evidenze del sistema non soddisfatte non confermate tutte (corpo con `unmet`, l'elenco esatto)
  GATE_UNMET_NOT_ACKNOWLEDGED: 422,
  // evidenza attestata sconosciuta, non del proprietario o ripetuta
  GATE_ATTESTATION_INVALID: 422,
  // campo incoerente con la decisione o con le date (`field`)
  GATE_DECISION_INVALID: 422,
  // conti bancari: IBAN che non passa il controllo (`field: 'iban'`); IBAN fisso dopo il primo estratto
  BANK_ACCOUNT_IBAN_INVALID: 422,
  BANK_ACCOUNT_IBAN_LOCKED: 409,
  // estratto di un conto non registrato o non attivo (corpo con `ibanMasked` e `statementIndex`)
  BANK_ACCOUNT_UNKNOWN: 422,
  // file che non si legge (corpo con `reason`, uno di `BANK_STATEMENT_ERROR_REASONS`, e `details`)
  BANK_STATEMENT_INVALID: 422,
  // stesso file già caricato (corpo con `importId` del caricamento di prima, se noto)
  BANK_STATEMENT_DUPLICATE: 409,
  BANK_STATEMENT_FILE_NAME_INVALID: 422,
  // profilo di lettura CSV o Excel cambiato nel frattempo (`field: 'expectedVersion'`, o al caricamento senza campo)
  BANK_PROFILE_VERSION_CONFLICT: 409,
  // file CSV o Excel su un conto senza profilo di lettura per quel formato (`field: 'accountId'`, corpo con `format`)
  BANK_PROFILE_MISSING: 422,
  // conto PayPal: IBAN o identificativo del conto commerciante incoerenti col tipo (`field`)
  BANK_ACCOUNT_KIND_MISMATCH: 422,
  // nome di un conto PayPal o identificativo del conto commerciante già usati (`field`)
  BANK_ACCOUNT_DUPLICATE: 409,
  // formato non ammesso per il tipo del conto (CAMT.053 su un conto PayPal; `field: 'accountId'`)
  BANK_STATEMENT_FORMAT_NOT_ALLOWED: 422,
  // giroconti: un movimento è già in un giroconto confermato, coppia già scartata o giroconto non annullabile
  INTERNAL_TRANSFER_CONFLICT: 409,
  // i due movimenti non formano un giroconto (corpo con `reasons`)
  INTERNAL_TRANSFER_INVALID: 422,
  // riconciliazione: coppie non ammesse o forma sbagliata (corpo con `reasons`, `field`)
  PAYMENT_MATCH_INVALID: 422,
  // importo oltre il totale del movimento o della rata (`field`, `limit`, `available`)
  PAYMENT_MATCH_AMOUNT_TOO_HIGH: 422,
  // importo oltre il residuo: qualcosa è già assegnato (`field`, `limit`, `available`)
  PAYMENT_MATCH_RESIDUAL_EXCEEDED: 409,
  // annullamento di un abbinamento non confermato, proposta già scartata
  PAYMENT_MATCH_CONFLICT: 409,
  // Fatture in Cloud: negata dal Governor (`ruleCode`), rata che non lo permette (`blockers`), richiesta già attiva
  FIC_PAYMENT_DENIED: 422,
  FIC_PAYMENT_NOT_ALLOWED: 422,
  FIC_PAYMENT_PENDING: 409,
  // indirizzo non tra quelli trovati (`field: 'address'`); la scheda ha già un'email, non si sovrascrive
  FIC_EMAIL_NOT_AN_OPTION: 422,
  FIC_EMAIL_ALREADY_SET: 409,
  // spese: categoria non sceglibile, movimento non classificabile o non ammesso come pagamento, giorno nel futuro (422);
  // versione cambiata, esito già presente o assente, spesa già annullata (409)
  EXPENSE_CATEGORY_INVALID: 422,
  EXPENSE_NOT_CLASSIFIABLE: 422,
  EXPENSE_CLASSIFICATION_VERSION_CONFLICT: 409,
  EXPENSE_ALREADY_CLASSIFIED: 409,
  EXPENSE_NOT_CLASSIFIED: 409,
  EXPENSE_PAYMENT_NOT_ALLOWED: 422,
  EXPENSE_DATE_INVALID: 422,
  EXPENSE_ALREADY_CANCELLED: 409,
  // aliquota presunta della categoria: non ammessa (422), cambiata da un'altra pagina (409)
  EXPENSE_VAT_RATE_INVALID: 422,
  EXPENSE_VAT_RATE_VERSION_CONFLICT: 409,
  AMOUNT_INVALID: 422,
  RATE_INVALID: 422,
  MEASURE_INVALID: 422,
  REVERSALS_EMPTY: 422,
  COMMISSION_REPEATED: 422,
  COMMISSION_NOT_REVERSIBLE: 422,
  REVERSAL_EXCEEDS_RESIDUAL: 422,
  PAYMENT_ITEMS_EMPTY: 422,
  // la riga c'è ma, nel suo stato, non si paga: conflitto di stato
  COMMISSION_NOT_PAYABLE: 409,
  COMMISSION_OTHER_AGENT: 422,
  CURRENCY_MISMATCH: 422,
  PAYMENT_EXCEEDS_RESIDUAL: 422,
  PAYMENT_TOTAL_MISMATCH: 422,
};

export class DomainError extends Error {
  readonly status: number;

  constructor(
    readonly code: DomainErrorCode,
    message: string,
    /** Campo della richiesta coinvolto, se c'è. */
    readonly field?: string,
    /** Conteggi che spiegano il rifiuto (`ErrorResponse.counts`), se ci sono. */
    readonly counts?: Readonly<Record<string, number>>,
    /** Regola del Governor che ha negato (`ErrorResponse.ruleCode`), se c'è. */
    readonly ruleCode?: string,
    /** Altri campi del corpo della risposta (per esempio `violations` o `blockedBy`), mai sopra quelli comuni. */
    readonly extra?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'DomainError';
    this.status = statusByCode[code];
  }
}

/** Record assente, oppure di un'altra azienda: le due cose non si distinguono. */
export const notFound = (message: string) => new DomainError('NOT_FOUND', message);

/** Riferimento nel corpo della richiesta a un record inesistente (o di un'altra azienda). */
export const invalidReference = (field: string, message: string) =>
  new DomainError('REFERENCE_INVALID', message, field);
