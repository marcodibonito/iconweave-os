import { LEAD_QUALIFICATION_INPUT_LIMITS, type LeadQualificationFacts, leadQualificationFactsSchema } from '@iconweave/contracts';
import {
  emailDomain,
  isGenericMailDomain,
  normalizeAddress,
  normalizeCompanyName,
  romeDate,
  sourceRefIsAddress,
  truncateText,
} from '@iconweave/core';
import { and, count, eq, inArray, isNotNull, ne, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { clientContacts, clients, leads, mailLeadCandidates, opportunities } from './generated/schema.js';
import type { Database } from './index.js';

// Dati in ingresso della qualificazione di un lead del CMO (`cmo.lead_qualification`, dati personali): i dati MINIMI del
// lead e i controlli fatti dal codice, mai di più. Del lead escono nome, azienda, fonte, riferimento della fonte (se
// non contiene un indirizzo o un telefono), stato, data di arrivo e note (troncate); dell'indirizzo email SOLO il dominio
// con l'indicazione se è una casella generica; del telefono solo se c'è. Mai l'indirizzo intero, il numero di telefono,
// la base giuridica, il motivo di scarto o i dati del cliente collegato. Se il lead viene dalla posta: oggetto ed
// estratto già salvati (con i loro tetti). I doppioni si CONTANO per tipo di record: i nomi degli altri record si
// leggono qui per il confronto della ragione sociale normalizzata e non escono da questo modulo.
//
// Una transazione `repeatable read, read only`; la forma chiusa `leadQualificationFactsSchema` (`.strict()`) ricontrolla
// tutto prima di uscire.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface LeadQualificationFactsInput {
  organizationId: string;
  leadId: string;
  /** Istante di riferimento (orologio iniettabile). */
  now: Date;
}

export const LEAD_QUALIFICATION_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Stadi di una trattativa ancora aperta. */
export const OPEN_OPPORTUNITY_STAGES = ['open', 'proposal'] as const;

/** Il lead non è (più) leggibile nell'azienda indicata. */
export class LeadQualificationSubjectMissing extends Error {
  constructor() {
    super('Lead non trovato in questa azienda');
    this.name = 'LeadQualificationSubjectMissing';
  }
}

/** Legge i dati del lead in una transazione di sola lettura. Lead assente ⇒ `LeadQualificationSubjectMissing`. */
export async function readLeadQualificationFacts(db: Database, input: LeadQualificationFactsInput): Promise<LeadQualificationFacts> {
  return db.transaction((tx) => readLeadQualificationFactsIn(tx, input), LEAD_QUALIFICATION_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();

/** Testo non vuoto troncato al tetto; vuoto o assente ⇒ null. */
function limited(value: string | null | undefined, max: number): { text: string | null; truncated: boolean } {
  if (typeof value !== 'string' || value.trim() === '') return { text: null, truncated: false };
  return truncateText(value, max);
}

/** Indirizzo e dominio in forma di confronto, calcolati nel database come in `normalizeAddress` (minuscolo, senza spazi). */
const addressOf = (column: AnyPgColumn) => sql<string>`lower(btrim(${column}))`;
const domainOf = (column: AnyPgColumn) => sql<string>`split_part(lower(btrim(${column})), '@', 2)`;

export async function readLeadQualificationFactsIn(tx: Transaction, input: LeadQualificationFactsInput): Promise<LeadQualificationFacts> {
  const { organizationId, leadId, now } = input;
  const [lead] = await tx
    .select()
    .from(leads)
    .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)))
    .limit(1);
  if (!lead) throw new LeadQualificationSubjectMissing();

  const [mail] = await tx
    .select({ subject: mailLeadCandidates.subject, excerpt: mailLeadCandidates.excerpt, receivedAt: mailLeadCandidates.receivedAt })
    .from(mailLeadCandidates)
    .where(
      and(eq(mailLeadCandidates.organizationId, organizationId), eq(mailLeadCandidates.leadId, leadId), eq(mailLeadCandidates.status, 'accepted')),
    )
    .limit(1);

  const address = normalizeAddress(lead.email);
  const domain = emailDomain(lead.email);
  const generic = domain !== null && isGenericMailDomain(domain);

  // --- doppioni per indirizzo e per dominio: conteggi per tipo di record ---
  const contactCounts = async (match: (column: AnyPgColumn) => SQL) => {
    const [[c], [cc], [l]] = await Promise.all([
      tx.select({ n: count() }).from(clients).where(and(eq(clients.organizationId, organizationId), isNotNull(clients.email), match(clients.email))),
      tx
        .select({ n: count() })
        .from(clientContacts)
        .where(and(eq(clientContacts.organizationId, organizationId), isNotNull(clientContacts.email), match(clientContacts.email))),
      tx
        .select({ n: count() })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), ne(leads.id, leadId), isNotNull(leads.email), match(leads.email))),
    ]);
    return { clients: c?.n ?? 0, clientContacts: cc?.n ?? 0, leads: l?.n ?? 0 };
  };
  const sameAddress = address === null ? null : await contactCounts((column) => sql`${addressOf(column)} = ${address}`);
  const sameDomain = domain === null || generic ? null : await contactCounts((column) => sql`${domainOf(column)} = ${domain}`);

  // --- stessa ragione sociale normalizzata: i nomi si confrontano qui e non escono ---
  const company = normalizeCompanyName(lead.companyName);
  let sameCompanyName: { clients: number; leads: number } | null = null;
  if (company !== null) {
    const [clientNames, leadNames] = await Promise.all([
      tx.select({ name: clients.name }).from(clients).where(eq(clients.organizationId, organizationId)),
      tx
        .select({ name: leads.companyName })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), ne(leads.id, leadId), isNotNull(leads.companyName))),
    ]);
    sameCompanyName = {
      clients: clientNames.filter((row) => normalizeCompanyName(row.name) === company).length,
      leads: leadNames.filter((row) => normalizeCompanyName(row.name) === company).length,
    };
  }

  // --- trattative aperte: nate dal lead, e del cliente collegato ---
  const [[fromLead], linked] = await Promise.all([
    tx
      .select({ n: count() })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.organizationId, organizationId),
          eq(opportunities.leadId, leadId),
          inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]),
        ),
      ),
    lead.clientId === null
      ? Promise.resolve(null)
      : tx
          .select({ n: count() })
          .from(opportunities)
          .where(
            and(
              eq(opportunities.organizationId, organizationId),
              eq(opportunities.clientId, lead.clientId),
              inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]),
            ),
          ),
  ]);

  const contactName = limited(lead.contactName, LEAD_QUALIFICATION_INPUT_LIMITS.contactName);
  const companyName = limited(lead.companyName, LEAD_QUALIFICATION_INPUT_LIMITS.companyName);
  const rawRef = lead.sourceRef !== null && lead.sourceRef.trim() !== '' ? lead.sourceRef : null;
  const refWithheld = rawRef !== null && sourceRefIsAddress(rawRef);
  const sourceRef = refWithheld ? { text: null } : limited(rawRef, LEAD_QUALIFICATION_INPUT_LIMITS.sourceRef);
  const notes = limited(lead.message, LEAD_QUALIFICATION_INPUT_LIMITS.notes);

  const facts: LeadQualificationFacts = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    today: romeDate(now),
    lead: {
      contactName: contactName.text,
      companyName: companyName.text,
      source: lead.source as LeadQualificationFacts['lead']['source'],
      sourceRef: sourceRef.text,
      sourceRefWithheld: refWithheld,
      status: lead.status as LeadQualificationFacts['lead']['status'],
      receivedAt: iso(lead.receivedAt),
      notes: notes.text,
      notesTruncated: notes.truncated,
      email: domain === null ? null : { domain, generic },
      hasPhone: lead.phone !== null && lead.phone.trim() !== '',
      linkedToClient: lead.clientId !== null,
    },
    mail: mail
      ? {
          subject: limited(mail.subject, LEAD_QUALIFICATION_INPUT_LIMITS.mailSubject).text,
          excerpt: limited(mail.excerpt, LEAD_QUALIFICATION_INPUT_LIMITS.mailExcerpt).text,
          receivedAt: iso(mail.receivedAt),
        }
      : null,
    checks: {
      duplicates: { sameAddress, sameDomain, sameCompanyName },
      opportunities: { openFromLead: fromLead?.n ?? 0, openOfLinkedClient: linked === null ? null : (linked[0]?.n ?? 0) },
    },
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return leadQualificationFactsSchema.parse(facts);
}
