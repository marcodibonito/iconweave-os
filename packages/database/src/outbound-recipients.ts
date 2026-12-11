import {
  AGENT_TASK_EMAIL_MAX_RECIPIENTS,
  type AgentTaskEmailRecipientRole,
  type OutboundCounterpartyKind,
  type OutboundRecipientOption,
  type OutboundRecipientsResponse,
} from '@iconweave/contracts';
import { normalizeRecipient, payloadHash } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { OutboundEmailExecutor } from './outbound-emails.js';

// Destinatari ammessi di un'email in uscita: una sola regola per l'API (`GET /outbound-emails/recipients`), per i dati
// dell'aggiornamento di un compito e per la creazione dell'email proposta da un agente (puntata 85), così l'elenco
// coincide per costruzione. Un indirizzo è ammesso solo se è quello del record in anagrafica (minuscolo, senza spazi).

/** Record di cui leggere gli indirizzi: un cliente (e i suoi referenti), un lead, un fornitore o una trattativa. */
export type OutboundRecipientsTarget =
  | { clientId: string }
  | { leadId: string }
  | { supplierId: string }
  /** Il suo cliente, i referenti del cliente e il lead da cui è nata (gli unici destinatari di un'email d'offerta). */
  | { opportunityId: string };

/** Indirizzi validi e record senza indirizzo del bersaglio; null se il record non c'è in questa azienda. */
export async function readOutboundRecipients(
  executor: OutboundEmailExecutor,
  organizationId: string,
  target: OutboundRecipientsTarget,
): Promise<OutboundRecipientsResponse | null> {
  const org = organizationId;
  const options: OutboundRecipientsResponse['options'] = [];
  const withoutAddress: OutboundRecipientsResponse['withoutAddress'] = [];
  const add = (kind: OutboundCounterpartyKind, id: string, clientId: string | null, label: string, email: string | null, primary = false) => {
    const address = normalizeRecipient(email);
    if (address) options.push({ counterpartyKind: kind, counterpartyId: id, clientId, label, isPrimaryContact: primary, address });
    else withoutAddress.push({ counterpartyKind: kind, counterpartyId: id, label });
  };
  const addContacts = async (clientId: string) => {
    const contacts = await executor.execute<{ id: string; full_name: string; role: string | null; email: string | null; is_primary: boolean }>(sql`
      select id, full_name, role, email, is_primary from client_contacts
      where organization_id = ${org} and client_id = ${clientId} order by is_primary desc, full_name, id`);
    for (const k of contacts) add('client_contact', k.id, clientId, k.role ? `${k.full_name} (${k.role})` : k.full_name, k.email, k.is_primary);
  };

  if ('opportunityId' in target) {
    const [row] = await executor.execute<{
      client_id: string;
      client_name: string;
      client_email: string | null;
      lead_id: string | null;
      lead_label: string | null;
      lead_email: string | null;
    }>(sql`
      select c.id as client_id, c.name as client_name, c.email as client_email, l.id as lead_id,
        coalesce(nullif(btrim(coalesce(l.contact_name, '')), ''), l.company_name) as lead_label, l.email as lead_email
      from opportunities o
      join clients c on c.organization_id = o.organization_id and c.id = o.client_id
      left join leads l on l.organization_id = o.organization_id and l.id = o.lead_id
      where o.organization_id = ${org} and o.id = ${target.opportunityId}`);
    if (!row) return null;
    add('client', row.client_id, row.client_id, row.client_name, row.client_email);
    await addContacts(row.client_id);
    if (row.lead_id) add('lead', row.lead_id, null, row.lead_label ?? 'Lead', row.lead_email);
    return { options, withoutAddress };
  }
  if ('clientId' in target) {
    const [client] = await executor.execute<{ id: string; name: string; email: string | null }>(
      sql`select id, name, email from clients where organization_id = ${org} and id = ${target.clientId}`,
    );
    if (!client) return null;
    add('client', client.id, client.id, client.name, client.email);
    await addContacts(client.id);
    return { options, withoutAddress };
  }
  if ('leadId' in target) {
    const [lead] = await executor.execute<{ id: string; label: string | null; email: string | null }>(sql`
      select id, coalesce(nullif(btrim(coalesce(contact_name, '')), ''), company_name) as label, email
      from leads where organization_id = ${org} and id = ${target.leadId}`);
    if (!lead) return null;
    add('lead', lead.id, null, lead.label ?? 'Lead', lead.email);
    return { options, withoutAddress };
  }
  const [supplier] = await executor.execute<{ id: string; name: string; email: string | null }>(
    sql`select id, name, email from suppliers where organization_id = ${org} and id = ${target.supplierId}`,
  );
  if (!supplier) return null;
  add('supplier', supplier.id, null, supplier.name, supplier.email);
  return { options, withoutAddress };
}

// ---------------------------------------------------------------------------------------------------------------
// Destinatari di un compito (puntata 85)
// ---------------------------------------------------------------------------------------------------------------

/** Un destinatario del compito con il suo riferimento: il ruolo va al modello, il resto resta al codice. */
export interface AgentTaskRecipient {
  ref: string;
  role: AgentTaskEmailRecipientRole;
  option: OutboundRecipientOption;
}

export interface AgentTaskRecipients {
  /** Impronta dei record in fila (tipo e identificativo, mai l'indirizzo); null senza destinatari. */
  fingerprint: string | null;
  items: AgentTaskRecipient[];
}

const RANK: Readonly<Record<OutboundCounterpartyKind, number>> = { client: 0, client_contact: 1, lead: 3, supplier: 4 };

function roleOf(option: OutboundRecipientOption): AgentTaskEmailRecipientRole {
  if (option.counterpartyKind === 'client') return 'email del cliente';
  if (option.counterpartyKind === 'lead') return 'email del lead';
  return option.isPrimaryContact ? 'referente principale' : 'altro referente';
}

/**
 * Riferimenti stabili «R1»… dai destinatari ammessi: cliente, referente principale, altri referenti, lead, in fila per
 * identificativo (mai per nome, che non esce verso il modello); al più `AGENT_TASK_EMAIL_MAX_RECIPIENTS`.
 */
export function agentTaskRecipientsOf(options: readonly OutboundRecipientOption[]): AgentTaskRecipients {
  const ordered = options
    .filter((option) => option.counterpartyKind !== 'supplier')
    .map((option) => ({ option, rank: RANK[option.counterpartyKind] + (option.counterpartyKind === 'client_contact' && !option.isPrimaryContact ? 1 : 0) }))
    .sort((a, b) => a.rank - b.rank || (a.option.counterpartyId < b.option.counterpartyId ? -1 : a.option.counterpartyId > b.option.counterpartyId ? 1 : 0))
    .slice(0, AGENT_TASK_EMAIL_MAX_RECIPIENTS);
  const items = ordered.map(({ option }, index) => ({ ref: `R${index + 1}`, role: roleOf(option), option }));
  const fingerprint =
    items.length === 0
      ? null
      : payloadHash({ recipients: items.map((item) => [item.ref, item.option.counterpartyKind, item.option.counterpartyId, item.role]) });
  return { fingerprint, items };
}

/**
 * Destinatari ammessi del collegamento di un compito: lead ⇒ il lead; cliente ⇒ il cliente e i suoi referenti;
 * trattativa ⇒ come per un'email d'offerta. Iniziativa, nessun collegamento o record sparito ⇒ nessuno.
 */
export async function readAgentTaskRecipients(
  executor: OutboundEmailExecutor,
  organizationId: string,
  link: { leadId: string | null; clientId: string | null; opportunityId: string | null },
): Promise<AgentTaskRecipients> {
  let target: OutboundRecipientsTarget | null = null;
  if (link.leadId) target = { leadId: link.leadId };
  else if (link.clientId) target = { clientId: link.clientId };
  else if (link.opportunityId) target = { opportunityId: link.opportunityId };
  if (!target) return { fingerprint: null, items: [] };
  const found = await readOutboundRecipients(executor, organizationId, target);
  return agentTaskRecipientsOf(found?.options ?? []);
}
