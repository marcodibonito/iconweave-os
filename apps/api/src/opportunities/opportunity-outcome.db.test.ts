import type {
  ClientResponse,
  ErrorResponse,
  OpportunityOutcomeResponse,
  OpportunityOutcomeSummaryResponse,
  OpportunityResponse,
} from '@iconweave/contracts';
import { romeDate } from '@iconweave/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Consuntivo della trattativa e indicatori dell'anno via HTTP, su PostgreSQL reale: la data di chiusura la mette il
// database alla chiusura, il consuntivo è dell'azienda della sessione (altra azienda o id non valido ⇒ 404), l'anno
// fuori intervallo ⇒ 400 con il campo. Nessuna scrittura.

let h: Harness;
let api: Api;
let client: ClientResponse;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  client = (await api<ClientResponse>('/clients', { body: { kind: 'company', name: 'Cliente consuntivo' } })).body;
});

afterAll(async () => {
  await h?.close();
});

async function closed(title: string, outcome: 'won' | 'lost'): Promise<OpportunityResponse> {
  const created = await api<OpportunityResponse>('/opportunities', { body: { clientId: client.id, title } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const reply = await api<OpportunityResponse>(`/opportunities/${created.body.id}/close`, {
    body: outcome === 'won' ? { outcome } : { outcome, reason: 'Prezzo' },
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

describe('consuntivo della trattativa', () => {
  it('senza sessione ⇒ 401; altra azienda o id non valido ⇒ 404', async () => {
    const won = await closed('Vinta', 'won');
    expect((await api(`/opportunities/${won.id}/outcome`, { session: null })).status).toBe(401);
    expect((await api(`/opportunities/${won.id}/outcome`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/opportunities/${missingId()}/outcome`)).status).toBe(404);
    expect((await api('/opportunities/non-un-id/outcome')).status).toBe(404);
  });

  it('chiusa dall’API: data di chiusura dal database, tempi con i motivi, margine effettivo non misurato', async () => {
    const won = await closed('Vinta con data', 'won');
    const reply = await api<OpportunityOutcomeResponse>(`/opportunities/${won.id}/outcome`);
    expect(reply.status).toBe(200);
    const outcome = reply.body;
    expect(outcome).toMatchObject({ opportunityId: won.id, stage: 'won', title: 'Vinta con data', currency: 'EUR' });
    expect(outcome.path.closed?.stage).toBe('won');
    expect(outcome.path.closed?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(outcome.durations.qualification.reason).toBe('NO_LEAD');
    expect(outcome.durations.toFirstSend).toEqual({ value: null, reason: 'NOT_SENT', from: 'opportunity' });
    expect(outcome.expectedMargin).toEqual({ version: null, reasons: ['NOT_SENT'], value: null });
    expect(outcome.actualMargin).toEqual({ value: null, reason: 'ACTUALS_NOT_TRACKED' });
    expect(outcome.agentCosts.total).toEqual({ reports: 0, calls: 0, chargedEur: '0.0000', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' });
  });
});

describe('indicatori dell’anno', () => {
  it('anno della chiusura, chiuse contate, soglia dei casi', async () => {
    const lost = await closed('Persa', 'lost');
    const outcome = (await api<OpportunityOutcomeResponse>(`/opportunities/${lost.id}/outcome`)).body;
    const year = Number(romeDate(new Date(outcome.path.closed?.at as string)).slice(0, 4));
    const reply = await api<OpportunityOutcomeSummaryResponse>(`/opportunities/outcomes/summary?year=${year}`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ year, minSample: 3, closedWithoutDate: { total: 0, won: 0, lost: 0 } });
    expect(reply.body.closed).toBeGreaterThanOrEqual(3);
    expect(reply.body.items.some((item) => item.opportunityId === lost.id)).toBe(true);
    expect(reply.body.indicators.conversion.reason).toBeNull();
    // l'altra azienda non vede le trattative di A
    const other = await api<OpportunityOutcomeSummaryResponse>(`/opportunities/outcomes/summary?year=${year}`, { session: h.sessionB });
    expect(other.body.closed).toBe(0);
    expect(other.body.indicators.conversion).toEqual({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0 });
    // pagine
    const page = await api<OpportunityOutcomeSummaryResponse>(`/opportunities/outcomes/summary?year=${year}&limit=1&offset=1`);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.total).toBe(reply.body.total);
  });

  it('senza anno: quello in corso a Roma secondo l’orologio dell’API', async () => {
    const reply = await api<OpportunityOutcomeSummaryResponse>('/opportunities/outcomes/summary');
    expect(reply.status).toBe(200);
    expect(reply.body.year).toBe(2026);
    expect(reply.body.currentYear).toBe(2026);
  });

  it('anno o pagine non validi ⇒ 400 con il campo', async () => {
    for (const [query, field] of [
      ['year=1999', 'year'],
      ['year=2100', 'year'],
      ['year=abc', 'year'],
      ['limit=1001', 'limit'],
      ['anno=2026', undefined],
    ] as const) {
      const reply = await api<ErrorResponse>(`/opportunities/outcomes/summary?${query}`);
      expect(reply.status, query).toBe(400);
      if (field) expect(reply.body.field).toBe(field);
    }
  });
});
