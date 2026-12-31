// Nomi in italiano, colori e testi di fatture importate, rate, importazioni e stato del collegamento a Fatture in
// Cloud. Saldo e stato di pagamento li calcola l'API (vista `invoice_balances`): qui si sceglie solo come mostrarli.
// Provato in invoice-labels.test.ts.
import type {
  FicConnectionResponse,
  ImportCounts,
  ImportOutcomeCode,
  ImportStatus,
  ImportTrigger,
  ImportWarningCode,
  InstallmentStatus,
  InvoiceDirection,
  InvoiceDocumentType,
  InvoicePaymentStatus,
  InvoiceResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { operationLabel, ruleText } from './governance-labels';
import { SYSTEM_SLEPT_TEXT } from './system-sleep-labels';

// ——— Documenti ———

export const INVOICE_DIRECTION: Record<InvoiceDirection, { tab: string; adjective: string }> = {
  issued: { tab: 'Emesse', adjective: 'emessa' },
  received: { tab: 'Ricevute', adjective: 'ricevuta' },
};

export const DOCUMENT_TYPE: Record<InvoiceDocumentType, { label: string; filter: string }> = {
  invoice: { label: 'Fattura', filter: 'Fatture' },
  credit_note: { label: 'Nota di credito', filter: 'Note di credito' },
};

/** "Fattura emessa", "Nota di credito ricevuta". */
export const documentLabel = (direction: InvoiceDirection, type: InvoiceDocumentType): string =>
  `${DOCUMENT_TYPE[type].label} ${INVOICE_DIRECTION[direction].adjective}`;

const INVOICE_PAYMENT: Record<InvoiceDirection, Record<InvoicePaymentStatus, Label>> = {
  issued: {
    unpaid: { label: 'Da incassare', tone: 'warning' },
    partial: { label: 'Incassata in parte', tone: 'medium' },
    paid: { label: 'Incassata', tone: 'success' },
    reversed: { label: 'Stornata', tone: 'neutral' },
  },
  received: {
    unpaid: { label: 'Da pagare', tone: 'warning' },
    partial: { label: 'Pagata in parte', tone: 'medium' },
    paid: { label: 'Pagata', tone: 'success' },
    reversed: { label: 'Stornata', tone: 'neutral' },
  },
};

/**
 * Le note di credito sono salvate con importi positivi e, senza rate, risultano «non pagate» per il loro totale:
 * non sono un credito da incassare né un debito. Etichetta neutra, che riporta lo stato dell'API senza allarme.
 */
const CREDIT_NOTE_PAYMENT: Record<InvoicePaymentStatus, Label> = {
  unpaid: { label: 'Nota di credito', tone: 'neutral' },
  partial: { label: 'Nota di credito · rate in parte regolate', tone: 'neutral' },
  paid: { label: 'Nota di credito · rate regolate', tone: 'neutral' },
  reversed: { label: 'Nota di credito · stornata', tone: 'neutral' },
};

/**
 * Stato di pagamento dell'API, come si mostra per verso e tipo del documento. «Stornata» (`reversed`: tutte le rate
 * valide stornate in Fatture in Cloud) è neutra e distinta da «Da incassare» e «Da pagare»: non è aperta, dovuto e
 * residuo valgono 0.
 */
export function paymentStatusLabel(direction: InvoiceDirection, type: InvoiceDocumentType, status: InvoicePaymentStatus): Label {
  return type === 'credit_note' ? CREDIT_NOTE_PAYMENT[status] : INVOICE_PAYMENT[direction][status];
}

/** Nomi al plurale per il filtro dell'elenco. */
export function paymentStatusFilterLabel(direction: InvoiceDirection, status: InvoicePaymentStatus): string {
  const issued = direction === 'issued';
  if (status === 'unpaid') return issued ? 'Da incassare' : 'Da pagare';
  if (status === 'partial') return issued ? 'Incassate in parte' : 'Pagate in parte';
  if (status === 'reversed') return 'Stornate';
  return issued ? 'Incassate' : 'Pagate';
}

/** Spiegazione nella scheda di un documento stornato (`reversed`). */
export const REVERSED_NOTE =
  'Tutte le rate valide di questo documento sono stornate in Fatture in Cloud: non è da incassare né da pagare, e dovuto e residuo valgono zero. Un documento con rate stornate e altre rate da pagare o pagate segue le rate non stornate.';

/** Spiegazione breve sotto l'elenco e nella scheda delle note di credito. */
export const CREDIT_NOTE_NOTE =
  'Le note di credito arrivano da Fatture in Cloud con importi positivi e qui sono mostrate in rosso con il segno meno: stornano una fattura e non sono un credito da incassare né un debito da pagare. Senza rate risultano «non pagate» per il loro totale.';

/** Parte decimale come la scrive l'API ("1250.5", "1250.50", "1250"). */
const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Due importi dell'API sono uguali? Confronto sul testo (parte intera senza zeri iniziali, decimali a due cifre),
 * mai in virgola mobile. Un valore che non è un importo non è uguale a nulla.
 */
export function sameAmount(a: string, b: string): boolean {
  const normalize = (value: string): string | null => {
    const match = AMOUNT.exec(value.trim());
    if (!match) return null;
    const integer = (match[1] ?? '0').replace(/^0+(?=\d)/, '');
    return `${integer}.${(match[2] ?? '').padEnd(2, '0')}`;
  };
  const left = normalize(a);
  const right = normalize(b);
  return left !== null && left === right;
}

export interface CounterpartyView {
  label: 'Cliente' | 'Fornitore';
  name: string;
  href: string;
  /** Anagrafica creata dall'importazione: da controllare. */
  createdByImport: boolean;
}

/** Controparte del documento con la sua scheda: il cliente per le emesse, il fornitore per le ricevute. */
export function counterpartyOf(invoice: Pick<InvoiceResponse, 'client' | 'supplier'>): CounterpartyView | null {
  if (invoice.client) {
    return {
      label: 'Cliente',
      name: invoice.client.name,
      href: `/clienti/${encodeURIComponent(invoice.client.id)}`,
      createdByImport: invoice.client.createdByImport,
    };
  }
  if (invoice.supplier) {
    return {
      label: 'Fornitore',
      name: invoice.supplier.name,
      href: `/fornitori/${encodeURIComponent(invoice.supplier.id)}`,
      createdByImport: invoice.supplier.createdByImport,
    };
  }
  return null;
}

// ——— Rate ———

/** Stato di una rata: rimossa (non più nel documento) e stornata si distinguono dalle rate valide. */
export function installmentLabel(payment: { status: InstallmentStatus; removedAt: string | null }, direction: InvoiceDirection): Label {
  if (payment.removedAt !== null) return { label: 'Rimossa', tone: 'neutral' };
  if (payment.status === 'reversed') return { label: 'Stornata', tone: 'neutral' };
  if (payment.status === 'paid') return { label: direction === 'issued' ? 'Incassata' : 'Pagata', tone: 'success' };
  return { label: direction === 'issued' ? 'Da incassare' : 'Da pagare', tone: 'warning' };
}

// ——— Importazioni ———

export const IMPORT_STATUS: Record<ImportStatus, Label> = {
  queued: { label: 'In coda', tone: 'accent' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Completata', tone: 'success' },
  failed: { label: 'Non completata', tone: 'danger' },
  skipped: { label: 'Saltata', tone: 'neutral' },
};

export const IMPORT_TRIGGER: Record<ImportTrigger, string> = {
  manual: 'Avviata dalla dashboard',
  schedule: 'Pianificazione',
};

export const isActiveImport = (status: ImportStatus): boolean => status === 'queued' || status === 'running';

export const IMPORT_OUTCOME: Record<ImportOutcomeCode, string> = {
  NOT_CONFIGURED: 'Collegamento non configurato: il worker non ha la chiave di Fatture in Cloud o l’identificativo dell’azienda.',
  DENIED: 'Lettura negata dal Governor.',
  UNAUTHORIZED: 'Fatture in Cloud ha rifiutato la chiave: non valida, scaduta o revocata, oppure azienda errata.',
  FORBIDDEN: 'Alla chiave mancano i permessi di lettura, oppure la licenza di Fatture in Cloud è scaduta.',
  RATE_LIMITED: 'Limiti di Fatture in Cloud raggiunti: troppe richieste, attesa oltre il tetto o tentativi finiti.',
  NOT_SENT: 'Fatture in Cloud non raggiunto: la richiesta non è partita (rete del computer assente o server non trovato).',
  NETWORK: 'Fatture in Cloud non raggiungibile (rete).',
  TIMEOUT: 'Fatture in Cloud non ha risposto in tempo.',
  SERVER_ERROR: 'Errore del servizio Fatture in Cloud.',
  RESPONSE_INVALID: 'Risposta di Fatture in Cloud non leggibile.',
  REQUEST_REJECTED: 'Fatture in Cloud ha respinto la richiesta.',
  ALREADY_RUNNING: 'Un’altra importazione della stessa azienda era già in corso.',
  INTERNAL: 'Errore interno del worker.',
  WORKER_STOPPED: 'Il worker si è fermato in ordine durante la importazione: chiusa subito, senza un nuovo tentativo.',
  WORKER_LOST: 'Il worker ha smesso di dare segni di vita durante la importazione (arresto imprevisto): chiusa senza un nuovo tentativo.',
  SYSTEM_SLEPT: SYSTEM_SLEPT_TEXT,
};

export const IMPORT_WARNING: Record<ImportWarningCode, string> = {
  DOCUMENT_SKIPPED: 'Documento non importato',
  PAYMENTS_TOTAL_MISMATCH: 'Rate diverse dal totale',
  DOCUMENT_MISSING: 'Documento non più presente in Fatture in Cloud',
  ENTITY_CREATED: 'Anagrafica creata',
  ENTITY_WITHOUT_IDENTIFIER: 'Controparte senza identificativo',
  ENTITY_VAT_CONFLICT: 'Partita IVA già collegata a un altro identificativo',
  PAYMENT_REOPENED: 'Rata tornata da pagare',
  LIST_CHANGED: 'Elenco cambiato durante la lettura',
  WARNINGS_TRUNCATED: 'Altri avvisi solo contati',
  PAYMENT_ACCOUNTS_NOT_READ: 'Conti di pagamento non letti',
  EXPENSE_CATEGORIES_NOT_READ: 'Categorie delle spese non lette',
  CLIENT_EMAILS_NOT_READ: 'Indirizzi dei clienti non letti',
  SUPPLIER_EMAILS_NOT_READ: 'Indirizzi dei fornitori non letti',
  CONTACT_EMAIL_INVALID: 'Indirizzi non validi in Fatture in Cloud',
  CONTACT_EMAIL_MULTIPLE: 'Più indirizzi nello stesso campo',
  CONTACT_EMAIL_ONLY_CERTIFIED: 'Solo la PEC in Fatture in Cloud',
};

/** Conteggi dell'importazione, nell'ordine in cui si mostrano; il plurale serve al riassunto. */
export const IMPORT_COUNT_LABELS: ReadonlyArray<{ key: keyof ImportCounts; label: string; one: string; many: string }> = [
  { key: 'documentsRead', label: 'Documenti letti', one: 'documento letto', many: 'documenti letti' },
  { key: 'documentsCreated', label: 'Nuovi', one: 'nuovo', many: 'nuovi' },
  { key: 'documentsUpdated', label: 'Aggiornati', one: 'aggiornato', many: 'aggiornati' },
  { key: 'documentsUnchanged', label: 'Invariati', one: 'invariato', many: 'invariati' },
  { key: 'documentsSkipped', label: 'Non importati', one: 'non importato', many: 'non importati' },
  { key: 'documentsMissing', label: 'Non più presenti', one: 'non più presente', many: 'non più presenti' },
  { key: 'paymentsRemoved', label: 'Rate rimosse', one: 'rata rimossa', many: 'rate rimosse' },
  { key: 'entitiesCreated', label: 'Anagrafiche create', one: 'anagrafica creata', many: 'anagrafiche create' },
  { key: 'deadlinesCreated', label: 'Scadenze create', one: 'scadenza creata', many: 'scadenze create' },
  { key: 'deadlinesClosed', label: 'Scadenze chiuse', one: 'scadenza chiusa', many: 'scadenze chiuse' },
  { key: 'deadlinesCancelled', label: 'Scadenze annullate', one: 'scadenza annullata', many: 'scadenze annullate' },
  { key: 'emailsFilled', label: 'Email riempite', one: 'email riempita', many: 'email riempite' },
];

const number = (value: number): string => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

/** Riassunto di una riga: i documenti letti sempre, gli altri conteggi solo se non sono zero. */
export function importCountsText(counts: ImportCounts): string {
  return IMPORT_COUNT_LABELS.filter((item) => item.key === 'documentsRead' || counts[item.key] > 0)
    .map((item) => `${number(counts[item.key])} ${counts[item.key] === 1 ? item.one : item.many}`)
    .join(' · ');
}

/** Riferimento del documento negli avvisi (`issued:<id>` o `received:<id>` di Fatture in Cloud). */
export function documentRefLabel(ref: string | null): string | null {
  if (ref === null) return null;
  const match = /^(issued|received):(.+)$/.exec(ref);
  if (!match) return ref;
  return `${match[1] === 'issued' ? 'emesso' : 'ricevuto'} con identificativo ${match[2]} in Fatture in Cloud`;
}

// ——— Stato del collegamento ———

export interface ConnectionIssue {
  kind: 'emergency-stop' | 'permission' | 'not-configured' | 'unverified' | 'last-failed';
  text: string;
  /** Una riga per ogni lettura negata (operazione e regola del Governor). */
  details?: string[];
}

/**
 * Problemi del collegamento, detti con ciò che l'API restituisce. L'API non conosce le credenziali: «configurato»
 * si ricava dall'ultima importazione arrivata al worker. Mai un valore della chiave.
 */
export function connectionIssues(connection: FicConnectionResponse): ConnectionIssue[] {
  const issues: ConnectionIssue[] = [];
  const denied = connection.permission.checks.filter((check) => !check.allowed);
  if (denied.length > 0 && denied.every((check) => check.ruleCode === 'EMERGENCY_STOP')) {
    issues.push({
      kind: 'emergency-stop',
      text: "L'arresto di emergenza è attivo: il Governor nega le letture finché il proprietario non lo toglie.",
    });
  } else if (!connection.permission.allowed) {
    issues.push({
      kind: 'permission',
      text: `L'agente ${connection.agentKey} non ha il permesso di leggere da Fatture in Cloud.`,
      details: denied.map((check) => `${operationLabel(check.operationType)}: ${ruleText(check.ruleCode) ?? check.reason}`),
    });
  }
  if (connection.configured === 'no') {
    issues.push({
      kind: 'not-configured',
      text: "Chiave non configurata: l'ultima importazione non ha trovato FIC_ACCESS_TOKEN o FIC_COMPANY_ID nel .env del worker.",
    });
  } else if (connection.configured === 'unknown') {
    issues.push({
      kind: 'unverified',
      text: 'Chiave non ancora provata: nessuna importazione ha raggiunto il worker. Lo si saprà alla prima importazione.',
    });
  } else if (connection.lastRun?.status === 'failed' && connection.lastRun.outcomeCode !== null) {
    const code = connection.lastRun.outcomeCode;
    // Un'interruzione del worker non dice nulla del collegamento (la spiega la scheda Ripresa).
    if (code !== 'DENIED' && code !== 'ALREADY_RUNNING' && code !== 'WORKER_STOPPED' && code !== 'WORKER_LOST' && code !== 'SYSTEM_SLEPT') {
      issues.push({ kind: 'last-failed', text: `Ultima importazione non completata: ${IMPORT_OUTCOME[code]}` });
    }
  }
  return issues;
}

const HEADLINE: Record<ConnectionIssue['kind'], Label> = {
  'emergency-stop': { label: 'Arresto di emergenza', tone: 'danger' },
  permission: { label: 'Permesso non concesso', tone: 'warning' },
  'not-configured': { label: 'Chiave non configurata', tone: 'warning' },
  unverified: { label: 'Da verificare', tone: 'medium' },
  'last-failed': { label: 'Ultima importazione non completata', tone: 'warning' },
};

/** Titolo dello stato: il primo problema, oppure «Pronto». */
export function connectionHeadline(connection: FicConnectionResponse): Label {
  const [first] = connectionIssues(connection);
  return first ? HEADLINE[first.kind] : { label: 'Pronto', tone: 'success' };
}
