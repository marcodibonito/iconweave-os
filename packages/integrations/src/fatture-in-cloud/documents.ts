import { normalizeVatNumber, type ImportWarning } from '@iconweave/contracts';
import { type JsonValue, payloadHash } from '@iconweave/core';
import { exactAmount, formatCents } from './decimal.js';
import type { FicDocumentRecord, FicEntityRecord, FicPageRecord, FicPaymentRecord } from './provider.js';

// Dal documento di Fatture in Cloud (ridotto dal fornitore) al documento da scrivere nel Core: verso, tipo, numero,
// importi esatti, controparte e rate. Codice deterministico, nessun LLM. Un documento con dati non rappresentabili
// (importo con più di due decimali, rata senza identificativo, stato sconosciuto, …) non si importa: diventa un avviso.
// L'hash (`sourceHash`) è calcolato sul documento normalizzato: un documento invariato non provoca scritture. La
// categoria (solo dei ricevuti, puntata 59) entra nell'hash solo se c'è: i documenti senza categoria conservano l'hash
// di prima e non si riscrivono.

export type FicDirection = 'issued' | 'received';

export type NormalizedPayment = {
  ficPaymentId: string;
  amount: string;
  dueDate: string | null;
  paidOn: string | null;
  status: 'not_paid' | 'paid' | 'reversed';
  sourceHash: string;
};

export type NormalizedCounterparty = {
  /** Identificativo del cliente o fornitore in Fatture in Cloud; null se il documento non lo porta. */
  ficId: string | null;
  name: string;
  /** Partita IVA normalizzata (senza spazi, maiuscola, senza `IT` davanti alle 11 cifre). */
  vatNumber: string | null;
  taxCode: string | null;
  kind: 'company' | 'person';
};

export type NormalizedDocument = {
  direction: FicDirection;
  ficDocumentId: string;
  documentType: 'invoice' | 'credit_note';
  number: string;
  issueDate: string;
  currency: string;
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
  /** Ultima scadenza tra le rate. */
  dueDate: string | null;
  counterparty: NormalizedCounterparty;
  payments: NormalizedPayment[];
  /** Categoria di Fatture in Cloud del documento ricevuto, come arriva (senza spazi ai lati); null se assente o emesso. */
  category: string | null;
  sourceHash: string;
};

export type NormalizeResult = { document: NormalizedDocument | null; warnings: ImportWarning[] };

const TYPE_MAP: Record<FicDirection, Record<string, 'invoice' | 'credit_note'>> = {
  issued: { invoice: 'invoice', credit_note: 'credit_note' },
  received: { expense: 'invoice', passive_credit_note: 'credit_note' },
};

const PAYMENT_STATUSES = new Set(['not_paid', 'paid', 'reversed']);
const ID = /^\d{1,19}$/;

/** Data di calendario valida `AAAA-MM-GG`. */
export function isCalendarDate(value: string | null): value is string {
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Riferimento del documento negli avvisi: verso e identificativo remoto, mai testo libero. */
export const documentRef = (direction: FicDirection, id: string | null) => `${direction}:${id ?? '?'}`;

class Skip extends Error {}

/** Normalizza un documento letto da Fatture in Cloud. `document: null` ⇒ non importato (motivo negli avvisi). */
export function normalizeFicDocument(direction: FicDirection, record: FicDocumentRecord): NormalizeResult {
  const ref = documentRef(direction, record.id && ID.test(record.id) ? record.id : null);
  const warnings: ImportWarning[] = [];
  const skip = (reason: string): never => {
    throw new Skip(reason);
  };
  try {
    if (!record.id || !ID.test(record.id)) skip('identificativo del documento mancante o non valido');
    const ficDocumentId = record.id as string;
    const documentType = record.type ? TYPE_MAP[direction][record.type] : undefined;
    if (!documentType) skip('tipo di documento non importato');
    if (!isCalendarDate(record.date)) skip('data del documento mancante o non valida');
    const currency = record.currency ?? 'EUR';
    if (!/^[A-Z]{3}$/.test(currency)) skip('valuta non valida');

    const amount = (value: string | null, label: string, required: boolean): bigint => {
      if (value === null) return required ? skip(`${label} mancante`) : 0n;
      const parsed = exactAmount(value);
      if (!parsed.ok) return skip(`${label}: ${parsed.reason}`);
      return parsed.cents;
    };
    const net = amount(record.amountNet, 'imponibile', true);
    const vat = amount(record.amountVat, 'IVA', true);
    const gross = amount(record.amountGross, 'totale', true);
    const withholding = amount(record.amountWithholdingTax, 'ritenuta', false);
    const otherWithholding = amount(record.amountOtherWithholdingTax, 'altra ritenuta', false);

    const seen = new Set<string>();
    const payments = (record.payments ?? []).map((payment: FicPaymentRecord, index): NormalizedPayment => {
      const label = `rata ${index + 1}`;
      if (!payment.id || !ID.test(payment.id)) return skip(`${label} senza identificativo`);
      if (seen.has(payment.id)) return skip(`${label} con identificativo ripetuto`);
      seen.add(payment.id);
      if (payment.status === null || !PAYMENT_STATUSES.has(payment.status)) {
        return skip(`${label} con stato sconosciuto (${payment.status ?? 'assente'})`);
      }
      const status = payment.status as NormalizedPayment['status'];
      const cents = amount(payment.amount, `importo della ${label}`, true);
      const dueDate = payment.dueDate === null || payment.dueDate === '' ? null : payment.dueDate;
      if (dueDate !== null && !isCalendarDate(dueDate)) return skip(`${label} con scadenza non valida`);
      const paidOn = payment.paidDate === null || payment.paidDate === '' ? null : payment.paidDate;
      if (paidOn !== null && !isCalendarDate(paidOn)) return skip(`${label} con data di pagamento non valida`);
      if (status === 'paid' && paidOn === null) return skip(`${label} pagata senza data di pagamento`);
      const fields = { ficPaymentId: payment.id, amount: formatCents(cents), dueDate, paidOn: status === 'paid' ? paidOn : null, status };
      return { ...fields, sourceHash: payloadHash(fields) };
    });

    const totalOfPayments = payments.reduce((sum, payment) => sum + exactCents(payment.amount), 0n);
    if (payments.length > 0) {
      const due = gross - withholding - otherWithholding;
      const candidates = [gross, due, ...(record.splitPayment ? [due - vat] : [])];
      if (!candidates.includes(totalOfPayments)) {
        warnings.push({
          code: 'PAYMENTS_TOTAL_MISMATCH',
          message: `La somma delle rate (${formatCents(totalOfPayments)}) non coincide con il totale (${formatCents(gross)}) né con il netto a pagare (${formatCents(due)}).`,
          documentRef: ref,
        });
      }
    }

    const dueDates = payments.map((payment) => payment.dueDate).filter((date): date is string => date !== null);
    const number = documentNumber(direction, record, ficDocumentId);
    const counterparty = normalizeCounterparty(record.entity, direction, ficDocumentId);
    const fields = {
      direction,
      ficDocumentId,
      documentType: documentType as NormalizedDocument['documentType'],
      number,
      issueDate: record.date as string,
      currency,
      netAmount: formatCents(net),
      vatAmount: formatCents(vat),
      totalAmount: formatCents(gross),
      dueDate: dueDates.length ? dueDates.reduce((a, b) => (a > b ? a : b)) : null,
      counterparty,
      payments,
    };
    const category = direction === 'received' ? (record.category ?? '').trim() || null : null;
    const hashed = category !== null ? { ...fields, category } : fields;
    return { document: { ...fields, category, sourceHash: payloadHash(hashed) }, warnings };
  } catch (error) {
    if (!(error instanceof Skip)) throw error;
    return {
      document: null,
      warnings: [{ code: 'DOCUMENT_SKIPPED', message: `Documento non importato: ${error.message}.`, documentRef: ref }],
    };
  }
}

const exactCents = (value: string): bigint => {
  const parsed = exactAmount(value);
  if (!parsed.ok) throw new Error('Importo normalizzato non valido');
  return parsed.cents;
};

function documentNumber(direction: FicDirection, record: FicDocumentRecord, id: string): string {
  const raw =
    direction === 'issued'
      ? record.number !== null && record.number !== ''
        ? `${record.number}${record.numeration ?? ''}`
        : ''
      : (record.invoiceNumber ?? '');
  const trimmed = raw.trim();
  return trimmed === '' ? `senza numero (FIC ${id})` : trimmed.slice(0, 60);
}

function normalizeCounterparty(entity: FicEntityRecord | null, direction: FicDirection, documentId: string): NormalizedCounterparty {
  const ficId = entity?.id && ID.test(entity.id) ? entity.id : null;
  const name = entity?.name?.trim();
  const fallback = direction === 'issued' ? 'Cliente senza nome' : 'Fornitore senza nome';
  const taxCode = entity?.taxCode?.replace(/\s/g, '').toUpperCase() || null;
  return {
    ficId,
    name: name ? name.slice(0, 200) : `${fallback} (FIC ${documentId})`,
    vatNumber: normalizeVatNumber(entity?.vatNumber),
    taxCode,
    kind: entity?.type === 'person' ? 'person' : 'company',
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nullableString = (value: unknown) => value === null || typeof value === 'string';

/**
 * Ricontrolla la pagina restituita dal Gateway (un `JsonValue`): la forma deve essere quella prodotta dal fornitore.
 * Null se non lo è.
 */
export function parseFicPage(value: JsonValue): FicPageRecord | null {
  if (!isRecord(value) || !Array.isArray(value.documents)) return null;
  const { page, lastPage, total, perPage } = value;
  for (const n of [page, lastPage, total, perPage]) if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
  const documents: FicDocumentRecord[] = [];
  const stringFields = ['id', 'type', 'number', 'numeration', 'invoiceNumber', 'date', 'currency', 'amountNet', 'amountVat',
    'amountGross', 'amountWithholdingTax', 'amountOtherWithholdingTax'] as const;
  for (const item of value.documents) {
    if (!isRecord(item)) return null;
    if (!stringFields.every((field) => nullableString(item[field]))) return null;
    if (!(item.splitPayment === null || typeof item.splitPayment === 'boolean')) return null;
    // la categoria manca nei risultati salvati prima della puntata 59: vale null
    if (!(item.category === undefined || nullableString(item.category))) return null;
    const entity = item.entity;
    if (entity !== null && !(isRecord(entity) && ['id', 'name', 'vatNumber', 'taxCode', 'type'].every((f) => nullableString(entity[f])))) {
      return null;
    }
    const payments = item.payments;
    if (payments !== null && !Array.isArray(payments)) return null;
    if (Array.isArray(payments)) {
      for (const p of payments) {
        if (!isRecord(p) || !['id', 'amount', 'dueDate', 'paidDate', 'status'].every((f) => nullableString(p[f]))) return null;
      }
    }
    documents.push({ ...(item as unknown as FicDocumentRecord), category: typeof item.category === 'string' ? item.category : null });
  }
  return { page: page as number, lastPage: lastPage as number, total: total as number, perPage: perPage as number, documents };
}
