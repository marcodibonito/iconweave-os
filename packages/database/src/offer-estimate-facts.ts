import {
  effectiveProposalItemKind,
  LEAD_QUALIFICATION_TASK,
  leadQualificationOutputSchema,
  modelItemKind,
  OFFER_DRAFT_ITEMS_PLACEHOLDER,
  OFFER_ESTIMATE_INPUT_LIMITS,
  type OfferEstimateFacts,
  offerEstimateFactsSchema,
  parseLeadQualificationChecks,
} from '@iconweave/contracts';
import { redactForModel, romeDate, truncateText } from '@iconweave/core';
import { and, asc, count, desc, eq, isNotNull } from 'drizzle-orm';
import { agentReports, opportunities, proposalItems, proposals, serviceCatalogItems } from './generated/schema.js';
import type { Database } from './index.js';

// Dati in ingresso della stima del CTO (`cto.offer_estimate`, dati riservati): i dati MINIMI di una trattativa aperta,
// SENZA prezzi (la stima non si ancora al prezzo) e senza dati di contatto. Della trattativa titolo, stadio e data di
// chiusura prevista (mai il valore stimato); dall'ultima qualificazione COMPLETATA del lead con i controlli superati solo
// bisogno, contesto e informazioni mancanti; dell'ultima versione dell'offerta numero, stato, voci (codice, descrizione,
// quantità, unità e tipo: quello della riga, altrimenti quello attuale della voce del listino, altrimenti `unknown`;
// mai importi) e oggetto e testo troncati, senza il segnaposto `{{voci}}` e con indirizzi, telefoni e
// importi tolti (`redactForModel`). Mai il cliente, email, telefoni, partite IVA, importi, totale.
//
// Una transazione `repeatable read, read only`; la forma chiusa `offerEstimateFactsSchema` (`.strict()`) ricontrolla
// tutto prima di uscire. Trattativa sparita o chiusa: errori propri, nessun dato esce.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface OfferEstimateFactsInput {
  organizationId: string;
  opportunityId: string;
  /** Istante di riferimento (orologio iniettabile). */
  now: Date;
}

export const OFFER_ESTIMATE_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** La trattativa non è (più) leggibile nell'azienda indicata. */
export class OfferEstimateSubjectMissing extends Error {
  constructor() {
    super('Trattativa non trovata in questa azienda');
    this.name = 'OfferEstimateSubjectMissing';
  }
}

/** La trattativa è chiusa (vinta o persa): niente stima. */
export class OfferEstimateSubjectClosed extends Error {
  constructor() {
    super('Trattativa chiusa');
    this.name = 'OfferEstimateSubjectClosed';
  }
}

/** Legge i dati della trattativa in una transazione di sola lettura. */
export async function readOfferEstimateFacts(db: Database, input: OfferEstimateFactsInput): Promise<OfferEstimateFacts> {
  return db.transaction((tx) => readOfferEstimateFactsIn(tx, input), OFFER_ESTIMATE_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();
const OPEN_STAGES = new Set(['open', 'proposal']);

/** Testo ripulito (segnaposto tolto, contatti e importi omessi) e troncato; vuoto ⇒ null. */
function cleanText(value: string | null | undefined, max: number): { text: string | null; truncated: boolean; redacted: boolean } {
  if (typeof value !== 'string') return { text: null, truncated: false, redacted: false };
  const withoutPlaceholder = value.split(OFFER_DRAFT_ITEMS_PLACEHOLDER).join('');
  const { text: safe, redacted } = redactForModel(withoutPlaceholder);
  const trimmed = safe.replace(/\n{3,}/g, '\n\n').trim();
  if (trimmed === '') return { text: null, truncated: false, redacted };
  const { text, truncated } = truncateText(trimmed, max);
  return { text, truncated, redacted };
}

export async function readOfferEstimateFactsIn(tx: Transaction, input: OfferEstimateFactsInput): Promise<OfferEstimateFacts> {
  const { organizationId, opportunityId, now } = input;
  const [opportunity] = await tx
    .select({
      id: opportunities.id,
      title: opportunities.title,
      stage: opportunities.stage,
      expectedCloseDate: opportunities.expectedCloseDate,
      leadId: opportunities.leadId,
    })
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) throw new OfferEstimateSubjectMissing();
  if (!OPEN_STAGES.has(opportunity.stage)) throw new OfferEstimateSubjectClosed();

  // --- qualificazione del lead: l'ultima completata con i controlli superati, solo bisogno, contesto e lacune ---
  let qualification: OfferEstimateFacts['qualification'] = null;
  if (opportunity.leadId !== null) {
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
    for (const row of completed) {
      const output = leadQualificationOutputSchema.safeParse(row.output);
      const checks = parseLeadQualificationChecks(row.outputChecks);
      if (!output.success || !checks?.passed || row.finishedAt === null) continue;
      qualification = {
        need: output.data.need,
        context: output.data.context,
        missingInfo: [...output.data.missingInfo],
        completedAt: iso(row.finishedAt),
      };
      break;
    }
  }

  // --- ultima versione dell'offerta: voci senza importi, oggetto e testo ripuliti ---
  const [versionsCount] = await tx
    .select({ n: count() })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, opportunity.id)));
  const [latest] = await tx
    .select({ id: proposals.id, version: proposals.version, status: proposals.status, subject: proposals.subject, body: proposals.body })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, opportunity.id)))
    .orderBy(desc(proposals.version))
    .limit(1);
  let offer: OfferEstimateFacts['offer'] = null;
  if (latest) {
    const items = await tx
      .select({
        code: proposalItems.code,
        description: proposalItems.description,
        quantity: proposalItems.quantity,
        unit: proposalItems.unit,
        kind: proposalItems.kind,
        catalogKind: serviceCatalogItems.kind,
      })
      .from(proposalItems)
      .leftJoin(
        serviceCatalogItems,
        and(eq(serviceCatalogItems.organizationId, proposalItems.organizationId), eq(serviceCatalogItems.id, proposalItems.catalogItemId)),
      )
      .where(and(eq(proposalItems.organizationId, organizationId), eq(proposalItems.proposalId, latest.id)))
      .orderBy(asc(proposalItems.position))
      .limit(OFFER_ESTIMATE_INPUT_LIMITS.items);
    const subject = cleanText(latest.subject, OFFER_ESTIMATE_INPUT_LIMITS.subject);
    const body = cleanText(latest.body, OFFER_ESTIMATE_INPUT_LIMITS.body);
    offer = {
      version: latest.version,
      status: latest.status as NonNullable<OfferEstimateFacts['offer']>['status'],
      subject: subject.text === null ? null : subject.text.replace(/[\r\n]+/g, ' '),
      body: body.text,
      bodyTruncated: body.truncated,
      redacted: subject.redacted || body.redacted,
      items: items.map((item) => {
        const description = redactForModel(item.description).text.trim();
        return {
          code: item.code,
          description: truncateText(description === '' ? '-' : description, OFFER_ESTIMATE_INPUT_LIMITS.itemDescription).text,
          quantity: item.quantity,
          unit: item.unit as NonNullable<OfferEstimateFacts['offer']>['items'][number]['unit'],
          kind: modelItemKind(effectiveProposalItemKind(item.kind, item.catalogKind).kind),
        };
      }),
    };
  }

  const facts: OfferEstimateFacts = {
    schemaVersion: 2,
    generatedAt: now.toISOString(),
    today: romeDate(now),
    opportunity: {
      // Titolo scritto dal proprietario: indirizzi, telefoni e importi tolti come per oggetto e testo (puntata 81).
      title: truncateText(redactedTitle(opportunity.title), OFFER_ESTIMATE_INPUT_LIMITS.title).text,
      stage: opportunity.stage as OfferEstimateFacts['opportunity']['stage'],
      expectedCloseDate: opportunity.expectedCloseDate,
    },
    qualification,
    offer,
    versionsTotal: versionsCount?.n ?? 0,
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return offerEstimateFactsSchema.parse(facts);
}

/** Titolo della trattativa ripulito da `redactForModel`; vuoto ⇒ «-». */
function redactedTitle(title: string): string {
  const safe = redactForModel(title).text.trim();
  return safe === '' ? '-' : safe;
}
