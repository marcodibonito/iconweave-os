import {
  LEAD_QUALIFICATION_TASK,
  leadQualificationOutputSchema,
  modelItemKind,
  OFFER_DRAFT_INPUT_LIMITS,
  type OfferDraftFacts,
  offerDraftFactsSchema,
  parseLeadQualificationChecks,
} from '@iconweave/contracts';
import { redactForModel, romeDate, truncateText } from '@iconweave/core';
import { and, asc, count, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { agentReports, clients, leads, opportunities, proposalItems, proposals, serviceCatalogItems } from './generated/schema.js';
import type { Database } from './index.js';

// Dati in ingresso della bozza d'offerta del CMO (`cmo.offer_draft`, dati riservati): i dati MINIMI di una trattativa
// aperta e il listino attivo nella sua valuta, mai di più. Della trattativa titolo, stadio, valore stimato, valuta e data
// di chiusura prevista; del cliente la ragione sociale solo se è un'azienda (di una persona fisica il nome non esce: si
// usa l'azienda scritta nel lead, se c'è); mai email, telefono, PEC, partita IVA, codice fiscale o indirizzo. Del lead la
// fonte e l'ultima qualificazione COMPLETATA con i controlli superati, solo nei campi strutturati (adeguatezza, bisogno,
// contesto, informazioni mancanti; mai la bozza di email né i rischi). Delle versioni precedenti numero, stato, importo
// e codici delle righe. Del listino codice, descrizione, unità e importo delle voci attive nella valuta della trattativa.
//
// Una transazione `repeatable read, read only`; la forma chiusa `offerDraftFactsSchema` (`.strict()`) ricontrolla tutto
// prima di uscire. Trattativa chiusa, listino vuoto o troppo lungo: errori propri, nessun dato esce.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface OfferDraftFactsInput {
  organizationId: string;
  opportunityId: string;
  /** Istante di riferimento (orologio iniettabile). */
  now: Date;
}

export const OFFER_DRAFT_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** La trattativa non è (più) leggibile nell'azienda indicata. */
export class OfferDraftSubjectMissing extends Error {
  constructor() {
    super('Trattativa non trovata in questa azienda');
    this.name = 'OfferDraftSubjectMissing';
  }
}

/** La trattativa è chiusa (vinta o persa): niente bozza. */
export class OfferDraftSubjectClosed extends Error {
  constructor() {
    super('Trattativa chiusa');
    this.name = 'OfferDraftSubjectClosed';
  }
}

/** Nessuna voce attiva del listino nella valuta della trattativa. */
export class OfferDraftCatalogEmpty extends Error {
  constructor() {
    super('Listino senza voci attive nella valuta della trattativa');
    this.name = 'OfferDraftCatalogEmpty';
  }
}

/** Più voci attive di quante se ne mandano (`OFFER_DRAFT_INPUT_LIMITS.catalogItems`). */
export class OfferDraftCatalogTooLarge extends Error {
  constructor(readonly activeItems: number) {
    super('Listino troppo lungo per la bozza');
    this.name = 'OfferDraftCatalogTooLarge';
  }
}

/** Legge i dati della trattativa in una transazione di sola lettura. */
export async function readOfferDraftFacts(db: Database, input: OfferDraftFactsInput): Promise<OfferDraftFacts> {
  return db.transaction((tx) => readOfferDraftFactsIn(tx, input), OFFER_DRAFT_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();

/** Testo non vuoto troncato al tetto; vuoto o assente ⇒ null. */
function limited(value: string | null | undefined, max: number): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  return truncateText(value.trim(), max).text;
}

/** Stadi aperti di una trattativa. */
const OPEN_STAGES = new Set(['open', 'proposal']);

export async function readOfferDraftFactsIn(tx: Transaction, input: OfferDraftFactsInput): Promise<OfferDraftFacts> {
  const { organizationId, opportunityId, now } = input;
  const [opportunity] = await tx
    .select()
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) throw new OfferDraftSubjectMissing();
  if (!OPEN_STAGES.has(opportunity.stage)) throw new OfferDraftSubjectClosed();

  // --- listino attivo nella valuta della trattativa: prima il conteggio (oltre il tetto nessuna voce esce) ---
  const catalogWhere = and(
    eq(serviceCatalogItems.organizationId, organizationId),
    eq(serviceCatalogItems.active, true),
    eq(serviceCatalogItems.currency, opportunity.currency),
  );
  const [catalogCount] = await tx.select({ n: count() }).from(serviceCatalogItems).where(catalogWhere);
  const activeItems = catalogCount?.n ?? 0;
  if (activeItems === 0) throw new OfferDraftCatalogEmpty();
  if (activeItems > OFFER_DRAFT_INPUT_LIMITS.catalogItems) throw new OfferDraftCatalogTooLarge(activeItems);
  const catalog = await tx
    .select({
      code: serviceCatalogItems.code,
      description: serviceCatalogItems.description,
      unit: serviceCatalogItems.unit,
      unitAmount: serviceCatalogItems.unitAmount,
      kind: serviceCatalogItems.kind,
    })
    .from(serviceCatalogItems)
    .where(catalogWhere)
    .orderBy(asc(serviceCatalogItems.code));

  // --- cliente: la ragione sociale solo se è un'azienda ---
  const [client] = await tx
    .select({ kind: clients.kind, name: clients.name })
    .from(clients)
    .where(and(eq(clients.organizationId, organizationId), eq(clients.id, opportunity.clientId)))
    .limit(1);

  // --- lead: fonte, azienda (solo per una persona fisica) e ultima qualificazione completata con i controlli superati ---
  let lead: OfferDraftFacts['lead'] = null;
  let leadCompany: string | null = null;
  if (opportunity.leadId !== null) {
    const [leadRow] = await tx
      .select({ source: leads.source, companyName: leads.companyName })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, opportunity.leadId)))
      .limit(1);
    if (leadRow) {
      leadCompany = limited(leadRow.companyName, OFFER_DRAFT_INPUT_LIMITS.companyName);
      const completed = await tx
        .select({ output: agentReports.output, outputChecks: agentReports.outputChecks, finishedAt: agentReports.finishedAt })
        .from(agentReports)
        .where(
          and(
            eq(agentReports.organizationId, organizationId),
            eq(agentReports.taskKey, LEAD_QUALIFICATION_TASK),
            eq(agentReports.leadId, opportunity.leadId),
            eq(agentReports.status, 'completed'),
            isNotNull(agentReports.finishedAt),
          ),
        )
        .orderBy(desc(agentReports.finishedAt), desc(agentReports.id))
        .limit(20);
      let qualification: NonNullable<OfferDraftFacts['lead']>['qualification'] = null;
      for (const row of completed) {
        const output = leadQualificationOutputSchema.safeParse(row.output);
        const checks = parseLeadQualificationChecks(row.outputChecks);
        if (!output.success || !checks?.passed || row.finishedAt === null) continue;
        qualification = {
          fit: output.data.fit,
          need: output.data.need,
          context: output.data.context,
          missingInfo: [...output.data.missingInfo],
          completedAt: iso(row.finishedAt),
        };
        break;
      }
      lead = { source: leadRow.source as NonNullable<OfferDraftFacts['lead']>['source'], qualification };
    }
  }

  // --- versioni precedenti: le più recenti, con i codici delle righe ---
  const [versionsCount] = await tx
    .select({ n: count() })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, opportunity.id)));
  const versions = await tx
    .select({ id: proposals.id, version: proposals.version, status: proposals.status, amount: proposals.amount, currency: proposals.currency })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, opportunity.id)))
    .orderBy(desc(proposals.version))
    .limit(OFFER_DRAFT_INPUT_LIMITS.previousVersions);
  const itemRows =
    versions.length === 0
      ? []
      : await tx
          .select({ proposalId: proposalItems.proposalId, code: proposalItems.code })
          .from(proposalItems)
          .where(
            and(
              eq(proposalItems.organizationId, organizationId),
              inArray(
                proposalItems.proposalId,
                versions.map((version) => version.id),
              ),
              isNotNull(proposalItems.code),
            ),
          )
          .orderBy(asc(proposalItems.proposalId), asc(proposalItems.position));
  const codesOf = (proposalId: string): string[] =>
    itemRows
      .filter((row) => row.proposalId === proposalId && row.code !== null)
      .map((row) => row.code as string)
      .slice(0, OFFER_DRAFT_INPUT_LIMITS.itemCodesPerVersion);

  const isCompany = client?.kind !== 'person';
  const facts: OfferDraftFacts = {
    schemaVersion: 2,
    generatedAt: now.toISOString(),
    today: romeDate(now),
    opportunity: {
      // Titolo scritto dal proprietario: indirizzi, telefoni e importi tolti come negli altri dati della trattativa (puntata 81).
      title: limited(redactForModel(opportunity.title).text, OFFER_DRAFT_INPUT_LIMITS.title) ?? '-',
      stage: opportunity.stage as OfferDraftFacts['opportunity']['stage'],
      estimatedValue: opportunity.estimatedValue,
      currency: opportunity.currency,
      expectedCloseDate: opportunity.expectedCloseDate,
    },
    counterparty: {
      clientKind: isCompany ? 'company' : 'person',
      companyName: isCompany ? limited(client?.name, OFFER_DRAFT_INPUT_LIMITS.companyName) : leadCompany,
      personNameWithheld: !isCompany,
    },
    lead,
    previousVersions: versions.map((version) => ({
      version: version.version,
      status: version.status as OfferDraftFacts['previousVersions'][number]['status'],
      amount: version.amount,
      currency: version.currency,
      itemCodes: codesOf(version.id),
    })),
    previousVersionsTotal: versionsCount?.n ?? 0,
    catalog: {
      currency: opportunity.currency,
      items: catalog.map((item) => ({
        code: item.code,
        description: item.description,
        unit: item.unit as OfferDraftFacts['catalog']['items'][number]['unit'],
        unitAmount: item.unitAmount,
        kind: modelItemKind(item.kind),
      })),
    },
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return offerDraftFactsSchema.parse(facts);
}
