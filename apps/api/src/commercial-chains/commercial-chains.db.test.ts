import {
  AGENT_REPORT_QUEUE,
  type CommercialChainListItem,
  type CommercialChainPreviewResponse,
  type CommercialChainResponse,
  type ErrorResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { and, count, eq, insertAgentBudgetVersion, insertInternalCostVersion, insertModelBudgetVersion, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Catena commerciale via HTTP, su PostgreSQL reale (puntata 82): anteprima con passi, costo massimo e ostacoli; avvio con
// il tetto scritto dal proprietario e il costo confermato (cambiato ⇒ 409, tetto sotto il massimo ⇒ 422, ostacoli ⇒ 422,
// già in corso ⇒ 409), primo passo accodato nella stessa transazione; elenco, scheda e annullamento con il motivo;
// isolamento tra aziende. Nessun modello si chiama; nessuna email, consenso o riga del registro nasce.

let h: Harness;
let api: Api;
type Reply<T> = T & ErrorResponse & { blockers?: string[]; chainId?: string; maxCostEur?: string };
let opportunityId = '';

async function opportunity(): Promise<string> {
  const [client] = await h.db
    .insert(schema.clients)
    .values({ organizationId: h.organizationA, kind: 'company', name: 'Cliente della catena' })
    .returning({ id: schema.clients.id });
  const [row] = await h.db
    .insert(schema.opportunities)
    .values({ organizationId: h.organizationA, clientId: client?.id as string, title: 'Gestionale', stage: 'open', currency: 'EUR' })
    .returning({ id: schema.opportunities.id });
  return row?.id as string;
}

const preview = (id: string, session?: string) =>
  api<Reply<CommercialChainPreviewResponse>>(`/commercial-chains/preview?opportunityId=${id}`, session ? { session } : {});
const start = (body: unknown, session?: string) =>
  api<Reply<CommercialChainResponse>>('/commercial-chains', { method: 'POST', body, ...(session ? { session } : {}) });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  opportunityId = await opportunity();
});

afterAll(async () => {
  await h?.close();
});

describe('sessione', () => {
  it.each([
    ['GET', `/commercial-chains/preview?opportunityId=${missingId()}`],
    ['GET', '/commercial-chains'],
    ['POST', '/commercial-chains'],
    ['GET', `/commercial-chains/${missingId()}`],
    ['POST', `/commercial-chains/${missingId()}/cancel`],
  ])('%s %s senza sessione ⇒ 401', async (method, path) => {
    expect((await api(path, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) })).status).toBe(401);
  });
});

describe('catena commerciale', () => {
  it('senza tetto di spesa, modelli, costo interno e listino: ostacoli in parole, nessun avvio', async () => {
    const reply = await preview(opportunityId);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ canStart: false, maxCostEur: null, sendsNothing: true, qualificationSkipped: 'NO_LEAD' });
    expect(reply.body.blockers).toEqual(expect.arrayContaining(['BUDGET_NOT_SET', 'STEP_MODEL_DENIED', 'INTERNAL_COST_NOT_SET', 'CATALOG_EMPTY']));
    expect(reply.body.steps.map((s) => s.step)).toEqual([
      'cmo.offer_draft',
      'proposal_version',
      'cto.offer_estimate',
      'cfo.offer_review',
      'ceo.offer_assessment',
    ]);
    const refused = await start({ opportunityId, capEur: '5', expectedMaxCostEur: '0.0000' });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('COMMERCIAL_CHAIN_BLOCKED');
  });

  it('con tutto pronto: costo massimo per passo e in tutto; avvio, conflitti, elenco, scheda e annullamento', async () => {
    await insertModelBudgetVersion(h.db, {
      organizationId: h.organizationA,
      userId: h.userA,
      version: 1,
      monthlyLimitEur: '1000.00',
      dailyLimitEur: '500.00',
      perCallLimitEur: '5.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto delle prove',
      now: new Date(NOW),
    });
    const [entry] = await h.db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: h.organizationA,
        key: 'locale',
        label: 'Modello locale',
        route: 'lmstudio',
        modelId: 'qwen-prova',
        routeConfig: {},
        retention: 'zero',
        dpa: true,
        inputPricePerMtok: '1.00',
        outputPricePerMtok: '1.00',
        priceCurrency: 'EUR',
        pricesAsOf: '2026-11-17',
        capabilities: { structured_output: true, max_context_tokens: 128_000 },
        version: 1,
        createdBy: h.userA,
      })
      .returning({ id: schema.modelCatalogEntries.id });
    for (const key of ['cmo', 'cto', 'cfo', 'ceo']) {
      const [agent] = await h.db
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, key)));
      await h.db.insert(schema.modelAssignments).values({
        organizationId: h.organizationA,
        agentId: agent?.id as string,
        version: 1,
        primaryEntryId: entry?.id as string,
        effort: 'medium',
        createdBy: h.userA,
      });
    }
    await insertInternalCostVersion(h.db, {
      organizationId: h.organizationA,
      userId: h.userA,
      version: 1,
      dailyCost: '350',
      currency: 'EUR',
      marginThresholdPercent: '25',
      reason: 'Costo medio',
      now: new Date(NOW),
    });
    await h.db.insert(schema.serviceCatalogItems).values({
      organizationId: h.organizationA,
      code: 'SVIL',
      description: 'Sviluppo',
      unitAmount: '1000.00',
      currency: 'EUR',
      unit: 'forfait',
      kind: 'work',
      vatRate: '22',
      createdBy: h.userA,
      updatedBy: h.userA,
    });

    const ready = await preview(opportunityId);
    expect(ready.body).toMatchObject({ canStart: true, blockers: [], emergencyStopActive: false, runningChainId: null });
    const total = ready.body.maxCostEur as string;
    expect(total).toMatch(/^\d+\.\d{4}$/);
    const draftStep = ready.body.steps[0];
    expect(draftStep).toMatchObject({ agentKey: 'cmo', allowed: true, denyCode: null });
    expect(draftStep?.candidates[0]).toMatchObject({ role: 'primary', route: 'lmstudio', region: 'local', forced: false });
    expect(ready.body.steps[1]).toMatchObject({ step: 'proposal_version', agentKey: null, maxCostEur: '0.0000' });

    // Tetto mensile del CFO (puntata 86) che non regge il suo passo: ostacolo e agente indicato; tolto ⇒ di nuovo pronta.
    const capCfo = (version: number, monthlyLimitEur: string | null) =>
      insertAgentBudgetVersion(h.db, { organizationId: h.organizationA, agentKey: 'cfo', userId: h.userA, version, monthlyLimitEur, reason: 'Prova', now: new Date(NOW) });
    await capCfo(1, '0.01');
    const capped = await preview(opportunityId);
    expect(capped.body).toMatchObject({ canStart: false, blockers: ['BUDGET_AGENT_MONTH_EXCEEDED'], agentsOverBudget: ['cfo'] });
    expect((await start({ opportunityId, capEur: '50', expectedMaxCostEur: total })).body).toMatchObject({
      code: 'COMMERCIAL_CHAIN_BLOCKED',
      blockers: ['BUDGET_AGENT_MONTH_EXCEEDED'],
    });
    await capCfo(2, null);
    expect((await preview(opportunityId)).body).toMatchObject({ canStart: true, agentsOverBudget: [] });

    // Un'altra azienda non vede la trattativa.
    expect((await preview(opportunityId, h.sessionB)).status).toBe(404);
    expect((await start({ opportunityId, capEur: '5', expectedMaxCostEur: total }, h.sessionB)).status).toBe(404);
    // Richieste non valide.
    expect((await start({ opportunityId, capEur: '0', expectedMaxCostEur: total })).status).toBe(400);
    expect((await start({ opportunityId, capEur: '5', expectedMaxCostEur: '1' })).status).toBe(400);
    // Costo cambiato.
    const changed = await start({ opportunityId, capEur: '5', expectedMaxCostEur: '0.0001' });
    expect(changed.status).toBe(409);
    expect(changed.body).toMatchObject({ code: 'COMMERCIAL_CHAIN_COST_CHANGED', maxCostEur: total });
    // Tetto sotto il costo massimo, senza conferma.
    const below = await start({ opportunityId, capEur: '0.01', expectedMaxCostEur: total });
    expect(below.status).toBe(422);
    expect(below.body).toMatchObject({ code: 'COMMERCIAL_CHAIN_CAP_BELOW_MAX', field: 'capEur' });

    const started = await start({ opportunityId, capEur: '50', expectedMaxCostEur: total });
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ status: 'running', currentStep: 'cmo.offer_draft', capEur: '50.0000', maxCostEur: total, proposalId: null });
    expect(started.body.steps[0]).toMatchObject({ step: 'cmo.offer_draft', state: 'queued' });
    expect(started.body.events.map((e) => e.kind)).toEqual(['started', 'step_queued']);
    const jobs = await h.db.execute<{ data: { reportId: string } }>(sql`select data from pgboss.job where name = ${AGENT_REPORT_QUEUE}`);
    expect(jobs.map((j) => j.data.reportId)).toContain(started.body.steps[0]?.reportId);

    const again = await start({ opportunityId, capEur: '50', expectedMaxCostEur: total });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'COMMERCIAL_CHAIN_RUNNING', chainId: started.body.id });
    expect((await preview(opportunityId)).body.blockers).toContain('CHAIN_RUNNING');

    const list = await api<ListResponse<CommercialChainListItem>>(`/commercial-chains?opportunityId=${opportunityId}`);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).not.toHaveProperty('events');
    expect((await api<ListResponse<CommercialChainListItem>>('/commercial-chains', { session: h.sessionB })).body.total).toBe(0);
    expect((await api(`/commercial-chains/${started.body.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/commercial-chains/non-un-id')).status).toBe(404);

    expect((await api(`/commercial-chains/${started.body.id}/cancel`, { method: 'POST', body: { reason: ' ' } })).status).toBe(400);
    expect((await api(`/commercial-chains/${started.body.id}/cancel`, { method: 'POST', body: { reason: 'No' }, session: h.sessionB })).status).toBe(404);
    const cancelled = await api<Reply<CommercialChainResponse>>(`/commercial-chains/${started.body.id}/cancel`, {
      method: 'POST',
      body: { reason: 'Ho cambiato idea' },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Ho cambiato idea', cancelledBy: h.userA });
    expect(cancelled.body.steps[0]).toMatchObject({ state: 'denied', outcomeCode: 'CHAIN_CANCELLED' });
    const twice = await api<Reply<CommercialChainResponse>>(`/commercial-chains/${started.body.id}/cancel`, { method: 'POST', body: { reason: 'Ancora' } });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('COMMERCIAL_CHAIN_NOT_RUNNING');

    // Nulla verso il cliente.
    for (const table of [schema.outboundEmails, schema.approvals, schema.externalActionLedger]) {
      const [row] = await h.db.select({ n: count() }).from(table).where(eq(table.organizationId, h.organizationA));
      expect(row?.n).toBe(0);
    }
    const kinds = await h.db
      .select({ kind: schema.auditEvents.kind })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.actorKind, 'owner')));
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(['commercial_chain_started', 'commercial_chain_cancelled']));
  });
});
