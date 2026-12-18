import { CONNECTION_REFUSED_CODES, type ConnectionKeyValue } from '@iconweave/contracts';
import {
  CONNECTION_KEYS,
  type ConnectionHealth,
  type ConnectionKey,
  type ConnectionNoticeFacts,
  type ConnectionOutcome,
  connectionHealth,
  connectionSeriesSubject,
  notificationKey,
} from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Collegamenti da rinnovare (puntata 97): l'unica lettura da cui partono avvisi, riepilogo, API e pagine. Si guarda solo
// ciò che è già registrato: le esecuzioni di calendario, posta e importazioni, e nel registro delle azioni gli invii di
// email e le scritture su Fatture in Cloud. Quali codici valgono «rifiutato» lo dicono i contratti, la serie la regola pura
// `connectionHealth`. Non si legge mai un messaggio d'errore, un destinatario o un contenuto: solo stato, codice e ora.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

const codesOf = (connection: ConnectionKeyValue): SQL =>
  sql.join(
    CONNECTION_REFUSED_CODES[connection].map((code) => sql`${code}`),
    sql`, `,
  );

/** Operazioni del registro con credenziali proprie. L'indice `external_action_ledger_connection_idx` copre solo queste. */
export const CONNECTION_LEDGER_OPERATIONS = {
  mail_send: ['mail.message.send'],
  fic_write: ['fic.issued_invoice.payment.update', 'fic.received_invoice.payment.update'],
} as const satisfies Partial<Record<ConnectionKey, readonly string[]>>;

/** Azioni concluse dal fornitore. L'ora è quella della presa in carico: una chiusura arrivata dopo non sposta il fatto. */
function ledgerOutcomes(organizationId: string, connection: keyof typeof CONNECTION_LEDGER_OPERATIONS): SQL {
  const operations = sql.join(
    CONNECTION_LEDGER_OPERATIONS[connection].map((operation) => sql`${operation}`),
    sql`, `,
  );
  const code = sql`substring(last_error from '^([A-Z][A-Z0-9_]{0,59}): ')`;
  // Chiusa a mano ⇒ lo ha detto il proprietario, non il servizio: non prova nulla sulle credenziali.
  return sql`
    select ${connection}::text, id, coalesce(claimed_at, created_at), status = 'COMPLETED', case when status = 'FAILED' then ${code} end
    from external_action_ledger
    where organization_id = ${organizationId} and operation_type in (${operations}) and reconciled_by is null
      and (status = 'COMPLETED' or (status = 'FAILED' and ${code} in (${codesOf(connection)})))`;
}

/**
 * Stato di tutti i collegamenti di un'azienda, nell'ordine di `CONNECTION_KEYS`. Una sola istruzione, quindi una sola
 * fotografia: per collegamento escono al più l'ultima serie di rifiuti, l'esito riuscito prima, il primo dopo e l'ultimo.
 */
export async function readConnectionHealth(db: Executor, organizationId: string): Promise<{ connection: ConnectionKey; health: ConnectionHealth }[]> {
  const rows = await db.execute<{ connection: ConnectionKey; id: string; at: string | Date; worked: boolean; code: string | null }>(sql`
    with useful(connection, id, at, worked, code) as (
      -- senza scadenze da guardare la sincronizzazione non chiama Google: riuscita, ma non prova nulla
      select 'calendar'::text, id, finished_at, status = 'completed', outcome_code from calendar_sync_runs
        where organization_id = ${organizationId}
          and ((status = 'completed' and deadlines_examined > 0) or (status = 'failed' and outcome_code in (${codesOf('calendar')})))
      union all
      -- le due letture della posta (lead e F24) usano lo stesso token: una sola serie
      select 'mail', id, finished_at, status = 'completed', outcome_code from mail_runs
        where organization_id = ${organizationId} and (status = 'completed' or (status = 'failed' and outcome_code in (${codesOf('mail')})))
      union all
      select 'fatture_in_cloud', id, finished_at, status = 'completed', outcome_code from import_runs
        where organization_id = ${organizationId} and source = 'fatture_in_cloud'
          and (status = 'completed' or (status = 'failed' and outcome_code in (${codesOf('fatture_in_cloud')})))
      union all ${ledgerOutcomes(organizationId, 'mail_send')}
      union all ${ledgerOutcomes(organizationId, 'fic_write')}
    ), ranked as (
      -- al millesimo, come le date della regola pura: stesso ordine nei due posti
      select connection, id, date_trunc('milliseconds', at) as at, worked, code,
        row_number() over (partition by connection order by date_trunc('milliseconds', at), id) as n
      from useful
    ), marks as (
      select connection, max(n) filter (where not worked) as last_refused, max(n) filter (where worked) as last_worked from ranked group by connection
    ), bounds as (
      select m.connection, m.last_refused, m.last_worked,
        (select max(r.n) from ranked r where r.connection = m.connection and r.worked and r.n < m.last_refused) as worked_before
      from marks m
    )
    select r.connection, r.id, r.at, r.worked, r.code
    from ranked r join bounds b on b.connection = r.connection
    where (not r.worked and r.n > coalesce(b.worked_before, 0)) or r.n in (b.worked_before, b.last_refused + 1, b.last_worked)`);
  const outcomes = new Map<ConnectionKey, ConnectionOutcome[]>(CONNECTION_KEYS.map((key) => [key, []]));
  for (const row of rows) {
    outcomes.get(row.connection)?.push({ id: row.id, at: new Date(row.at), effect: row.worked ? 'worked' : 'refused', code: row.worked ? null : row.code });
  }
  return CONNECTION_KEYS.map((connection) => ({ connection, health: connectionHealth(outcomes.get(connection) ?? []) }));
}

/**
 * Fatti degli avvisi dei collegamenti. Il rifiuto è uno stato di adesso, come un consenso in attesa: avvisa anche se la
 * serie è cominciata prima dell'attivazione del canale o da più di 24 ore, una volta sola per serie. Il ritorno avvisa solo
 * se il proprietario aveva davvero ricevuto l'avviso del rifiuto e se è avvenuto dopo `cutoff`.
 */
export async function readConnectionNotices(db: Executor, input: { organizationId: string; cutoff: string }): Promise<ConnectionNoticeFacts> {
  const all = await readConnectionHealth(db, input.organizationId);
  const refused = all.flatMap(({ connection, health }) => (health.state === 'to_renew' ? [{ connection, firstRefusedId: health.refusals.firstId }] : []));
  const returned = all.flatMap(({ connection, health }) =>
    health.state === 'working' && health.restored ? [{ connection, firstRefusedId: health.restored.refusals.firstId, at: health.restored.at }] : [],
  );
  const cutoff = Date.parse(input.cutoff);
  const recent = returned.filter((fact) => fact.at.getTime() >= cutoff).map((fact) => notificationKey('connection_refused', connectionSeriesSubject(fact)));
  const sent = new Set<string>();
  if (recent.length > 0) {
    const keys = sql.join(recent.map((key) => sql`${key}`), sql`, `);
    const rows = await db.execute<{ key: string }>(
      sql`select key from notifications where organization_id = ${input.organizationId} and key in (${keys}) and status = 'sent'`,
    );
    for (const row of rows) sent.add(row.key);
  }
  return {
    refused,
    restored: returned.map(({ connection, firstRefusedId }) => ({
      connection,
      firstRefusedId,
      notify: sent.has(notificationKey('connection_refused', connectionSeriesSubject({ connection, firstRefusedId }))),
    })),
  };
}
