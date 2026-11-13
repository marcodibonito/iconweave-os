import { describe, expect, it } from 'vitest';
import {
  FIC_IMPORT_QUEUE,
  ficImportJobSchema,
  importListQuerySchema,
  invoiceListQuerySchema,
  invoiceUpdateSchema,
  normalizeVatNumber,
  vatNumberSchema,
} from '../src/index.js';

// Importazione da Fatture in Cloud e fatture: forma delle richieste e regole condivise tra API e worker.

describe('partita IVA normalizzata per gli abbinamenti', () => {
  it('toglie spazi e separatori, mette in maiuscolo, toglie il prefisso IT come le anagrafiche', () => {
    expect(normalizeVatNumber(' it 1234567890 3 ')).toBe('12345678903');
    expect(normalizeVatNumber('IT12345678903')).toBe('12345678903');
    expect(normalizeVatNumber('123.456.789-03')).toBe('12345678903');
    expect(normalizeVatNumber('de123456789')).toBe('DE123456789');
  });

  it('vuota o assente ⇒ null: nessun abbinamento possibile', () => {
    expect(normalizeVatNumber('')).toBeNull();
    expect(normalizeVatNumber('   ')).toBeNull();
    expect(normalizeVatNumber(null)).toBeNull();
    expect(normalizeVatNumber(undefined)).toBeNull();
  });

  it('per una partita IVA valida coincide con quella salvata dalle anagrafiche', () => {
    for (const value of ['IT12345678903', '12345678903', ' 12345678903', 'DE123456789']) {
      expect(normalizeVatNumber(value)).toBe(vatNumberSchema.parse(value));
    }
  });
});

describe('lavoro in coda', () => {
  it('porta solo azienda e identificativo dell\'esecuzione', () => {
    const job = { organizationId: crypto.randomUUID(), runId: crypto.randomUUID() };
    expect(ficImportJobSchema.parse(job)).toEqual(job);
    expect(ficImportJobSchema.safeParse({ ...job, token: 'x' }).success).toBe(false);
    expect(ficImportJobSchema.safeParse({ ...job, runId: 'non-un-uuid' }).success).toBe(false);
    expect(FIC_IMPORT_QUEUE).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('elenchi', () => {
  it('importazioni: filtri per stato e paginazione', () => {
    expect(importListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(importListQuerySchema.parse({ status: 'failed', limit: '10' })).toMatchObject({ status: 'failed', limit: 10 });
    expect(importListQuerySchema.safeParse({ status: 'boh' }).success).toBe(false);
  });

  it('fatture: verso, stato di pagamento, controparte, intervallo e numero', () => {
    const client = crypto.randomUUID();
    expect(
      invoiceListQuerySchema.parse({
        direction: 'issued',
        paymentStatus: 'partial',
        clientId: client,
        from: '2026-01-01',
        to: '2026-12-31',
        q: '12/A',
      }),
    ).toMatchObject({ direction: 'issued', paymentStatus: 'partial', clientId: client, q: '12/A', limit: 50, offset: 0 });
    expect(invoiceListQuerySchema.safeParse({ from: '2026-12-31', to: '2026-01-01' }).success).toBe(false);
    expect(invoiceListQuerySchema.safeParse({ paymentStatus: 'pagata' }).success).toBe(false);
    expect(invoiceListQuerySchema.safeParse({ clientId: 'x' }).success).toBe(false);
  });
});

describe('modifica di una fattura importata', () => {
  it('solo il collegamento a contratto e abbonamento, anche per toglierlo', () => {
    const id = crypto.randomUUID();
    expect(invoiceUpdateSchema.parse({ contractId: id })).toEqual({ contractId: id });
    expect(invoiceUpdateSchema.parse({ contractId: null, subscriptionId: null })).toEqual({
      contractId: null,
      subscriptionId: null,
    });
  });

  it('nessun altro campo: importi, numero e date restano quelli di Fatture in Cloud', () => {
    expect(invoiceUpdateSchema.safeParse({ totalAmount: '1.00' }).success).toBe(false);
    expect(invoiceUpdateSchema.safeParse({ number: '1' }).success).toBe(false);
    expect(invoiceUpdateSchema.safeParse({}).success).toBe(false);
  });
});
