import type {
  AuditEventResponse,
  ErrorResponse,
  ListResponse,
  ModelAssignmentUpdateResponse,
  ModelBudgetResponse,
  ModelBudgetVersionResponse,
  ModelCatalogEntryResponse,
  ModelSummaryResponse,
} from '@iconweave/contracts';
import { and, eq, finishModelCall, recordStartedModelCall, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Tetto di spesa dei modelli via HTTP, su PostgreSQL reale (migrazione 0024, scheda D06): lettura senza tetto, prima
// versione, conflitto di versione (409 col campo), forma (400 col campo) e coerenza (422 col campo), audit nella stessa
// transazione, storia a pagine, somme del mese e del giorno di Roma con chiamate chiuse e prenotazioni aperte, soglie
// superate, riepilogo, isolamento tra aziende. Nessun modello si chiama: le chiamate le scrive la prova.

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

const body = (fields: Record<string, unknown> = {}) => ({
  expectedVersion: 0,
  monthlyLimitEur: '120.00',
  dailyLimitEur: '8.00',
  perCallLimitEur: '2.00',
  usdEurRate: '0.92',
  alertThresholds: [50, 80],
  reason: 'Valori proposti dalla scheda D06',
  ...fields,
});
const put = (fields: Record<string, unknown> = {}, session?: string) =>
  api<Reply<ModelBudgetResponse>>('/models/budget', { method: 'PUT', body: body(fields), ...(session ? { session } : {}) });

describe('tetto di spesa', () => {
  it('senza tetto: versione 0, valori proposti, nessun limite, agenti con modello contati', async () => {
    const reply = await api<ModelBudgetResponse>('/models/budget');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      current: null,
      version: 0,
      proposed: { monthlyLimitEur: '120.00', dailyLimitEur: '8.00', perCallLimitEur: '2.00', alertThresholds: [50, 80] },
      timeZone: 'Europe/Rome',
      now: NOW,
      month: { label: '2026-11', limitEur: null, remainingEur: null, percent: null, committedEur: '0.0000', blocked: false, crossedThresholds: [] },
      day: { label: '2026-11-13', limitEur: null, percent: null },
      openReservations: { count: 0, reservedEur: '0.0000', oldestStartedAt: null },
      agentsWithModel: 0,
    });
    // Finestre di Roma: il mese di novembre comincia alle 23:00 UTC del 31 ottobre (ora solare).
    expect(reply.body.month).toMatchObject({ start: '2026-10-31T23:00:00.000Z', end: '2026-11-30T23:00:00.000Z' });
    expect((await api<ModelSummaryResponse>('/models/summary')).body.budget).toEqual({
      configured: false,
      monthPercent: null,
      dayPercent: null,
      agentsWithModel: 0,
    });
  });

  it('forma sbagliata ⇒ 400 col campo esatto; nulla cambia', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ monthlyLimitEur: '120,00' }, 'monthlyLimitEur'],
      [{ usdEurRate: 'uno' }, 'usdEurRate'],
      [{ alertThresholds: [50, 100] }, 'alertThresholds.1'],
      [{ reason: '' }, 'reason'],
      [{ extra: true }, 'extra'],
    ];
    for (const [fields, field] of cases) {
      const reply = await put(fields);
      expect(reply.status, JSON.stringify(fields)).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field });
    }
    expect((await api<ModelBudgetResponse>('/models/budget')).body.version).toBe(0);
  });

  it('valori incoerenti ⇒ 422 MODEL_BUDGET_INVALID col campo; nulla cambia', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ monthlyLimitEur: '0' }, 'monthlyLimitEur'],
      [{ dailyLimitEur: '121' }, 'dailyLimitEur'],
      [{ perCallLimitEur: '9' }, 'perCallLimitEur'],
      [{ usdEurRate: '0.000' }, 'usdEurRate'],
      [{ alertThresholds: [80, 50] }, 'alertThresholds'],
      [{ monthlyLimitEur: '1000001' }, 'monthlyLimitEur'],
    ];
    for (const [fields, field] of cases) {
      const reply = await put(fields);
      expect(reply.status, JSON.stringify(fields)).toBe(422);
      expect(reply.body).toMatchObject({ code: 'MODEL_BUDGET_INVALID', field });
    }
    expect((await api<ModelBudgetResponse>('/models/budget')).body.version).toBe(0);
  });

  it('prima versione: salvata con l’autore, audit model_budget_changed con il motivo nella stessa transazione', async () => {
    const reply = await put();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      version: 1,
      current: {
        version: 1,
        monthlyLimitEur: '120.00',
        dailyLimitEur: '8.00',
        perCallLimitEur: '2.00',
        usdEurRate: '0.920000',
        alertThresholds: [50, 80],
        reason: 'Valori proposti dalla scheda D06',
        createdBy: h.userA,
      },
      month: { limitEur: '120.0000', remainingEur: '120.0000', percent: 0, crossedThresholds: [] },
      day: { limitEur: '8.0000', remainingEur: '8.0000' },
    });
    const events = await api<ListResponse<AuditEventResponse>>('/audit-events?kind=model_budget_changed');
    expect(events.body.items).toHaveLength(1);
    expect(events.body.items[0]).toMatchObject({ kind: 'model_budget_changed', reason: 'Valori proposti dalla scheda D06' });
    const [row] = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'model_budget_changed')));
    expect(row).toMatchObject({ actorKind: 'owner', actorUserId: h.userA });
    expect(row?.details).toMatchObject({ version: 1, before: null, after: { monthlyLimitEur: '120.00' } });
  });

  it('versione letta sbagliata ⇒ 409 MODEL_BUDGET_VERSION_CONFLICT su expectedVersion, con la versione in vigore', async () => {
    const reply = await put({ expectedVersion: 0, monthlyLimitEur: '500' });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'MODEL_BUDGET_VERSION_CONFLICT', field: 'expectedVersion', currentVersion: 1 });
    expect((await api<ModelBudgetResponse>('/models/budget')).body.current?.monthlyLimitEur).toBe('120.00');
  });

  it('modifiche concorrenti sulla stessa versione ⇒ una sola vince, l’altra 409', async () => {
    const replies = await Promise.all([
      put({ expectedVersion: 1, monthlyLimitEur: '100', reason: 'Riduzione A' }),
      put({ expectedVersion: 1, monthlyLimitEur: '90', reason: 'Riduzione B' }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await api<ModelBudgetResponse>('/models/budget')).body.version).toBe(2);
  });

  it('storia delle versioni a pagine, dalla più recente; un’altra azienda non la vede', async () => {
    const first = await api<ListResponse<ModelBudgetVersionResponse>>('/models/budget/versions?limit=1');
    expect(first.body).toMatchObject({ total: 2, limit: 1, offset: 0 });
    expect(first.body.items.map((v) => v.version)).toEqual([2]);
    const second = await api<ListResponse<ModelBudgetVersionResponse>>('/models/budget/versions?limit=1&offset=1');
    expect(second.body.items.map((v) => v.version)).toEqual([1]);
    expect((await api('/models/budget/versions?limit=1001')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit' });
    expect((await api<ListResponse<ModelBudgetVersionResponse>>('/models/budget/versions', { session: h.sessionB })).body.total).toBe(0);
    expect((await api<ModelBudgetResponse>('/models/budget', { session: h.sessionB })).body.version).toBe(0);
    expect((await api('/models/budget', { session: null })).status).toBe(401);
  });

  it('somme del mese e del giorno: chiamate chiuse al costo in euro, prenotazioni aperte sempre contate; soglie', async () => {
    await put({ expectedVersion: 2, monthlyLimitEur: '10', dailyLimitEur: '4', perCallLimitEur: '2', reason: 'Tetto piccolo per la prova' });
    const entry = await api<ModelCatalogEntryResponse>('/models/catalog', {
      method: 'POST',
      body: {
        key: 'opus-api',
        label: 'Opus (API diretta)',
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        routeConfig: {},
        retention: 'standard',
        dpa: true,
        inputPricePerMTok: '3',
        outputPricePerMTok: '15',
        priceCurrency: 'USD',
        pricesAsOf: '2026-11-17',
        capabilities: { structuredOutput: true, maxContextTokens: 200000 },
      },
    });
    expect(entry.status).toBe(201);
    const assigned = await api<ModelAssignmentUpdateResponse>('/models/assignments/rnd', {
      method: 'PUT',
      // La Ricerca ha anche la rassegna settimanale e il dossier (dati riservati): su una voce US servono le forzature per quei compiti.
      body: {
        primaryEntryId: entry.body.id,
        fallbackEntryId: null,
        effort: 'high',
        expectedVersion: 0,
        force: {
          reason: 'Prova del tetto di spesa',
          violations: [
            { taskKey: 'rnd.initiative_dossier', entryId: entry.body.id, role: 'primary' },
            { taskKey: 'rnd.task_update', entryId: entry.body.id, role: 'primary' },
            { taskKey: 'rnd.weekly_review', entryId: entry.body.id, role: 'primary' },
          ],
        },
      },
    });
    expect(assigned.status).toBe(200);
    const current = (await api<ModelBudgetResponse>('/models/budget')).body.current;
    if (!current) throw new Error('tetto mancante');
    const target = {
      agentId: (await h.db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'rnd'))))[0]?.id as string,
      dataClass: 'public' as const,
      assignmentId: assigned.body.assignment.current?.id as string,
      entryId: entry.body.id,
      route: 'anthropic_api' as const,
      modelId: 'claude-opus-5-5',
      region: 'us' as const,
      overrideId: null,
      attempt: 1 as const,
    };
    const start = (instant: string, reservedEur: string) =>
      recordStartedModelCall(h.db, {
        organizationId: h.organizationA,
        agentKey: 'rnd',
        taskKey: 'rnd.research',
        target,
        now: new Date(instant),
        reservation: { budgetVersionId: current.id, reservedEur },
      });
    // Ieri (stesso mese): chiusa a 1,5 €. Oggi: chiusa a 1,25 € e una prenotazione aperta da 2 €.
    const yesterday = await start('2026-11-12T10:00:00.000Z', '2.00');
    await finishModelCall(h.db, {
      organizationId: h.organizationA,
      callId: yesterday,
      startedAt: new Date('2026-11-12T10:00:00.000Z'),
      finishedAt: new Date('2026-11-12T10:00:05.000Z'),
      outcome: { status: 'failed', errorCode: 'TIMEOUT', usage: null },
      costEur: '1.5000',
    });
    const today = await start('2026-11-13T07:00:00.000Z', '2.00');
    await finishModelCall(h.db, {
      organizationId: h.organizationA,
      callId: today,
      startedAt: new Date('2026-11-13T07:00:00.000Z'),
      finishedAt: new Date('2026-11-13T07:00:05.000Z'),
      outcome: { status: 'completed', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0001', currency: 'USD' } },
      costEur: '1.2500',
    });
    await start('2026-11-13T07:30:00.000Z', '2.00');

    const reply = await api<ModelBudgetResponse>('/models/budget');
    expect(reply.body.month).toMatchObject({
      spentEur: '2.7500',
      reservedEur: '2.0000',
      committedEur: '4.7500',
      limitEur: '10.0000',
      remainingEur: '5.2500',
      percent: 47,
      crossedThresholds: [],
      blocked: false,
    });
    expect(reply.body.day).toMatchObject({
      spentEur: '1.2500',
      reservedEur: '2.0000',
      committedEur: '3.2500',
      limitEur: '4.0000',
      remainingEur: '0.7500',
      percent: 81,
      crossedThresholds: [50, 80],
      blocked: false,
    });
    expect(reply.body.openReservations).toEqual({ count: 1, reservedEur: '2.0000', oldestStartedAt: '2026-11-13T07:30:00.000Z' });
    expect(reply.body.agentsWithModel).toBe(1);
    expect((await api<ModelSummaryResponse>('/models/summary')).body.budget).toEqual({
      configured: true,
      monthPercent: 47,
      dayPercent: 81,
      agentsWithModel: 1,
    });

    // Il giorno dopo a Roma: il giorno riparte, il mese no; la prenotazione aperta di ieri resta nel mese.
    await h.setNow('2026-11-13T23:30:00.000Z');
    try {
      const tomorrow = await api<ModelBudgetResponse>('/models/budget');
      expect(tomorrow.body.day).toMatchObject({ label: '2026-11-14', committedEur: '0.0000', percent: 0 });
      expect(tomorrow.body.month).toMatchObject({ committedEur: '4.7500' });
    } finally {
      await h.resetNow();
    }
  });
});
