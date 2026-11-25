// Parole dell'area Banca (puntate 55 e 56): motivi del rifiuto di un estratto (CAMT.053, CSV, Excel), esito di un
// caricamento, verso dei movimenti, formati.
// Logica pura, provata in bank-labels.test.ts. I numeri e i nomi arrivano dall'API: qui non si calcola nulla.
import {
  BANK_STATEMENT_ERROR_REASONS,
  BANK_STATEMENT_MAX_BYTES,
  type BankAccountKind,
  type BankFileFormat,
  type BankFileSkippedCounts,
  type BankFileSkipReason,
  type BankStatementDuplicateReason,
  type BankStatementErrorReason,
  type BankStatementFormat,
  type BankStatementImportResponse,
  type BankStatementUploadResponse,
  type BankTransactionDirection,
} from '@iconweave/contracts';
import { countLabel, formatAmount, formatDate } from './format';
import { type FormResultRow, type FormState, formError } from './form-state';

export const BANK_DIRECTION: Record<BankTransactionDirection, string> = {
  incoming: 'Entrata',
  outgoing: 'Uscita',
};

/** Tipo del conto in parole (puntata 56). */
export const BANK_ACCOUNT_KIND_LABEL: Readonly<Record<BankAccountKind, string>> = {
  bank: 'Conto bancario',
  paypal: 'Conto PayPal',
};

/** Gruppi della pagina dei conti. */
export const BANK_ACCOUNT_KIND_GROUP: Readonly<Record<BankAccountKind, string>> = {
  bank: 'Conti bancari',
  paypal: 'Conti PayPal',
};

/** Conto in breve: nome e IBAN coperto, o il tipo per un conto senza IBAN (PayPal). */
export function accountLabel(row: { name: string; ibanMasked: string | null }): string {
  return row.ibanMasked === null ? `${row.name} · PayPal` : `${row.name} · ${row.ibanMasked}`;
}

/** Che cosa è un conto PayPal qui: niente collegamento, si carica il rapporto delle attività. */
export const BANK_PAYPAL_ACCOUNT_NOTE =
  'Un conto PayPal non ha IBAN: il nome fa da etichetta (unico tra i conti PayPal). I movimenti si caricano dal rapporto ' +
  '«Attività» esportato da PayPal in CSV o Excel, con il suo profilo di lettura: nessun collegamento con PayPal, nessuna ' +
  'credenziale. Il CAMT.053 vale solo per i conti bancari.';

/** Motivi delle righe saltate in parole. */
export const BANK_SKIP_REASON_LABEL: Readonly<Record<BankFileSkipReason, string>> = {
  STATUS_NOT_COMPLETED: 'con uno stato non completato',
  FOREIGN_CURRENCY_CONVERTED: 'in un’altra valuta, convertite in euro (il movimento è la riga in euro)',
  FOREIGN_CURRENCY_NOT_CONVERTED: 'in un’altra valuta senza conversione in euro (non entrano: il conto è in euro)',
  ZERO_AMOUNT: 'senza importo né commissione',
};

/** Righe saltate in una frase («3 righe saltate: 1 con uno stato non completato (In sospeso: 1), …»); nessuna ⇒ null. */
export function skippedText(skipped: BankFileSkippedCounts): string | null {
  const entries = (Object.entries(skipped.reasons) as Array<[BankFileSkipReason, number]>).filter(([, n]) => n > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  const statuses = Object.entries(skipped.statuses)
    .map(([status, n]) => `${status.slice(0, 60)}: ${n}`)
    .join(', ');
  const parts = entries.map(([reason, n]) =>
    reason === 'STATUS_NOT_COMPLETED' && statuses !== '' ? `${n} ${BANK_SKIP_REASON_LABEL[reason]} (${statuses})` : `${n} ${BANK_SKIP_REASON_LABEL[reason]}`,
  );
  return `${countLabel(total, 'riga saltata', 'righe saltate')}: ${parts.join('; ')}.`;
}

/** Avviso fisso della pagina di caricamento. */
export const BANK_UPLOAD_NOTICE =
  'Carica l’estratto conto esportato dall’home banking: CAMT.053 (XML), CSV o Excel (.xlsx). Il file si legge qui, in ' +
  'memoria: nessun servizio esterno, nessuna credenziale della banca. Non si conserva il file, solo i movimenti, il ' +
  'periodo, i saldi e la sua impronta. Lo stesso movimento caricato due volte non si duplica.';

/** Nome del formato in parole. */
export const BANK_FORMAT_LABEL: Readonly<Record<BankStatementFormat, string>> = {
  camt053: 'CAMT.053 (XML)',
  csv: 'CSV',
  xlsx: 'Excel (.xlsx)',
};

/** Perché un estratto CSV o Excel può non avere i saldi, e che cosa vuol dire per il saldo del conto. */
export const BANK_FILE_BALANCES_NOTE =
  'Un file CSV o Excel non porta i saldi in modo sicuro: se li scrivi tu (presi dall’estratto della banca), il sistema ' +
  'li controlla con i movimenti; con uno solo ricava l’altro. Senza saldi i movimenti entrano lo stesso, ma il saldo del ' +
  'conto resta quello dell’ultimo estratto che ne ha uno.';

/** Il profilo di lettura in breve: che cos'è e che cosa decide. */
export const BANK_PROFILE_NOTE =
  'Ogni banca esporta le colonne a modo suo: il profilo dice al sistema dove sono la data, l’importo e la causale, come ' +
  'sono scritti date e numeri e quali righe saltare. Si scrive una volta per conto e formato; ogni modifica è una ' +
  'versione nuova e i caricamenti di prima restano legati alla loro.';

/** Campi del modulo di caricamento. */
export const BANK_FORMAT_FIELD = 'formato';
export const BANK_ACCOUNT_FIELD = 'accountId';
export const BANK_OPENING_FIELD = 'openingBalance';
export const BANK_CLOSING_FIELD = 'closingBalance';

/** Indirizzo della pagina del profilo di lettura di un conto per un formato. */
export const bankProfileHref = (accountId: string, format: BankFileFormat): string =>
  `/banca/conti/${encodeURIComponent(accountId)}/profilo?formato=${format}`;

export const BANK_IBAN_LOCK_NOTE =
  'L’IBAN non si cambia più: il conto ha già estratti caricati. Se il conto è un altro, registralo come conto nuovo.';

/** Campo del modulo che porta il file. */
export const BANK_FILE_FIELD = 'file';

const MAX_MB = BANK_STATEMENT_MAX_BYTES / (1024 * 1024);

type Details = Readonly<Record<string, unknown>>;

const detail = (details: Details, key: string): string | null => {
  const value = details[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
};

const amount = (value: string | null) => (value === null ? '—' : formatAmount(value.replace(/^-/, '')) + (value.startsWith('-') ? ' a debito' : ''));

/** Dove: «movimento 3 dell'estratto 1» (numerati da 1 dall'API), se l'API lo dice. */
function where(details: Details): string {
  const statement = detail(details, 'statement');
  const entry = detail(details, 'entry');
  const parts = [entry !== null ? `movimento ${entry}` : null, statement !== null ? `estratto ${statement}` : null].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? ` (${parts.join(' dell’')})` : '';
}

/** Dove, in un file CSV o Excel: «alla riga 3, colonna C» (righe del file da 1, colonne a lettere), se l'API lo dice. */
function cell(details: Details): string {
  const row = detail(details, 'row');
  const column = detail(details, 'column');
  if (row !== null && column !== null) return ` alla riga ${row}, colonna ${column}`;
  if (row !== null) return ` alla riga ${row}`;
  if (column !== null) return ` nella colonna ${column}`;
  return '';
}

const FIELD_WORDS: Readonly<Record<string, string>> = {
  bookingDate: 'data dell’operazione',
  valueDate: 'data valuta',
  amount: 'importo',
  debit: 'dare',
  credit: 'avere',
  description: 'causale',
  counterparty: 'controparte',
  reference: 'riferimento',
  details: 'dettagli dell’operazione',
  time: 'ora',
  fee: 'commissione',
  net: 'netto',
  status: 'stato',
  type: 'tipo',
  currency: 'valuta',
  transactionId: 'codice della transazione',
  referenceId: 'codice di riferimento',
  balance: 'saldo',
};

/** Quale colonna del profilo: « (data valuta)», se l'API lo dice. */
const fieldWord = (details: Details): string => {
  const field = detail(details, 'field');
  const word = field === null ? undefined : FIELD_WORDS[field];
  return word ? ` (${word})` : '';
};

const quoted = (details: Details, key: string): string => {
  const value = detail(details, key);
  return value === null || value === '' ? '' : ` («${value.slice(0, 60)}»)`;
};

/** Motivo del rifiuto in parole, con i valori che l'API dà. */
export function statementErrorText(reason: BankStatementErrorReason, details: Details = {}): string {
  switch (reason) {
    case 'CAMT_EMPTY':
      return 'Il file è vuoto.';
    case 'CAMT_TOO_LARGE':
      return `Il file supera il tetto di ${MAX_MB} MB.`;
    case 'CAMT_ENCODING':
      return 'Il file non è testo UTF-8: esportalo di nuovo dall’home banking in formato CAMT.053 XML.';
    case 'CAMT_DTD_FORBIDDEN':
      return 'Il file contiene una dichiarazione DOCTYPE o ENTITY: per sicurezza non si legge. Un estratto della banca non ne ha.';
    case 'CAMT_MALFORMED':
      return 'Il file non è XML ben formato (forse è incompleto o modificato a mano).';
    case 'CAMT_UNSUPPORTED_VERSION':
      return 'Il file non è un estratto conto CAMT.053 (versioni da 001.02 a 001.08). Un CAMT.052, un CSV o un PDF non si leggono.';
    case 'CAMT_NO_STATEMENT':
      return 'Il file non contiene nessun estratto.';
    case 'CAMT_TOO_MANY_ENTRIES':
      return `Il file contiene troppi movimenti${detail(details, 'max') ? ` (al più ${detail(details, 'max')})` : ''}: esporta un periodo più corto.`;
    case 'CAMT_FIELD_MISSING':
      return `Manca un dato obbligatorio${detail(details, 'field') ? ` (${detail(details, 'field')})` : ''}${where(details)}.`;
    case 'CAMT_FIELD_INVALID':
      return `Un dato non è valido${detail(details, 'field') ? ` (${detail(details, 'field')})` : ''}${where(details)}.`;
    case 'CAMT_IBAN_INVALID':
      return `L’IBAN del conto nell’estratto non è valido${where(details)}.`;
    case 'CAMT_CURRENCY_UNSUPPORTED':
      return `L’estratto non è in euro${detail(details, 'currency') ? ` (${detail(details, 'currency')})` : ''}: per ora si caricano solo conti in euro.`;
    case 'CAMT_BALANCE_MISSING':
      return `Manca il saldo iniziale o finale${where(details)}.`;
    case 'CAMT_BALANCE_MISMATCH':
      return (
        `I saldi non tornano${where(details)}: saldo iniziale ${amount(detail(details, 'openingBalance'))}, ` +
        `movimenti ${amount(detail(details, 'movementsTotal'))}, saldo finale ${amount(detail(details, 'closingBalance'))}. ` +
        'Il file è incompleto o non è quello della banca: non si carica nulla.'
      );
    // file CSV ed Excel (puntata 56)
    case 'FILE_EMPTY':
      return 'Il file è vuoto.';
    case 'FILE_TOO_LARGE':
      return `Il file supera il tetto di ${MAX_MB} MB: esporta un periodo più corto.`;
    case 'FILE_MALFORMED':
      return `Il file non si legge${cell(details)}: forse è rovinato, incompleto, non è del formato scelto o è un vecchio .xls (salvalo come .xlsx).`;
    case 'ENCODING_INVALID':
      return 'Il testo del file non è nella codifica del profilo: prova un’altra codifica (per esempio Windows-1252 al posto di UTF-8).';
    case 'XLSX_ZIP_BOMB':
      return 'Il file Excel, scompattato, sarebbe troppo grande o è compresso in modo anomalo: per sicurezza non si legge. Esporta di nuovo dall’home banking.';
    case 'XLSX_MACRO_FORBIDDEN':
      return 'Il file Excel contiene macro: per sicurezza non si legge. Salvalo come cartella di lavoro senza macro (.xlsx).';
    case 'SHEET_NOT_FOUND':
      return 'Il file non ha il foglio indicato nel profilo: scegli uno dei fogli del file.';
    case 'TOO_MANY_ROWS':
      return `Il file ha troppe righe${detail(details, 'max') ? ` (al più ${detail(details, 'max')})` : ''}: esporta un periodo più corto.`;
    case 'TOO_MANY_COLUMNS':
      return `Il file ha troppe colonne${detail(details, 'max') ? ` (al più ${detail(details, 'max')})` : ''}${cell(details)}: forse il separatore del profilo è sbagliato.`;
    case 'CELL_TOO_LONG':
      return `Una cella è troppo lunga${cell(details)}: forse una virgoletta non è chiusa o il separatore è sbagliato.`;
    case 'HEADER_ROW_MISSING':
      return `Il file non ha la riga delle intestazioni indicata nel profilo${detail(details, 'row') ? ` (riga ${detail(details, 'row')})` : ''}: controlla il profilo o indica le colonne per lettera.`;
    case 'COLUMN_MISSING':
      return detail(details, 'header') !== null
        ? `Nella riga delle intestazioni${detail(details, 'row') ? ` (riga ${detail(details, 'row')})` : ''} non c’è la colonna${quoted(details, 'header')}${fieldWord(details)}: controlla come è scritta nel file.`
        : `La colonna ${detail(details, 'column') ?? ''}${fieldWord(details)} non c’è nel file.`;
    case 'COLUMN_AMBIGUOUS':
      return `Più colonne hanno la stessa intestazione${quoted(details, 'header')}${fieldWord(details)}: indica le colonne per lettera.`;
    case 'ROWS_EMPTY':
      return 'Dopo le righe saltate non resta nessun movimento: controlla la riga delle intestazioni e le righe da saltare.';
    case 'ROW_DATE_INVALID':
      return `Data non valida${cell(details)}${fieldWord(details)}: controlla il formato della data nel profilo.`;
    case 'ROW_AMOUNT_INVALID':
      return `Importo non valido${cell(details)}${fieldWord(details)}: controlla i separatori dei decimali e delle migliaia nel profilo.`;
    case 'ROW_AMOUNT_ZERO':
      return `Importo a zero${cell(details)}: un movimento ha sempre un importo.`;
    case 'ROW_BOTH_DEBIT_CREDIT':
      return `Dare e avere tutti e due pieni${cell(details)}: un movimento ne ha uno solo.`;
    case 'ROW_NO_AMOUNT':
      return `Nessun importo${cell(details)}: la riga non ha né l’importo né il dare o l’avere. Se è una riga di totale, saltala nel profilo.`;
    case 'ROW_FORMULA_WITHOUT_VALUE':
      return `Una cella contiene una formula senza il valore calcolato${cell(details)}${fieldWord(details)}: le formule non si calcolano qui. Apri il file in Excel, salvalo e riprova.`;
    case 'BALANCE_MISMATCH':
      return (
        `I saldi non tornano: saldo iniziale ${amount(detail(details, 'openingBalance'))}, movimenti ` +
        `${amount(detail(details, 'movementsTotal'))}, saldo finale scritto ${amount(detail(details, 'closingBalance'))} ` +
        `(dai movimenti verrebbe ${amount(detail(details, 'expectedClosing'))}). Controlla i saldi o il file: non si carica nulla.`
      );
    // rapporto delle attività (PayPal) e colonne facoltative del profilo (puntata 56)
    case 'ROW_TIME_INVALID':
      return `Ora non valida${cell(details)}: si legge come 10:30 o 10:30:00.`;
    case 'ROW_CURRENCY_INVALID':
      return `Valuta non valida${cell(details)}: serve il codice di tre lettere (EUR, USD…).`;
    case 'ROW_NET_MISMATCH':
      return (
        `Il netto non torna${cell(details)}: lordo ${amount(detail(details, 'gross'))} più commissione ` +
        `${amount(detail(details, 'fee'))} non dà il netto ${amount(detail(details, 'net'))}. Controlla le colonne nel profilo.`
      );
    case 'ROW_TRANSACTION_ID_MISSING':
      return `Manca il codice della transazione${cell(details)}: ogni riga del rapporto ne ha uno.`;
    case 'ROW_TRANSACTION_ID_DUPLICATE':
      return `Il codice della transazione si ripete${cell(details)}${detail(details, 'firstRow') ? ` (c’è già alla riga ${detail(details, 'firstRow')})` : ''}: forse il file è stato unito a mano.`;
    case 'ROW_BALANCE_INVALID':
      return `Saldo mancante o non valido${cell(details)}.`;
    case 'RUNNING_BALANCE_MISMATCH':
      return (
        `Il saldo progressivo non torna${cell(details)}: atteso ${amount(detail(details, 'expected'))}, nel file ` +
        `${amount(detail(details, 'found'))}. Forse mancano righe o il file è filtrato: esporta tutte le attività del periodo.`
      );
    // dettagli dell'operazione (puntata 57, prompt 4): un testo non si tronca mai
    case 'ROW_TEXT_TOO_LONG': {
      const max = detail(details, 'max');
      const length = detail(details, 'length');
      const sizes = length !== null && max !== null ? ` (${length} caratteri, al più ${max})` : max !== null ? ` (al più ${max} caratteri)` : '';
      const field = detail(details, 'field');
      const hint =
        field === 'details' || field === 'description'
          ? ' Un testo non si accorcia: controlla che la colonna del profilo sia quella giusta.'
          : ' Un testo non si accorcia: se la colonna contiene i dettagli dell’operazione (la causale lunga), indicala nel profilo come «Dettagli dell’operazione», che tiene fino a 2000 caratteri.';
      return `Testo troppo lungo${cell(details)}${fieldWord(details)}${sizes}.${hint}`;
    }
  }
}

const isReason = (value: unknown): value is BankStatementErrorReason =>
  typeof value === 'string' && (BANK_STATEMENT_ERROR_REASONS as readonly string[]).includes(value);

const objectOf = (value: unknown): Details => (typeof value === 'object' && value !== null ? (value as Details) : {});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Risposta d'errore dell'API a un caricamento ⇒ stato del modulo in parole. Solo campi noti: il resto del corpo non
 * arriva mai al browser.
 */
export function uploadErrorState(status: number, body: unknown): FormState {
  const data = objectOf(body);
  const code = data.code;
  if (code === 'BANK_STATEMENT_INVALID' && isReason(data.reason)) {
    return { ...formError('Il file non si carica.', [statementErrorText(data.reason, objectOf(data.details))]), errorCode: data.reason };
  }
  const field = typeof data.field === 'string' ? data.field : null;
  if (code === 'BANK_PROFILE_MISSING') {
    const accountId = typeof data.accountId === 'string' && UUID.test(data.accountId) ? data.accountId : null;
    const format: BankFileFormat = data.format === 'xlsx' ? 'xlsx' : 'csv';
    return {
      status: 'error',
      formError: `Il conto non ha ancora un profilo di lettura per i file ${BANK_FORMAT_LABEL[format]}: scrivilo, poi carica di nuovo il file. Non si è caricato nulla.`,
      fieldErrors: { [BANK_ACCOUNT_FIELD]: 'Manca il profilo di lettura per questo formato.' },
      errorCode: 'BANK_PROFILE_MISSING',
      ...(accountId
        ? { results: [{ key: 'profilo', tone: 'info', title: 'Profilo da scrivere', text: 'Carica un file di prova, guarda le colonne e scegli dove sono data e importo.', href: bankProfileHref(accountId, format), hrefLabel: 'Scrivi il profilo' }] }
        : {}),
    };
  }
  if (code === 'BANK_PROFILE_VERSION_CONFLICT') {
    return { ...formError('Il profilo di lettura è cambiato mentre caricavi il file: carica di nuovo il file. Non si è caricato nulla.'), errorCode: 'BANK_PROFILE_VERSION_CONFLICT' };
  }
  if ((code === 'REFERENCE_INVALID' || code === 'DATA_INVALID') && (field === BANK_ACCOUNT_FIELD || field === BANK_OPENING_FIELD || field === BANK_CLOSING_FIELD)) {
    const message = typeof data.message === 'string' ? data.message : 'Valore non valido.';
    return { status: 'error', fieldErrors: { [field]: message } };
  }
  if (code === 'BANK_ACCOUNT_UNKNOWN' && field === BANK_ACCOUNT_FIELD) {
    return {
      status: 'error',
      fieldErrors: { [BANK_ACCOUNT_FIELD]: 'Il conto scelto non è registrato o non è attivo.' },
      errorCode: 'BANK_ACCOUNT_UNKNOWN',
    };
  }
  if (code === 'BANK_ACCOUNT_UNKNOWN') {
    const masked = typeof data.ibanMasked === 'string' && /^[A-Z0-9 •]{4,40}$/.test(data.ibanMasked) ? data.ibanMasked : null;
    const accountId = typeof data.accountId === 'string' && UUID.test(data.accountId) ? data.accountId : null;
    const state: FormState = {
      ...formError(
        accountId
          ? `L’estratto è del conto ${masked ?? ''}, che è disattivato: riattivalo per caricare il file. Non si è caricato nulla.`
          : `L’estratto è del conto ${masked ?? 'indicato nel file'}, che non è registrato: registralo prima. Non si è caricato nulla.`,
      ),
      errorCode: 'BANK_ACCOUNT_UNKNOWN',
    };
    return {
      ...state,
      status: 'error',
      results: [
        accountId
          ? { key: 'conto', tone: 'info', title: 'Conto disattivato', text: 'Apri il conto e riattivalo.', href: `/banca/conti/${accountId}`, hrefLabel: 'Apri il conto' }
          : { key: 'conto', tone: 'info', title: 'Conto da registrare', text: 'Registra il conto con il suo IBAN, poi carica di nuovo il file.', href: '/banca/conti/nuovo', hrefLabel: 'Registra il conto' },
      ],
    };
  }
  if (code === 'BANK_STATEMENT_DUPLICATE') {
    const previous = typeof data.importId === 'string' && UUID.test(data.importId) ? data.importId : null;
    const accountId = typeof data.accountId === 'string' && UUID.test(data.accountId) ? data.accountId : null;
    const format: BankFileFormat | null = data.format === 'csv' || data.format === 'xlsx' ? data.format : null;
    const reason = data.reason === 'SAME_PROFILE' || data.reason === 'OTHER_ACCOUNT' ? data.reason : 'SAME_FILE';
    const version = typeof data.profileVersion === 'number' && Number.isInteger(data.profileVersion) && data.profileVersion > 0 ? data.profileVersion : null;
    const results: FormResultRow[] = [];
    if (previous) {
      results.push({ key: 'prima', tone: 'info', title: 'Caricamento di prima', text: 'Guarda che cosa era entrato.', href: `/banca/caricamenti/${previous}`, hrefLabel: 'Apri il caricamento' });
    }
    if (reason === 'SAME_PROFILE' && accountId && format) {
      results.push({
        key: 'profilo',
        tone: 'info',
        title: 'Profilo di lettura',
        text: 'Cambia il profilo (per esempio per leggere i dettagli dell’operazione), poi carica di nuovo lo stesso file.',
        href: bankProfileHref(accountId, format),
        hrefLabel: 'Apri il profilo',
      });
    }
    return {
      ...formError(duplicateText(reason, version)),
      errorCode: 'BANK_STATEMENT_DUPLICATE',
      ...(results.length > 0 ? { results } : {}),
    };
  }
  if (code === 'BANK_STATEMENT_FILE_NAME_INVALID') return formError('Il nome del file non è leggibile: rinominalo e riprova.');
  if (code === 'BANK_STATEMENT_FORMAT_NOT_ALLOWED') {
    return {
      status: 'error',
      formError: 'Il CAMT.053 si carica solo su un conto bancario: per un conto PayPal carica il rapporto delle attività in CSV o Excel. Non si è caricato nulla.',
      fieldErrors: { [BANK_ACCOUNT_FIELD]: 'Conto PayPal: solo CSV o Excel con il profilo di lettura.' },
      errorCode: 'BANK_STATEMENT_FORMAT_NOT_ALLOWED',
    };
  }
  if (status === 413) return formError(statementErrorText('CAMT_TOO_LARGE'));
  if (status === 415) return formError('Questo tipo di file non si carica: scegli un CAMT.053 (XML), un CSV o un Excel .xlsx (senza macro).');
  const message = typeof data.message === 'string' ? data.message : null;
  return formError(message ?? 'Il caricamento non è riuscito: riprova.');
}

/** Errori controllati prima di mandare il file all'API (nessun file, troppo grande). */
export function uploadPrecheck(file: { size: number; name: string } | null): FormState | null {
  if (!file || file.size === 0) {
    return { status: 'error', fieldErrors: { [BANK_FILE_FIELD]: file ? 'Il file è vuoto.' : 'Scegli il file dell’estratto conto.' } };
  }
  if (file.size > BANK_STATEMENT_MAX_BYTES) {
    return { status: 'error', fieldErrors: { [BANK_FILE_FIELD]: statementErrorText('CAMT_TOO_LARGE') } };
  }
  return null;
}

/**
 * Perché un file non si carica di nuovo (`BANK_STATEMENT_DUPLICATE`): lo stesso CAMT.053, lo stesso CSV o Excel con la
 * stessa versione del profilo, lo stesso file su un altro conto.
 */
export function duplicateText(reason: BankStatementDuplicateReason, profileVersion: number | null = null): string {
  switch (reason) {
    case 'SAME_PROFILE':
      return (
        `Questo file è già stato caricato con questo profilo di lettura${profileVersion === null ? '' : ` (versione ${profileVersion})`}: ` +
        'i suoi movimenti ci sono già. Non si è caricato nulla. Lo stesso file si carica di nuovo solo dopo aver cambiato il profilo.'
      );
    case 'OTHER_ACCOUNT':
      return 'Questo file è già stato caricato su un altro conto: lo stesso file non entra su due conti. Non si è caricato nulla.';
    case 'SAME_FILE':
      return 'Questo file è già stato caricato: i suoi movimenti ci sono già. Non si è caricato nulla.';
  }
}

/**
 * Un caricamento che rilegge un file già caricato prima, con un'altra versione del profilo (puntata 57, prompt 5), in
 * parole; null se è il primo caricamento del file.
 */
export function previousImportText(row: Pick<BankStatementImportResponse, 'profileVersion' | 'previousImport'>): string | null {
  const previous = row.previousImport;
  if (!previous) return null;
  const now = row.profileVersion === null ? 'letto con un altro profilo' : `letto con il profilo versione ${row.profileVersion}`;
  const before = previous.profileVersion === null ? '' : ` (quello di prima con la versione ${previous.profileVersion})`;
  return `Stesso file di un caricamento precedente, ${now}${before}.`;
}

/** Esito di un caricamento riuscito: un messaggio e una riga per estratto, con il rimando al caricamento. */
export function uploadSuccessState(response: BankStatementUploadResponse): FormState {
  const { totals } = response;
  const message =
    totals.entriesNew === 0
      ? `Caricato «${response.fileName}»: nessun movimento nuovo, ${countLabel(totals.entriesExisting, 'era già presente', 'erano già presenti')}.`
      : `Caricato «${response.fileName}»: ${countLabel(totals.entriesNew, 'movimento nuovo', 'movimenti nuovi')}` +
        (totals.entriesExisting > 0 ? `, ${countLabel(totals.entriesExisting, 'già presente', 'già presenti')} non ripetuti` : '') +
        '.';
  const enrichedMessage =
    totals.entriesEnriched > 0
      ? ` ${countLabel(totals.entriesEnriched, 'movimento già presente ha ricevuto', 'movimenti già presenti hanno ricevuto')} i dettagli dell’operazione.`
      : '';
  const results: FormResultRow[] = response.imports.map((row) => ({
    key: row.id,
    tone: 'success',
    title: accountLabel({ name: row.accountName, ibanMasked: row.ibanMasked }),
    text:
      `Dal ${formatDate(row.periodFrom)} al ${formatDate(row.periodTo)}: ${countLabel(row.entriesRead, 'movimento letto', 'movimenti letti')}, ` +
      `${row.entriesNew} ${row.entriesNew === 1 ? 'nuovo' : 'nuovi'}, ${row.entriesExisting} già ${row.entriesExisting === 1 ? 'presente' : 'presenti'}` +
      (row.entriesEnriched > 0 ? `, ${countLabel(row.entriesEnriched, 'arricchito', 'arricchiti')} con i dettagli dell’operazione` : '') +
      (row.pendingSkipped > 0 ? `, ${countLabel(row.pendingSkipped, 'non contabilizzato saltato', 'non contabilizzati saltati')}` : '') +
      (row.closingBalance === null
        ? '. Senza saldi: il saldo del conto resta quello dell’ultimo estratto che ne ha uno.'
        : `. Saldo finale ${amount(row.closingBalance)}${row.declaredBalances === 'opening' ? ' (ricavato dai movimenti)' : row.declaredBalances === 'file' ? ' (dal saldo progressivo del file)' : ''}.`) +
      (skippedText(row.skipped) ? ` ${skippedText(row.skipped)}` : ''),
    href: `/banca/caricamenti/${row.id}`,
    hrefLabel: 'Apri il caricamento',
  }));
  // stesso file di prima, letto con un profilo nuovo: detto in parole, con il rimando al caricamento di prima
  for (const row of response.imports) {
    const text = previousImportText(row);
    if (text && row.previousImport) {
      results.push({
        key: `${row.id}-prima`,
        tone: 'info',
        title: 'Stesso file di prima',
        text: `${text} Nuovi, già presenti e arricchiti si contano rispetto ai movimenti che c’erano.`,
        href: `/banca/caricamenti/${row.previousImport.id}`,
        hrefLabel: 'Apri il caricamento di prima',
      });
    }
  }
  return { status: 'success', fieldErrors: {}, message: message + enrichedMessage, results };
}

/** IBAN dell'azienda a gruppi di quattro, per leggerlo (`IT60 X054 2811 …`). */
export const groupIban = (iban: string): string => iban.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');

/** Formato di un caricamento in parole: versione del CAMT.053 o profilo di lettura con la sua versione. */
export function importFormatText(row: Pick<BankStatementImportResponse, 'format' | 'camtVersion' | 'profileVersion'>): string {
  if (row.format === 'camt053') return row.camtVersion ? `CAMT.053 versione ${row.camtVersion}` : 'CAMT.053';
  return row.profileVersion === null ? `${BANK_FORMAT_LABEL[row.format]}, profilo di lettura` : `${BANK_FORMAT_LABEL[row.format]}, profilo di lettura versione ${row.profileVersion}`;
}

/** Da dove viene un saldo del caricamento: dal file, scritto dal proprietario, ricavato dai movimenti, o assente. */
export function balanceSourceText(row: Pick<BankStatementImportResponse, 'format' | 'declaredBalances'>, which: 'opening' | 'closing'): string | null {
  if (row.format === 'camt053') return null;
  const declared = row.declaredBalances;
  if (declared === null) return 'Non scritto al caricamento: il file CSV o Excel non porta i saldi.';
  if (declared === 'file') {
    return which === 'opening'
      ? 'Dal saldo progressivo del file: il saldo della prima riga meno il suo netto (controllato riga per riga).'
      : 'Dal saldo progressivo del file: il saldo dell’ultima riga (controllato riga per riga).';
  }
  if (declared === 'both' || declared === which) return 'Scritto da te al caricamento.';
  return which === 'opening'
    ? 'Ricavato dal saldo finale scritto da te, togliendo i movimenti del file.'
    : 'Ricavato dal saldo iniziale scritto da te, sommando i movimenti del file.';
}

/** Lunghezza dei dettagli dell'operazione negli elenchi: oltre si tronca alla vista (interi al passaggio e nella scheda). */
export const DETAILS_PREVIEW_LENGTH = 120;

/**
 * Dettagli dell'operazione accorciati per gli elenchi, in punti di codice, a una parola intera quando possibile, con «…».
 * Solo presentazione: il dato salvato resta intero.
 */
export function detailsPreview(text: string, max: number = DETAILS_PREVIEW_LENGTH): { text: string; truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= max) return { text, truncated: false };
  const cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  const base = space >= Math.floor(max * 0.6) ? cut.slice(0, space) : cut;
  return { text: `${base.trimEnd()}…`, truncated: true };
}
