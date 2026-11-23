// Parole dell'area Banca (puntata 55): motivi del rifiuto di un estratto, esito di un caricamento, verso dei movimenti.
// Logica pura, provata in bank-labels.test.ts. I numeri e i nomi arrivano dall'API: qui non si calcola nulla.
import {
  BANK_STATEMENT_ERROR_REASONS,
  BANK_STATEMENT_MAX_BYTES,
  type BankStatementErrorReason,
  type BankStatementUploadResponse,
  type BankTransactionDirection,
} from '@iconweave/contracts';
import { countLabel, formatAmount, formatDate } from './format';
import { type FormResultRow, type FormState, formError } from './form-state';

export const BANK_DIRECTION: Record<BankTransactionDirection, string> = {
  incoming: 'Entrata',
  outgoing: 'Uscita',
};

/** Avviso fisso della pagina di caricamento. */
export const BANK_UPLOAD_NOTICE =
  'Carica l’estratto conto in formato CAMT.053 (XML) esportato dall’home banking. Il file si legge qui, in memoria: ' +
  'nessun servizio esterno, nessuna credenziale della banca. Non si conserva il file, solo i movimenti, il periodo, i saldi ' +
  'e la sua impronta. Lo stesso movimento caricato due volte non si duplica.';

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
    return {
      ...formError('Questo file è già stato caricato: i suoi movimenti ci sono già. Non si è caricato nulla.'),
      errorCode: 'BANK_STATEMENT_DUPLICATE',
      ...(previous
        ? { results: [{ key: 'prima', tone: 'info', title: 'Caricamento di prima', text: 'Guarda che cosa era entrato.', href: `/banca/caricamenti/${previous}`, hrefLabel: 'Apri il caricamento' }] }
        : {}),
    };
  }
  if (code === 'BANK_STATEMENT_FILE_NAME_INVALID') return formError('Il nome del file non è leggibile: rinominalo e riprova.');
  if (status === 413) return formError(statementErrorText('CAMT_TOO_LARGE'));
  if (status === 415) return formError('Il file si carica come XML.');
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

/** Esito di un caricamento riuscito: un messaggio e una riga per estratto, con il rimando al caricamento. */
export function uploadSuccessState(response: BankStatementUploadResponse): FormState {
  const { totals } = response;
  const message =
    totals.entriesNew === 0
      ? `Caricato «${response.fileName}»: nessun movimento nuovo, ${countLabel(totals.entriesExisting, 'era già presente', 'erano già presenti')}.`
      : `Caricato «${response.fileName}»: ${countLabel(totals.entriesNew, 'movimento nuovo', 'movimenti nuovi')}` +
        (totals.entriesExisting > 0 ? `, ${countLabel(totals.entriesExisting, 'già presente', 'già presenti')} non ripetuti` : '') +
        '.';
  const results: FormResultRow[] = response.imports.map((row) => ({
    key: row.id,
    tone: 'success',
    title: `${row.accountName} · ${row.ibanMasked}`,
    text:
      `Dal ${formatDate(row.periodFrom)} al ${formatDate(row.periodTo)}: ${countLabel(row.entriesRead, 'movimento letto', 'movimenti letti')}, ` +
      `${row.entriesNew} ${row.entriesNew === 1 ? 'nuovo' : 'nuovi'}, ${row.entriesExisting} già ${row.entriesExisting === 1 ? 'presente' : 'presenti'}` +
      (row.pendingSkipped > 0 ? `, ${countLabel(row.pendingSkipped, 'non contabilizzato saltato', 'non contabilizzati saltati')}` : '') +
      `. Saldo finale ${formatAmount(row.closingBalance.replace(/^-/, ''))}${row.closingBalance.startsWith('-') ? ' a debito' : ''}.`,
    href: `/banca/caricamenti/${row.id}`,
    hrefLabel: 'Apri il caricamento',
  }));
  return { status: 'success', fieldErrors: {}, message, results };
}

/** IBAN dell'azienda a gruppi di quattro, per leggerlo (`IT60 X054 2811 …`). */
export const groupIban = (iban: string): string => iban.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
