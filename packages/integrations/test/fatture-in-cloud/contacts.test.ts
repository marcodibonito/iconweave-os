import { FIC_RESOURCE } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { FattureInCloudProvider, ProviderError, type ProviderRequest } from '../../src/index.js';
import { FakeFattureInCloud } from '../../src/testing/index.js';

// Anagrafica di Fatture in Cloud (puntata 102): lettura dal fornitore contro il servizio finto (nessuna rete). Indirizzi
// inventati, con valori riconoscibili che nessun messaggio deve ripetere.

const TOKEN = 'tok-lettura-RICONOSCIBILE-9';
const COMPANY = '987654';
const page = (overrides: JsonObject = {}): JsonObject => ({ companyId: FIC_RESOURCE, page: 1, limit: 100, ...overrides });

const request = (operationType: string, payload: JsonObject): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType,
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

const setup = (configured = true) => {
  const service = new FakeFattureInCloud({ token: TOKEN, companyId: COMPANY });
  const provider = new FattureInCloudProvider({
    credentials: configured ? { accessToken: TOKEN, companyId: COMPANY } : null,
    fetch: service.fetch,
    timeoutMs: 1000,
  });
  return { service, read: (operation: string, payload = page()) => provider.execute(request(operation, payload)), provider };
};

describe('fic.clients.list e fic.suppliers.list', () => {
  it.each([
    ['fic.clients.list', 'clients'],
    ['fic.suppliers.list', 'suppliers'],
  ] as const)('%s chiede email e PEC, e restituisce solo i campi usati (della PEC, se c’è)', async (operation, kind) => {
    const { service, read, provider } = setup();
    expect(provider.operations).toContain(operation);
    service.entities[kind].push(
      { id: 11, name: 'Rossi Srl', email: 'info@rossi.example', certified_email: 'rossi@pec-SENTINELLA.example', phone: '081', vat_number: '1' },
      { id: 12, name: 'Senza', email: null },
      { id: 13, name: 'Vuota', email: '', certified_email: '' },
    );
    const { result } = await read(operation);
    const url = service.requests[0]?.url;
    expect(url?.pathname).toBe(`/c/${COMPANY}/entities/${kind}`);
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({ fields: 'id,email,certified_email', page: '1', per_page: '100' });
    expect(service.requests[0]?.method).toBe('GET');
    expect(result).toEqual({
      page: 1,
      lastPage: 1,
      contacts: [
        { id: '11', email: 'info@rossi.example', hasCertifiedEmail: true },
        { id: '12', email: null, hasCertifiedEmail: false },
        { id: '13', email: '', hasCertifiedEmail: false },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('SENTINELLA');
  });

  it('una pagina per volta, sempre dalla nostra richiesta', async () => {
    const { service, read } = setup();
    service.entities.clients.push(...Array.from({ length: 5 }, (_, i) => ({ id: i + 1, email: `c${i + 1}@x.example` })));
    expect((await read('fic.clients.list', page({ limit: 2, page: 3 }))).result).toMatchObject({ page: 3, lastPage: 3, contacts: [{ id: '5' }] });
    expect((await read('fic.clients.list', page({ limit: 2 }))).result).toMatchObject({ page: 1, lastPage: 3 });
  });

  it('permesso del token mancante ⇒ FORBIDDEN; limite ⇒ RATE_LIMITED con l’attesa', async () => {
    const { service, read } = setup();
    service.missingEntityScopes.add('clients');
    expect((await failure(read('fic.clients.list'))).code).toBe('FORBIDDEN');
    expect((await read('fic.suppliers.list')).result).toMatchObject({ contacts: [] });
    service.missingEntityScopes.clear();
    service.entityResponse = () => ({ status: 429, retryAfter: '7' });
    expect(await failure(read('fic.clients.list'))).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 7 });
  });

  it('richieste fuori forma rifiutate; senza credenziali NOT_CONFIGURED', async () => {
    const { service, read } = setup();
    for (const bad of [page({ fields: 'name' }), page({ companyId: '1' }), page({ page: 0 }), page({ limit: 101 }), page({ limit: '5' })]) {
      expect((await failure(read('fic.clients.list', bad))).code).toBe('REQUEST_REJECTED');
    }
    expect(service.requests).toHaveLength(0);
    expect((await failure(setup(false).read('fic.clients.list'))).code).toBe('NOT_CONFIGURED');
  });

  it('risposte strane: rifiutate senza ripetere il valore ricevuto', async () => {
    const { service, read } = setup();
    const envelope = (data: unknown, extra = {}) => ({ data, current_page: 1, last_page: 1, total: 1, per_page: 100, ...extra });
    const secret = 'riservato-SENTINELLA@x.example';
    for (const body of [
      envelope('boh'),
      envelope([{ email: secret }]),
      envelope([{ id: secret, email: secret }]),
      envelope([{ id: 1, email: { address: secret } }]),
      envelope([{ id: 1, email: [secret] }]),
      envelope([{ id: 1, email: null, certified_email: 5 }]),
      envelope([secret]),
      envelope([], { current_page: 2 }),
      envelope([], { last_page: null }),
      envelope(Array.from({ length: 101 }, (_, i) => ({ id: i, email: secret }))),
    ]) {
      service.entityResponse = () => ({ status: 200, body });
      const error = await failure(read('fic.clients.list'));
      expect(error.code).toBe('RESPONSE_INVALID');
      expect(error.message).not.toContain('SENTINELLA');
    }
  });

  it('testo ostile: resta un dato, tagliato', async () => {
    const { service, read } = setup();
    const hostile = 'a@b.example\r\nBcc: tutti@x.example';
    service.entities.clients.push({ id: 1, email: hostile }, { id: 2, email: 'x'.repeat(5000) });
    const { contacts } = (await read('fic.clients.list')).result as unknown as { contacts: { email: string }[] };
    expect(contacts.map((c) => c.email.length)).toEqual([hostile.length, 1000]);
  });

  it('oltre il tetto un indirizzo tagliato a metà si toglie: non deve sembrarne un altro', async () => {
    const { service, read } = setup();
    const long = `${'a@rossi.example;'.repeat(62)}bb@verdi.example.com; c@x.example`;
    const exact = `${'a'.repeat(990)};b@x.it,altro@x.example`;
    service.entities.clients.push({ id: 1, email: long }, { id: 2, email: exact });
    const { result } = await read('fic.clients.list');
    const [first, second] = (result as { contacts: Array<{ email: string }> }).contacts;
    expect(first?.email).toBe('a@rossi.example;'.repeat(62));
    expect(second?.email).toBe(`${'a'.repeat(990)};b@x.it,`);
  });
});
