import { FIC_RESOURCE, ficPaymentPayload } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  FattureInCloudProvider,
  FattureInCloudWriteProvider,
  ExactNumber,
  parseExactJson,
  ProviderError,
  type ProviderRequest,
  serializeExactJson,
} from '../../src/index.js';
import { FakeFattureInCloud, issuedDocument, receivedDocument } from '../../src/testing/index.js';

// Fornitore di scrittura delle rate di Fatture in Cloud contro il servizio finto (fetch iniettato): nessuna rete,
// nessun servizio vero. Documenti, rate e conti inventati.

const READ_TOKEN = 'tok-lettura-RICONOSCIBILE-1';
const WRITE_TOKEN = 'tok-scrittura-RICONOSCIBILE-2';
const COMPANY = '987654';

const fake = () => new FakeFattureInCloud({ token: READ_TOKEN, companyId: COMPANY, writeToken: WRITE_TOKEN });
const writer = (service: FakeFattureInCloud, options: { configured?: boolean; maxWaitSeconds?: number; sleeps?: number[]; timeoutMs?: number } = {}) =>
  new FattureInCloudWriteProvider({
    credentials: options.configured === false ? null : { accessToken: WRITE_TOKEN, companyId: COMPANY },
    fetch: service.fetch,
    timeoutMs: options.timeoutMs ?? 1000,
    maxWaitSeconds: options.maxWaitSeconds ?? 10,
    sleep: async (ms) => {
      options.sleeps?.push(ms);
    },
  });

/** Documento emesso 101 con due rate: 1010 da 61, 1011 da 61 (scadenze diverse). */
const twoRates = () =>
  issuedDocument({
    id: 101,
    payments: [
      { amount: 61, due_date: '2026-11-30', payment_terms: { days: 30, type: 'end_of_month' }, ei_raw: { codice: 'MP05' } },
      { amount: 61, due_date: '2026-12-31', status: 'paid', paid_date: '2026-11-02' },
    ],
  });

const paidPayload = (over: Partial<Parameters<typeof ficPaymentPayload>[0]> = {}) =>
  ficPaymentPayload({
    documentId: '101',
    paymentId: '1010',
    action: 'paid',
    amount: '61.00',
    dueDate: '2026-11-30',
    paidDate: '2026-11-20',
    paymentAccountId: '7',
    ...over,
  }) as unknown as JsonObject;

const request = (payload: JsonObject, operationType = 'fic.issued_invoice.payment.update'): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType,
  payload,
  idempotencyKey: 'a'.repeat(64),
  ledgerId: '00000000-0000-4000-8000-000000000002',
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

const noSecrets = (text: string) => {
  expect(text).not.toContain(WRITE_TOKEN);
  expect(text).not.toContain(READ_TOKEN);
  expect(text).not.toContain(COMPANY);
  expect(text).not.toContain('api-v2');
};

const puts = (service: FakeFattureInCloud) => service.requests.filter((r) => r.method === 'PUT');

describe('JSON esatto', () => {
  it('rimanda numeri e campi come letti, carattere per carattere', () => {
    const text = '{"a":1.10,"b":[12345678901234567890,0.1],"c":{"d":null,"e":"x\\"y"},"f":true}';
    expect(serializeExactJson(parseExactJson(text))).toBe(text);
    expect(serializeExactJson({ id: new ExactNumber('7') })).toBe('{"id":7}');
  });
});

describe('fornitore di scrittura: incasso', () => {
  it('legge, rimanda l’intero elenco con la sola rata cambiata, rilegge e conferma', async () => {
    const service = fake().put('issued', twoRates());
    const response = await writer(service).execute(request(paidPayload()));
    expect(response).toMatchObject({
      remoteOperationId: '101:1010',
      result: { documentId: '101', paymentId: '1010', status: 'paid', paidDate: '2026-11-20', paymentAccountId: '7' },
      costCents: 0,
    });
    expect(service.requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
      `GET /c/${COMPANY}/issued_documents/101`,
      `PUT /c/${COMPANY}/issued_documents/101`,
      `GET /c/${COMPANY}/issued_documents/101`,
    ]);
    expect(service.requests.every((r) => r.authorization === `Bearer ${WRITE_TOKEN}`)).toBe(true);
    const [write] = service.writes;
    const body = JSON.parse(write?.body ?? '') as { data: { payments_list: Array<Record<string, unknown>> } };
    expect(Object.keys(body)).toEqual(['data']);
    expect(Object.keys(body.data)).toEqual(['payments_list']);
    const [first, second] = body.data.payments_list;
    // rata cambiata: solo stato, data e conto; termini ed `ei_raw` come letti
    expect(first).toMatchObject({
      id: 1010,
      amount: 61,
      due_date: '2026-11-30',
      status: 'paid',
      paid_date: '2026-11-20',
      payment_account: { id: 7 },
      payment_terms: { days: 30, type: 'end_of_month' },
      ei_raw: { codice: 'MP05' },
    });
    // l'altra rata identica, campo per campo
    expect(second).toEqual(twoRates().payments_list instanceof Array ? (twoRates().payments_list as unknown[])[1] : null);
  });

  it('documento ricevuto: stesso percorso sull’altra raccolta', async () => {
    const service = fake().put('received', receivedDocument({ id: 55, payments: [{ amount: 30.5, due_date: '2026-11-15' }] }));
    const payload = paidPayload({ documentId: '55', paymentId: '550', amount: '30.50', dueDate: '2026-11-15' });
    await writer(service).execute(request(payload, 'fic.received_invoice.payment.update'));
    expect(service.writes[0]?.collection).toBe('received');
    expect((service.document('received', 55)?.payments_list as Array<Record<string, unknown>>)[0]).toMatchObject({ status: 'paid' });
  });

  it('storno: la rata diventa stornata, data e conto restano come letti', async () => {
    const service = fake().put('issued', twoRates());
    const payload = ficPaymentPayload({ documentId: '101', paymentId: '1010', action: 'reversed', amount: '61.00', dueDate: '2026-11-30', paidDate: null, paymentAccountId: null });
    const response = await writer(service).execute(request(payload as unknown as JsonObject));
    expect(response.result).toMatchObject({ status: 'reversed', paymentAccountId: null });
    const item = (service.document('issued', 101)?.payments_list as Array<Record<string, unknown>>)[0];
    expect(item).toMatchObject({ status: 'reversed', paid_date: null, payment_account: { id: 1, name: 'Conto corrente' } });
  });
});

describe('fornitore di scrittura: blocchi ed errori', () => {
  it('documento cambiato (importo, scadenza, rata pagata o assente) ⇒ errore certo, nessun PUT', async () => {
    for (const payload of [
      paidPayload({ amount: '60.00' }),
      paidPayload({ dueDate: '2026-12-01' }),
      paidPayload({ paymentId: '1011', dueDate: '2026-12-31' }),
      paidPayload({ paymentId: '9999' }),
    ]) {
      const service = fake().put('issued', twoRates());
      const error = await failure(writer(service).execute(request(payload)));
      expect(error).toMatchObject({ code: 'FIC_DOCUMENT_CHANGED', certain: true });
      expect(puts(service)).toHaveLength(0);
    }
  });

  it('payload diverso dalla forma ammessa ⇒ rifiutato prima di ogni richiesta', async () => {
    const service = fake().put('issued', twoRates());
    for (const payload of [
      { ...paidPayload(), extra: 'x' },
      { ...paidPayload(), companyId: 'altra' },
      { ...paidPayload(), paymentAccountId: 'abc' },
      { ...paidPayload(), amount: '61' },
    ]) {
      expect(await failure(writer(service).execute(request(payload as JsonObject)))).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    }
    expect(service.requests).toHaveLength(0);
  });

  it('senza token di scrittura ⇒ NOT_CONFIGURED; il token di lettura non scrive', async () => {
    const service = fake().put('issued', twoRates());
    expect(await failure(writer(service, { configured: false }).execute(request(paidPayload())))).toMatchObject({ code: 'NOT_CONFIGURED', certain: true });
    const readOnly = new FattureInCloudWriteProvider({ credentials: { accessToken: READ_TOKEN, companyId: COMPANY }, fetch: service.fetch, timeoutMs: 1000 });
    expect(await failure(readOnly.execute(request(paidPayload())))).toMatchObject({ code: 'FORBIDDEN', certain: true });
    expect(service.writes).toHaveLength(0);
  });

  it('4xx sul PUT ⇒ errore certo con il codice; lettura non riuscita ⇒ errore certo', async () => {
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'before', before: () => undefined }, { kind: 'status', status: 422 });
    const rejected = await failure(writer(service).execute(request(paidPayload())));
    expect(rejected).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    noSecrets(rejected.message);
    service.script({ kind: 'status', status: 404 });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'DOCUMENT_NOT_FOUND', certain: true });
    service.script({ kind: 'status', status: 503 });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'SERVER_ERROR', certain: true });
    service.script({ kind: 'network' });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'NETWORK', certain: true });
    expect(service.writes).toHaveLength(0);
  });

  it('5xx, rete o attesa scaduta sul PUT ⇒ esito incerto, mai un secondo invio', async () => {
    for (const behaviour of [{ kind: 'status', status: 502 }, { kind: 'network' }, { kind: 'hang' }] as const) {
      const service = fake().put('issued', twoRates());
      service.script({ kind: 'before', before: () => undefined }, behaviour);
      const error = await failure(writer(service, { timeoutMs: 50 }).execute(request(paidPayload())));
      expect(error.certain).toBe(false);
      noSecrets(error.message);
      expect(puts(service)).toHaveLength(1);
    }
  });

  it('PUT applicato ma risposta 500: incerto; rilettura che non conferma: incerto', async () => {
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'before', before: () => undefined }, { kind: 'applied-then', status: 500 });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'SERVER_ERROR', certain: false });
    expect(service.writes).toHaveLength(1);

    const other = fake().put('issued', twoRates());
    other.script({ kind: 'before', before: () => undefined }, { kind: 'before', before: () => undefined }, { kind: 'status', status: 503 });
    expect(await failure(writer(other).execute(request(paidPayload())))).toMatchObject({ code: 'WRITE_NOT_CONFIRMED', certain: false });
  });

  it('429 sul PUT: attende Retry-After entro il tetto e riprova; oltre il tetto ⇒ errore certo', async () => {
    const sleeps: number[] = [];
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'before', before: () => undefined }, { kind: 'status', status: 429, retryAfter: '3' });
    await writer(service, { sleeps }).execute(request(paidPayload()));
    expect(sleeps).toEqual([3000]);
    expect(puts(service)).toHaveLength(2);
    expect(service.writes).toHaveLength(1);

    const slow = fake().put('issued', twoRates());
    slow.script({ kind: 'before', before: () => undefined }, { kind: 'status', status: 429, retryAfter: '60' });
    expect(await failure(writer(slow).execute(request(paidPayload())))).toMatchObject({ code: 'RATE_LIMITED', certain: true, retryAfterSeconds: 60 });
    expect(slow.writes).toHaveLength(0);
  });
});

describe('verifica di un esito incerto', () => {
  it('rata nello stato chiesto ⇒ found; ancora da pagare come prima ⇒ absent; altro ⇒ inconclusive', async () => {
    const service = fake().put('issued', twoRates());
    const provider = writer(service);
    expect(await provider.verify(request(paidPayload()))).toMatchObject({ status: 'absent', evidence: { outcome: 'unchanged' } });
    await provider.execute(request(paidPayload()));
    expect(await provider.verify(request(paidPayload()))).toMatchObject({
      status: 'found',
      remoteOperationId: '101:1010',
      result: { status: 'paid', paidDate: '2026-11-20' },
    });
    // pagata con un'altra data: non è la nostra scrittura
    expect(await provider.verify(request(paidPayload({ paidDate: '2026-11-19' })))).toMatchObject({ status: 'inconclusive' });
    expect(service.writes).toHaveLength(1);
  });

  it('documento non leggibile o senza token ⇒ inconclusive, nessuna scrittura', async () => {
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'status', status: 500 });
    expect(await writer(service).verify(request(paidPayload()))).toMatchObject({ status: 'inconclusive', evidence: { reason: 'READ_FAILED' } });
    expect(await writer(service, { configured: false }).verify(request(paidPayload()))).toMatchObject({ status: 'inconclusive' });
    expect(service.writes).toHaveLength(0);
  });
});

describe('letture', () => {
  it('fic.document.get: le rate senza conti né IBAN', async () => {
    const service = fake().put('issued', twoRates());
    const response = await writer(service).execute(
      request({ companyId: FIC_RESOURCE, direction: 'issued', documentId: '101' }, 'fic.document.get'),
    );
    expect(response.result).toEqual({
      documentId: '101',
      payments: [
        { id: '1010', amount: '61', dueDate: '2026-11-30', status: 'not_paid', paidDate: null },
        { id: '1011', amount: '61', dueDate: '2026-12-31', status: 'paid', paidDate: '2026-11-02' },
      ],
    });
    expect(JSON.stringify(response.result)).not.toContain('IT60');
  });

  it('fic.payment_accounts.list dal fornitore di lettura: identificativo, nome, tipo, IBAN', async () => {
    const service = fake();
    service.paymentAccounts = [
      { id: 7, name: 'Banca principale', type: 'standard', iban: 'IT60X0542811101000000123456', sia: 'X', virtual: false },
      { id: 8, name: 'Cassa', type: 'cash', iban: null },
    ];
    const reader = new FattureInCloudProvider({ credentials: { accessToken: READ_TOKEN, companyId: COMPANY }, fetch: service.fetch, timeoutMs: 1000 });
    const response = await reader.execute({ ...request({ companyId: FIC_RESOURCE }, 'fic.payment_accounts.list'), idempotencyKey: null, ledgerId: null });
    expect(service.requests[0]?.url.pathname).toBe(`/c/${COMPANY}/info/payment_accounts`);
    expect(response.result).toEqual({
      accounts: [
        { id: '7', name: 'Banca principale', type: 'standard', iban: 'IT60X0542811101000000123456' },
        { id: '8', name: 'Cassa', type: 'cash', iban: null },
      ],
    });
    expect(await failure(reader.execute(request({ companyId: FIC_RESOURCE, extra: 1 } as JsonObject, 'fic.payment_accounts.list')))).toMatchObject({
      code: 'REQUEST_REJECTED',
    });
  });
});

describe('FattureInCloudWriteProvider: richiesta mai partita (puntata 112)', () => {
  it('PUT con la connessione mai aperta ⇒ NOT_SENT certo, rata invariata, nessun segreto', async () => {
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH']) {
      const service = fake().put('issued', twoRates());
      service.script({ kind: 'before', before: () => undefined }, { kind: 'not_sent', code });
      const error = await failure(writer(service).execute(request(paidPayload())));
      expect(error, code).toMatchObject({ code: 'NOT_SENT', certain: true });
      expect(error.message).toContain('la richiesta non è partita');
      noSecrets(error.message);
      expect(service.writes).toHaveLength(0);
    }
  });

  it('lettura del documento mai partita ⇒ NOT_SENT certo, nessun PUT', async () => {
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'not_sent' });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'NOT_SENT', certain: true });
    expect(puts(service)).toHaveLength(0);
  });

  it('rete senza una causa certa sul PUT ⇒ NETWORK incerto, come prima', async () => {
    const service = fake().put('issued', twoRates());
    service.script({ kind: 'before', before: () => undefined }, { kind: 'network' });
    expect(await failure(writer(service).execute(request(paidPayload())))).toMatchObject({ code: 'NETWORK', certain: false });
  });
});
