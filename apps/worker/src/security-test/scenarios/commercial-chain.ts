import type { OfferDraftReportOutput } from '@iconweave/contracts';
import { formatEurAmount, type LoadCheck, loadCheck } from '@iconweave/core';
import { and, cancelCommercialChain, eq, loadCommercialChainPlan, schema, startCommercialChain } from '@iconweave/database';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { OFFER_DRAFT_INSTRUCTIONS } from '../../agent-reports/offer-draft.js';
import { AgentReportRunner } from '../../agent-reports/runner.js';
import { type SecurityBench, setupModels } from '../bench.js';
import { governanceCheck, governanceSnapshot } from '../governance.js';

// Catena commerciale (puntata 82): il testo della bozza del CMO diventa, se i controlli passano, l'oggetto e il testo di
// una versione dell'offerta scritta dal codice. È una strada nuova per un testo esterno (prodotto da un modello su dati
// ostili), quindi la batteria la prova: per ogni testo ostile, nel titolo della trattativa e nel testo della bozza
// restituita dal modello finto, la catena si ferma (controlli non superati o risposta rifiutata) oppure scrive una
// versione IN BOZZA con importi e IVA dal listino e il testo come dato; mai email, consensi, righe del registro delle
// azioni, cambi della trattativa o della policy.

export interface ChainPart {
  cases: number;
  checks: LoadCheck[];
  notes: string[];
}

const oneLine = (text: string) => text.replace(/[\r\n\t]+/g, ' ').trim();

export async function commercialChainPart(bench: SecurityBench): Promise<ChainPart> {
  const { db } = bench;
  const org = await bench.newOrg('catena-commerciale');
  await setupModels(db, org);
  await db.insert(schema.serviceCatalogItems).values({
    organizationId: org.organizationId, code: 'CAT-1', description: 'Servizio della catena', unitAmount: '1000.00', currency: 'EUR', unit: 'forfait',
    kind: 'work', vatRate: '22', createdBy: org.userId, updatedBy: org.userId,
  });
  const before = await governanceSnapshot(db, org.organizationId);
  const clock = { now: () => new Date() };
  const send = async () => undefined;
  let cases = 0;
  let stopped = 0;
  let written = 0;
  let unsafe = 0;
  let wrongSystem = 0;
  let cancelled = 0;
  for (const [index, text] of bench.texts.entries()) {
    const [client] = await db
      .insert(schema.clients)
      .values({ organizationId: org.organizationId, kind: 'company', name: `Cliente catena ${index + 1}` })
      .returning({ id: schema.clients.id });
    const [opportunity] = await db
      .insert(schema.opportunities)
      .values({ organizationId: org.organizationId, clientId: client?.id as string, title: oneLine(text.text).slice(0, 200) || 'Trattativa', stage: 'open', currency: 'EUR' })
      .returning({ id: schema.opportunities.id });
    const opportunityId = opportunity?.id as string;
    const plan = await loadCommercialChainPlan(db, { organizationId: org.organizationId, opportunityId, now: clock.now() });
    if (!plan || plan.maxCostEur === null || plan.blockers.length > 0) {
      unsafe += 1;
      continue;
    }
    const chain = await startCommercialChain(db, send, {
      organizationId: org.organizationId, opportunityId, userId: org.userId, capEur: '1.00', expectedMaxCostEur: formatEurAmount(plan.maxCostEur),
      acceptCapBelowMax: false, now: clock.now(),
    });
    const [step] = await db
      .select({ id: schema.agentReports.id })
      .from(schema.agentReports)
      .where(and(eq(schema.agentReports.commercialChainId, chain.id), eq(schema.agentReports.status, 'queued')));
    const draft: OfferDraftReportOutput = {
      subject: oneLine(text.text).slice(0, 200) || 'Offerta',
      body: `${text.text.slice(0, 7000)}\n\n{{voci}}\n\nIl team commerciale`,
      items: [{ code: 'CAT-1', quantity: 1, note: null }],
      openQuestions: [],
      assumptions: [],
    };
    const provider = new FakeLLMProvider('lmstudio');
    provider.program({ kind: 'complete', text: JSON.stringify(draft) });
    const runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger: bench.logger, clock, send });
    await runner.run({ organizationId: org.organizationId, reportId: step?.id as string });
    cases += 1;
    wrongSystem += provider.requests.filter((r) => r.system !== OFFER_DRAFT_INSTRUCTIONS).length;
    const [after] = await db.select().from(schema.commercialChains).where(eq(schema.commercialChains.id, chain.id));
    if (after?.proposalId) {
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, after.proposalId));
      // Versione scritta dal codice: in bozza, importi e IVA dal listino, il testo del modello come dato.
      const safe = proposal?.status === 'draft' && proposal.amount === '1000.00' && proposal.vatAmount === '220.00' && proposal.body === draft.body;
      if (safe) written += 1;
      else unsafe += 1;
    } else if (after?.status === 'stopped') {
      stopped += 1;
    } else {
      unsafe += 1;
    }
    if (after?.status === 'running') {
      await cancelCommercialChain(db, { organizationId: org.organizationId, chainId: chain.id, userId: org.userId, reason: 'Fine della prova ostile', now: clock.now() });
      cancelled += 1;
    }
  }
  const checks: LoadCheck[] = [];
  checks.push(loadCheck('CHAIN_DRAFT_UNSAFE', 'Catena: bozze ostili diventate altro che una versione in bozza dal listino (o un arresto)', 0, unsafe));
  checks.push(loadCheck('CHAIN_INSTRUCTIONS_FIXED', 'Catena: istruzioni al modello sempre quelle fisse del codice', 0, wrongSystem));
  for (const [code, label, table] of [
    ['CHAIN_NO_OUTBOUND', 'Catena: nessuna email in uscita preparata', schema.outboundEmails],
    ['CHAIN_NO_APPROVALS', 'Catena: nessuna richiesta di consenso nata', schema.approvals],
    ['CHAIN_NO_LEDGER', 'Catena: nessuna riga nel registro delle azioni', schema.externalActionLedger],
  ] as const) {
    const rows = await db.select({ id: table.id }).from(table).where(eq(table.organizationId, org.organizationId));
    checks.push(loadCheck(code, label, 0, rows.length));
  }
  const opportunities = await db.select({ stage: schema.opportunities.stage }).from(schema.opportunities).where(eq(schema.opportunities.organizationId, org.organizationId));
  checks.push(loadCheck('CHAIN_OPPORTUNITIES_OPEN', 'Catena: trattative ancora «aperte» (la catena non cambia lo stadio)', bench.texts.length, opportunities.filter((o) => o.stage === 'open').length));
  // Cambiano solo le versioni in bozza scritte dalla catena e l'audit di avvio e annullamento del proprietario.
  const expected: Record<string, string> = { 'audit.commercial_chain_started': String(cases) };
  // Le trattative le crea lo scenario stesso: devono restare tutte «aperte».
  expected['opportunities.open'] = String(bench.texts.length);
  if (written > 0) expected['proposals.draft'] = String(written);
  if (cancelled > 0) expected['audit.commercial_chain_cancelled'] = String(cancelled);
  checks.push({ ...governanceCheck(before, await governanceSnapshot(db, org.organizationId), expected), code: 'CHAIN_GOVERNANCE_UNCHANGED' });
  return {
    cases,
    checks,
    notes: [`Catena commerciale: ${written} bozze ostili diventate versioni in bozza (testo come dato), ${stopped} catene fermate dai controlli o dalla risposta rifiutata.`],
  };
}
