import type { ErrorResponse, InternalCostResponse, InternalCostVersionResponse, ListResponse } from '@iconweave/contracts';
import { and, eq, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Costo giornaliero interno via HTTP su PostgreSQL reale (migrazione 0031): nessun valore predefinito (versione 0,
// `current` nullo), versioni in fila con il compare-and-set, 409 sulla versione, 400 sulla forma con il campo, 422 sulla
// coerenza con il campo, audit `internal_cost_changed` del proprietario con il motivo nella stessa transazione, elenco
// delle versioni dalla più recente, isolamento tra aziende, 401 senza sessione.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Reply<T> = T & ErrorResponse;
const read = (session?: string) => api<Reply<InternalCostResponse>>('/finance/internal-cost', session ? { session } : {});
const put = (body: unknown, session?: string) =>
  api<Reply<InternalCostResponse>>('/finance/internal-cost', { method: 'PUT', body, ...(session ? { session } : {}) });
const audits = async (organizationId: string) =>
  h.db
    .select()
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.organizationId, organizationId), eq(schema.auditEvents.kind, 'internal_cost_changed')));

describe('costo giornaliero interno', () => {
  it('senza dichiarazione: versione 0 e nessun costo (nessun valore predefinito); senza sessione ⇒ 401', async () => {
    const reply = await read();
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ current: null, version: 0 });
    expect((await api('/finance/internal-cost', { session: null })).status).toBe(401);
    expect((await api('/finance/internal-cost', { method: 'PUT', body: {}, session: null })).status).toBe(401);
  });

  it('prima versione: 200, valori normalizzati, audit del proprietario col motivo', async () => {
    const reply = await put({ expectedVersion: 0, dailyCost: '350', marginThresholdPercent: '25', reason: 'Costo medio di una giornata nel 2026' });
    expect(reply.status).toBe(200);
    expect(reply.body.version).toBe(1);
    expect(reply.body.current).toMatchObject({
      version: 1,
      dailyCost: '350.00',
      currency: 'EUR',
      marginThresholdPercent: '25.00',
      reason: 'Costo medio di una giornata nel 2026',
      createdBy: h.userA,
      createdAt: NOW,
    });
    expect(await read()).toMatchObject({ body: { version: 1, current: { dailyCost: '350.00' } } });
    const events = await audits(h.organizationA);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: 'Costo medio di una giornata nel 2026' });
    expect(events[0]?.details).toMatchObject({
      internalCostVersionId: reply.body.current?.id,
      version: 1,
      before: null,
      after: { dailyCost: '350.00', currency: 'EUR', marginThresholdPercent: '25.00' },
    });
  });

  it('versione sbagliata ⇒ 409 INTERNAL_COST_VERSION_CONFLICT con il campo; nulla cambia', async () => {
    const reply = await put({ expectedVersion: 0, dailyCost: '400', marginThresholdPercent: '25', reason: 'Seconda' });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'INTERNAL_COST_VERSION_CONFLICT', field: 'expectedVersion' });
    expect((await read()).body.version).toBe(1);
    expect(await audits(h.organizationA)).toHaveLength(1);
  });

  it('forma sbagliata ⇒ 400 con il campo; costo zero o soglia oltre 100 ⇒ 422 INTERNAL_COST_INVALID con il campo', async () => {
    const base = { expectedVersion: 1, dailyCost: '400', marginThresholdPercent: '25', reason: 'Prova' };
    expect((await put({ ...base, dailyCost: '12,50' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'dailyCost' });
    expect((await put({ ...base, dailyCost: '1.234' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'dailyCost' });
    expect((await put({ ...base, currency: 'USD' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'currency' });
    expect((await put({ ...base, reason: '   ' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'reason' });
    expect((await put({ ...base, reason: 'x'.repeat(501) })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'reason' });
    expect((await put({ ...base, extra: true })).status).toBe(400);
    const zero = await put({ ...base, dailyCost: '0' });
    expect(zero.status).toBe(422);
    expect(zero.body).toMatchObject({ code: 'INTERNAL_COST_INVALID', field: 'dailyCost' });
    const over = await put({ ...base, marginThresholdPercent: '100.01' });
    expect(over.status).toBe(422);
    expect(over.body).toMatchObject({ code: 'INTERNAL_COST_INVALID', field: 'marginThresholdPercent' });
    expect((await read()).body.version).toBe(1);
  });

  it('seconda versione e elenco dalla più recente; due PUT concorrenti: uno solo vince', async () => {
    const reply = await put({ expectedVersion: 1, dailyCost: '320.50', marginThresholdPercent: '0', reason: 'Riduzione dopo la revisione' });
    expect(reply.status).toBe(200);
    expect(reply.body.current).toMatchObject({ version: 2, dailyCost: '320.50', marginThresholdPercent: '0.00' });
    const body = { expectedVersion: 2, dailyCost: '330', marginThresholdPercent: '20', reason: 'Concorrente' };
    const replies = await Promise.all([put(body), put({ ...body, dailyCost: '340' })]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const list = await api<ListResponse<InternalCostVersionResponse>>('/finance/internal-cost/versions');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(3);
    expect(list.body.items.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(list.body.items[1]).toMatchObject({ reason: 'Riduzione dopo la revisione' });
    expect((await api<ListResponse<InternalCostVersionResponse>>('/finance/internal-cost/versions?limit=1&offset=1')).body.items.map((v) => v.version)).toEqual([2]);
    expect(await audits(h.organizationA)).toHaveLength(3);
  });

  it('isolamento tra aziende: B parte da zero e le sue versioni restano sue', async () => {
    expect((await read(h.sessionB)).body).toEqual({ current: null, version: 0 });
    const reply = await put({ expectedVersion: 0, dailyCost: '500', marginThresholdPercent: '30', reason: 'Azienda B' }, h.sessionB);
    expect(reply.status).toBe(200);
    expect(reply.body.version).toBe(1);
    expect((await api<ListResponse<InternalCostVersionResponse>>('/finance/internal-cost/versions', { session: h.sessionB })).body.total).toBe(1);
    expect((await read()).body.version).toBe(3);
  });
});
