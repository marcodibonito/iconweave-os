import { FIC_RESOURCE } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  FattureInCloudProvider,
  type FicDocumentRecord,
  normalizeFicDocument,
  parseFicPage,
  ProviderError,
  type ProviderRequest,
} from '../../src/index.js';
import { FakeFattureInCloud } from '../../src/testing/index.js';

// Categorie delle spese (puntata 59): lettura dal fornitore di Fatture in Cloud contro il servizio finto (nessuna rete)
// e categoria del documento ricevuto nella normalizzazione. Categorie e documenti inventati.

const TOKEN = 'tok-lettura-RICONOSCIBILE-9';
const COMPANY = '987654';

const request = (payload: JsonObject): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'fic.received_document_categories.list',
  payload,
  idempotencyKey: null,
  ledgerId: null,
});

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('Doveva fallire');
}

const reader = (service: FakeFattureInCloud, configured = true) =>
  new FattureInCloudProvider({ credentials: configured ? { accessToken: TOKEN, companyId: COMPANY } : null, fetch: service.fetch, timeoutMs: 1000 });

describe('fic.received_document_categories.list', () => {
  it('legge i nomi come arrivano, senza spazi ai lati, vuoti e ripetuti tolti', async () => {
    const service = new FakeFattureInCloud({ token: TOKEN, companyId: COMPANY });
    service.expenseCategories = ['Software', ' Utenze ', '', 'Software', 'x'.repeat(250)];
    const provider = reader(service);
    expect(provider.operations).toContain('fic.received_document_categories.list');
    const response = await provider.execute(request({ companyId: FIC_RESOURCE }));
    expect(service.requests[0]?.url.pathname).toBe(`/c/${COMPANY}/info/received_document_categories`);
    expect(response.result).toEqual({ categories: ['Software', 'Utenze', 'x'.repeat(200)] });
    expect(response.remoteOperationId).toBeNull();
  });

  it('rifiuta campi in più, un’altra azienda, la forma inattesa; senza credenziali NOT_CONFIGURED', async () => {
    const service = new FakeFattureInCloud({ token: TOKEN, companyId: COMPANY });
    const provider = reader(service);
    expect(await failure(provider.execute(request({ companyId: FIC_RESOURCE, extra: 1 } as JsonObject)))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(await failure(provider.execute(request({ companyId: '123' })))).toMatchObject({ code: 'REQUEST_REJECTED' });
    service.expenseCategories = ['Software', 7];
    expect(await failure(provider.execute(request({ companyId: FIC_RESOURCE })))).toMatchObject({ code: 'RESPONSE_INVALID' });
    service.expenseCategories = Array.from({ length: 501 }, (_, i) => `C${i}`);
    expect(await failure(provider.execute(request({ companyId: FIC_RESOURCE })))).toMatchObject({ code: 'RESPONSE_INVALID' });
    const missing = await failure(reader(service, false).execute(request({ companyId: FIC_RESOURCE })));
    expect(missing.code).toBe('NOT_CONFIGURED');
    expect(missing.message).not.toContain(TOKEN);
  });
});

const record = (fields: Partial<FicDocumentRecord> = {}): FicDocumentRecord => ({
  id: '5',
  type: 'expense',
  number: null,
  numeration: null,
  invoiceNumber: 'R-5',
  date: '2026-11-02',
  currency: 'EUR',
  amountNet: '50',
  amountVat: '11',
  amountGross: '61',
  amountWithholdingTax: '0',
  amountOtherWithholdingTax: '0',
  splitPayment: false,
  category: null,
  entity: { id: '2001', name: 'Hosting Srl', vatNumber: '12345678903', taxCode: null, type: 'company' },
  payments: [{ id: '50', amount: '61', dueDate: '2026-11-30', paidDate: null, status: 'not_paid' }],
  ...fields,
});

describe('categoria del documento ricevuto', () => {
  it('come arriva, senza spazi ai lati; vuota ⇒ null; mai sui documenti emessi', () => {
    expect(normalizeFicDocument('received', record({ category: ' Servizi ' })).document?.category).toBe('Servizi');
    expect(normalizeFicDocument('received', record({ category: '  ' })).document?.category).toBeNull();
    expect(normalizeFicDocument('received', record()).document?.category).toBeNull();
    expect(normalizeFicDocument('issued', record({ type: 'invoice', number: '5', category: 'Servizi' })).document?.category).toBeNull();
  });

  it('senza categoria l’impronta resta quella di prima; con la categoria cambia', () => {
    const without = normalizeFicDocument('received', record()).document;
    const blank = normalizeFicDocument('received', record({ category: '' })).document;
    const withCategory = normalizeFicDocument('received', record({ category: 'Servizi' })).document;
    const other = normalizeFicDocument('received', record({ category: 'Utenze' })).document;
    expect(blank?.sourceHash).toBe(without?.sourceHash);
    expect(withCategory?.sourceHash).not.toBe(without?.sourceHash);
    expect(other?.sourceHash).not.toBe(withCategory?.sourceHash);
  });

  it('la pagina salvata prima della puntata 59 (senza categoria) si legge con la categoria null', () => {
    const { category: _omit, ...old } = record();
    const page = parseFicPage({ page: 1, lastPage: 1, total: 1, perPage: 100, documents: [old as unknown as JsonObject] });
    expect(page?.documents[0]?.category).toBeNull();
    expect(parseFicPage({ page: 1, lastPage: 1, total: 1, perPage: 100, documents: [{ ...(old as unknown as JsonObject), category: 3 }] })).toBeNull();
  });
});
