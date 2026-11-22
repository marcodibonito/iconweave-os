import type {
  ErrorResponse,
  InitiativeDetailResponse,
  InitiativeListResponse,
  InitiativeSummaryResponse,
  PolicyResponse,
} from '@iconweave/contracts';
import { insertInitiative, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Registro delle iniziative via HTTP, su PostgreSQL reale: sempre del proprietario, ciclo di vita con motivi e requisiti,
// consuntivo firmato dall'utente della sessione, isolamento tra aziende e i due tetti della regola 6 (T11: oltre il tetto
// si rifiuta, mai in coda; T03: il tetto lo fissa la policy a versioni). Anche due autorizzazioni in corsa.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Detail = InitiativeDetailResponse & ErrorResponse & { blockers: InitiativeDetailResponse['blockers'] };

/** Contenuto completo: si può autorizzare. */
const READY = {
  alternatives: ['Non fare nulla', 'Comprare un prodotto', 'Affidarlo a un consulente'],
  evidence: [{ source: 'Colloqui con tre clienti', certainty: 'fact' }],
  maxCostEur: '1500',
  deadline: '2030-12-31',
  stopRule: 'Fermarsi se dopo un mese nessun cliente lo prova',
  completionCriterion: 'Due offerte preparate con lo strumento',
};

async function create(body: Record<string, unknown> = {}, session?: string): Promise<InitiativeDetailResponse> {
  const reply = await api<InitiativeDetailResponse>('/initiatives', {
    body: { kind: 'strategic', title: 'Nuovo servizio', objective: 'Vendere un servizio in più', responsibleAgentKey: 'ceo', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const move = (id: string, body: Record<string, unknown>, session?: string) =>
  api<Detail>(`/initiatives/${id}/transitions`, { body, ...(session ? { session } : {}) });

/** Porta l'iniziativa attraverso gli stati indicati (con un motivo dove serve). */
async function advance(initiative: InitiativeDetailResponse, steps: string[], session?: string): Promise<InitiativeDetailResponse> {
  let current = initiative;
  for (const to of steps) {
    const reply = await move(current.id, { to, expectedVersion: current.version, reason: 'Motivo di prova' }, session);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    current = reply.body;
  }
  return current;
}

async function setPolicyCap(kind: string, cap: number, session?: string): Promise<void> {
  const policy = await api<PolicyResponse>('/policy', session ? { session } : {});
  const reply = await api('/policy/changes', {
    body: { expectedVersion: policy.body.version, command: { kind, cap }, reason: 'Prova del tetto', evidence: 'Evidenza di prova' },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
}

describe('creazione e lettura', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/initiatives', { session: null })).status).toBe(401);
    expect((await api('/initiatives', { session: null, body: { kind: 'strategic' } })).status).toBe(401);
  });

  it("nasce DRAFT alla versione 1, sempre del proprietario, con la prima riga di storia", async () => {
    const created = await create({ ...READY, risks: ['Poco tempo'] });
    expect(created).toMatchObject({
      origin: 'owner',
      kind: 'strategic',
      status: 'DRAFT',
      version: 1,
      createdBy: h.userA,
      createdAt: NOW,
      maxCostEur: '1500.00',
      evidence: [{ source: 'Colloqui con tre clienti', certainty: 'fact', note: null }],
      editable: true,
      overBudget: false,
      overdue: false,
      lead: null,
      opportunity: null,
    });
    expect(created.transitions).toEqual([
      expect.objectContaining({ version: 1, fromStatus: null, toStatus: 'DRAFT', actorUserId: h.userA, actorAgentKey: null }),
    ]);
    expect(created.allowedTransitions.map((next) => next.to)).toEqual(['PROPOSED', 'CANCELLED']);
    expect(created.allowedTransitions.find((next) => next.to === 'CANCELLED')?.reasonRequired).toBe(true);
    expect((await api(`/initiatives/${created.id}`)).body).toEqual(created);
  });

  it("l'origine non si dichiara: 400 anche per «owner»", async () => {
    for (const origin of ['owner', 'ceo']) {
      const reply = await api<ErrorResponse>('/initiatives', {
        body: { kind: 'research', title: 'X', objective: 'Y', responsibleAgentKey: 'rnd', origin },
      });
      expect(reply.status).toBe(400);
      expect(reply.body.code).toBe('REQUEST_INVALID');
    }
  });

  it('scadenza passata su una iniziativa aperta ⇒ in ritardo (calcolato alla lettura)', async () => {
    const late = await create({ deadline: '2026-11-01' });
    expect(late.overdue).toBe(true);
  });

  it("elenco con filtri, pagine, tetto unico e i tetti in uso", async () => {
    await create({ kind: 'research', responsibleAgentKey: 'rnd' });
    const all = await api<InitiativeListResponse>('/initiatives');
    expect(all.status).toBe(200);
    expect(all.body.caps).toEqual({
      dailyInitiativeCap: 3,
      dailyIsProposed: true,
      autonomousToday: 0,
      concurrentResearchCap: 2,
      researchIsProposed: true,
      researchActive: 0,
      today: '2026-11-13',
    });
    const research = await api<InitiativeListResponse>('/initiatives?kind=research');
    expect(research.body.items.every((item) => item.kind === 'research')).toBe(true);
    expect(research.body.total).toBeGreaterThan(0);
    const drafts = await api<InitiativeListResponse>('/initiatives?status=DRAFT&origin=owner&limit=1');
    expect(drafts.body.items).toHaveLength(1);
    expect(drafts.body.total).toBe(all.body.total);
    expect((await api<ErrorResponse>('/initiatives?limit=1001')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit' });
    expect((await api<ErrorResponse>('/initiatives?status=draft')).status).toBe(400);
  });

  it('riepilogo per stato', async () => {
    const summary = await api<InitiativeSummaryResponse>('/initiatives/summary');
    expect(summary.status).toBe(200);
    expect(Object.keys(summary.body.byStatus)).toHaveLength(10);
    expect(summary.body.total).toBe(Object.values(summary.body.byStatus).reduce((a, b) => a + b, 0));
    expect(summary.body.caps.concurrentResearchCap).toBe(2);
  });
});

describe('isolamento tra aziende', () => {
  it("l'iniziativa di un'altra azienda o un id non valido ⇒ 404", async () => {
    const mine = await create();
    expect((await api(`/initiatives/${mine.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/initiatives/${missingId()}`)).status).toBe(404);
    expect((await api('/initiatives/non-un-id')).status).toBe(404);
    expect((await move(mine.id, { to: 'PROPOSED', expectedVersion: 1 }, h.sessionB)).status).toBe(404);
    expect((await api(`/initiatives/${mine.id}`, { method: 'PATCH', body: { expectedVersion: 1, title: 'Altro' }, session: h.sessionB })).status).toBe(
      404,
    );
    const listB = await api<InitiativeListResponse>('/initiatives', { session: h.sessionB });
    expect(listB.body.items.some((item) => item.id === mine.id)).toBe(false);
  });

  it("lead, trattativa e agente di un'altra azienda (o inesistenti) ⇒ 422 sul campo", async () => {
    const [leadB] = await h.db.execute<{ id: string }>(
      sql`insert into leads (organization_id, source, received_at, legal_basis) values (${h.organizationB}, 'manual', now(), 'prova') returning id`,
    );
    const base = { kind: 'strategic', title: 'X', objective: 'Y', responsibleAgentKey: 'ceo' };
    const lead = await api<ErrorResponse>('/initiatives', { body: { ...base, leadId: leadB?.id } });
    expect(lead.status).toBe(422);
    expect(lead.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'leadId' });
    const opportunity = await api<ErrorResponse>('/initiatives', { body: { ...base, opportunityId: missingId() } });
    expect(opportunity.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'opportunityId' });
    const agent = await api<ErrorResponse>('/initiatives', { body: { ...base, responsibleAgentKey: 'nessuno' } });
    expect(agent.body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'responsibleAgentKey' });
  });

  it('lead della stessa azienda: collegato, con il nome', async () => {
    const [leadA] = await h.db.execute<{ id: string }>(
      sql`insert into leads (organization_id, source, received_at, legal_basis, company_name) values (${h.organizationA}, 'manual', now(), 'prova', 'Rossi Srl') returning id`,
    );
    const linked = await create({ leadId: leadA?.id });
    expect(linked.lead).toEqual({ id: leadA?.id, name: 'Rossi Srl' });
  });
});

describe('modifica', () => {
  it('versione sbagliata ⇒ 409 INITIATIVE_VERSION_CONFLICT; giusta ⇒ versione +1', async () => {
    const initiative = await create();
    const stale = await api<ErrorResponse>(`/initiatives/${initiative.id}`, { method: 'PATCH', body: { expectedVersion: 7, title: 'Altro' } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'INITIATIVE_VERSION_CONFLICT', field: 'expectedVersion' });
    const ok = await api<InitiativeDetailResponse>(`/initiatives/${initiative.id}`, {
      method: 'PATCH',
      body: { expectedVersion: 1, title: 'Titolo nuovo', stopRule: '' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ title: 'Titolo nuovo', version: 2, stopRule: null, status: 'DRAFT' });
  });

  it('fuori da DRAFT, PROPOSED, EVALUATING ⇒ 409 INITIATIVE_NOT_EDITABLE', async () => {
    const authorized = await advance(await create(READY), ['PROPOSED', 'EVALUATING', 'AUTHORIZED']);
    expect(authorized.editable).toBe(false);
    const reply = await api<ErrorResponse>(`/initiatives/${authorized.id}`, {
      method: 'PATCH',
      body: { expectedVersion: authorized.version, title: 'No' },
    });
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe('INITIATIVE_NOT_EDITABLE');
  });
});

describe('ciclo di vita', () => {
  it('transizione non nel ciclo ⇒ 409; versione vecchia ⇒ 409', async () => {
    const initiative = await create(READY);
    const skip = await move(initiative.id, { to: 'AUTHORIZED', expectedVersion: 1 });
    expect(skip.status).toBe(409);
    expect(skip.body).toMatchObject({ code: 'INITIATIVE_TRANSITION_NOT_ALLOWED', field: 'to' });
    const stale = await move(initiative.id, { to: 'PROPOSED', expectedVersion: 4 });
    expect(stale.body.code).toBe('INITIATIVE_VERSION_CONFLICT');
  });

  it('motivo mancante per annullare, rifiutare o bloccare ⇒ 400 sul campo reason', async () => {
    const initiative = await create();
    const reply = await move(initiative.id, { to: 'CANCELLED', expectedVersion: 1 });
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'reason' });
    const blank = await move(initiative.id, { to: 'CANCELLED', expectedVersion: 1, reason: '   ' });
    expect(blank.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'reason' });
    const report = await move(initiative.id, { to: 'PROPOSED', expectedVersion: 1, report: { outcome: 'stopped' } });
    expect(report.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'report' });
  });

  it('requisiti mancanti per autorizzare ⇒ 422 con i blocchi; la scheda li mostra prima', async () => {
    const evaluating = await advance(await create({ alternatives: ['Una sola'] }), ['PROPOSED', 'EVALUATING']);
    expect(evaluating.blockers.map((blocker) => blocker.code)).toEqual([
      'ALTERNATIVES_TOO_FEW',
      'MAX_COST_MISSING',
      'DEADLINE_MISSING',
      'STOP_RULE_MISSING',
      'COMPLETION_CRITERION_MISSING',
      'EVIDENCE_MISSING',
    ]);
    const reply = await move(evaluating.id, { to: 'AUTHORIZED', expectedVersion: evaluating.version });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'INITIATIVE_REQUIREMENTS_MISSING', field: 'alternatives' });
    expect(reply.body.blockers).toHaveLength(6);
    // il rifiuto con motivo resta possibile
    const rejected = await move(evaluating.id, { to: 'REJECTED', expectedVersion: evaluating.version, reason: 'Non conviene' });
    expect(rejected.body).toMatchObject({ status: 'REJECTED', allowedTransitions: [] });
  });

  it('fino al consuntivo: incompleto ⇒ 422 REPORT_INCOMPLETE; completo ⇒ firmato dalla sessione; poi finale', async () => {
    const review = await advance(await create(READY), ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS', 'BLOCKED', 'IN_PROGRESS', 'UNDER_REVIEW']);
    const back = await advance(review, ['IN_PROGRESS', 'UNDER_REVIEW']);
    expect(back.transitions.at(-2)).toMatchObject({ fromStatus: 'UNDER_REVIEW', toStatus: 'IN_PROGRESS', reason: 'Motivo di prova' });
    const incomplete = await move(back.id, { to: 'COMPLETED', expectedVersion: back.version, report: { outcome: 'goal_met' } });
    expect(incomplete.status).toBe(422);
    expect(incomplete.body).toMatchObject({ code: 'INITIATIVE_REQUIREMENTS_MISSING', field: 'report.actualCostEur' });
    const noReport = await move(back.id, { to: 'COMPLETED', expectedVersion: back.version });
    expect(noReport.body.code).toBe('INITIATIVE_REQUIREMENTS_MISSING');
    const done = await move(back.id, {
      to: 'COMPLETED',
      expectedVersion: back.version,
      report: { outcome: 'goal_met', actualCostEur: '1800', decision: 'continue_with_new_decision', report: 'Due offerte fatte' },
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({
      status: 'COMPLETED',
      outcome: 'goal_met',
      actualCostEur: '1800.00',
      decision: 'continue_with_new_decision',
      reviewedBy: h.userA,
      completedAt: NOW,
      overBudget: true,
      overdue: false,
      allowedTransitions: [],
    });
    expect(done.body.transitions.at(-1)).toMatchObject({ toStatus: 'COMPLETED', actorUserId: h.userA });
    const after = await move(done.body.id, { to: 'CANCELLED', expectedVersion: done.body.version, reason: 'Tardi' });
    expect(after.status).toBe(409);
    expect(after.body.code).toBe('INITIATIVE_TRANSITION_NOT_ALLOWED');
  });
});

describe('tetti della regola 6 (T11)', () => {
  it('le iniziative del proprietario non contano nel tetto giornaliero; quelle autonome sì', async () => {
    for (let i = 0; i < 4; i += 1) await create({ title: `Del proprietario ${i}` });
    const before = await api<InitiativeListResponse>('/initiatives?limit=1');
    expect(before.body.caps.autonomousToday).toBe(0);
    const content = {
      title: 'Proposta del CEO',
      objective: 'Obiettivo',
      responsibleAgentKey: 'ceo',
      evidence: [],
      risks: [],
      alternatives: [],
      maxCostEur: null,
      deadline: null,
      environment: null,
      completionCriterion: null,
      stopRule: null,
      leadId: null,
      opportunityId: null,
    };
    for (let i = 0; i < 3; i += 1) {
      await h.db.transaction((tx) =>
        insertInitiative(tx, { ...content, organizationId: h.organizationA, origin: 'ceo', kind: 'strategic', createdBy: null, now: new Date(NOW) }),
      );
    }
    const after = await api<InitiativeListResponse>('/initiatives?origin=ceo');
    expect(after.body.total).toBe(3);
    expect(after.body.caps.autonomousToday).toBe(3);
    // la quarta è rifiutata dal database (il tetto proposto vale comunque), non messa in coda
    await expect(
      h.db.transaction((tx) =>
        insertInitiative(tx, { ...content, organizationId: h.organizationA, origin: 'rnd', kind: 'research', createdBy: null, now: new Date(NOW) }),
      ),
    ).rejects.toThrow();
    expect((await api<InitiativeListResponse>('/initiatives?origin=rnd')).body.total).toBe(0);
  });

  it('ricerca oltre il tetto della policy ⇒ 409 con i numeri; le strategiche non contano', async () => {
    await setPolicyCap('set_concurrent_research_cap', 1);
    const policy = await api<PolicyResponse>('/policy');
    expect(policy.body.limits).toMatchObject({ concurrentResearchCap: 1, concurrentResearchCapIsProposed: false });
    const first = await advance(await create({ ...READY, kind: 'research', responsibleAgentKey: 'rnd' }), ['PROPOSED', 'EVALUATING', 'AUTHORIZED']);
    const second = await advance(await create({ ...READY, kind: 'research', responsibleAgentKey: 'rnd' }), ['PROPOSED', 'EVALUATING']);
    const refused = await move(second.id, { to: 'AUTHORIZED', expectedVersion: second.version });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'INITIATIVE_RESEARCH_CAP_REACHED', counts: { cap: 1, used: 1 } });
    const unchanged = await api<InitiativeDetailResponse>(`/initiatives/${second.id}`);
    expect(unchanged.body).toMatchObject({ status: 'EVALUATING', version: second.version });
    expect(unchanged.body.caps).toMatchObject({ concurrentResearchCap: 1, researchIsProposed: false, researchActive: 1 });
    await advance(await create(READY), ['PROPOSED', 'EVALUATING', 'AUTHORIZED']);
    // chiusa la prima, la seconda passa
    await move(first.id, { to: 'CANCELLED', expectedVersion: first.version, reason: 'Fermata' });
    const now = await move(second.id, { to: 'AUTHORIZED', expectedVersion: second.version });
    expect(now.status, JSON.stringify(now.body)).toBe(200);
  });

  it('due autorizzazioni in corsa con un solo posto: una passa, l’altra è rifiutata', async () => {
    const session = h.sessionB;
    const ready = { ...READY, kind: 'research', responsibleAgentKey: 'rnd' };
    await advance(await create(ready, session), ['PROPOSED', 'EVALUATING', 'AUTHORIZED'], session);
    const a = await advance(await create(ready, session), ['PROPOSED', 'EVALUATING'], session);
    const b = await advance(await create(ready, session), ['PROPOSED', 'EVALUATING'], session);
    const replies = await Promise.all([
      move(a.id, { to: 'AUTHORIZED', expectedVersion: a.version }, session),
      move(b.id, { to: 'AUTHORIZED', expectedVersion: b.version }, session),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
    expect(replies.find((reply) => reply.status === 409)?.body).toMatchObject({
      code: 'INITIATIVE_RESEARCH_CAP_REACHED',
      counts: { cap: 2, used: 2 },
    });
    const caps = (await api<InitiativeListResponse>('/initiatives', { session })).body.caps;
    expect(caps).toMatchObject({ researchActive: 2, concurrentResearchCap: 2, researchIsProposed: true });
  });
});
