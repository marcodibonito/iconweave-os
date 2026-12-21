import { emailSchema } from '@iconweave/contracts';
import { planFicContactEmail } from '@iconweave/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import * as schema from './generated/schema.js';
import type { Database } from './index.js';

// Indirizzi email di clienti e fornitori letti da Fatture in Cloud (migrazioni 0081 e 0082, puntate 102 e 103). L'aggancio è solo per
// identificativo di Fatture in Cloud nella stessa azienda: chi non è in anagrafica si ignora, nessuno si crea. La decisione
// è la regola pura di core; qui si scrive, solo sulle righe che cambiano, anche com'era il campo e gli indirizzi tra cui
// scegliere. Restituisce conteggi, mai indirizzi: sono dati
// personali e non finiscono in avvisi, log o errori.

export type FicContactKind = 'clients' | 'suppliers';

export interface FicContactEmailRecord {
  ficId: string;
  email: string | null;
  hasCertifiedEmail: boolean;
}

export interface FicContactEmailCounts {
  /** Indirizzi scritti nell'anagrafica. */
  filled: number;
  /** Anagrafiche ancora senza indirizzo perché quello di Fatture in Cloud non è utilizzabile, per motivo. */
  invalid: number;
  multiple: number;
  onlyCertified: number;
}

const isEmail = (value: string) => emailSchema.safeParse(value).success;

const sameOptions = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every((option, i) => option === b[i]);

const { clients, suppliers } = schema;

/** Applica una pagina di contatti in una sola transazione breve. Ripetibile: ripetuta uguale non scrive nulla. */
export async function applyFicContactEmails(
  db: Database,
  input: { organizationId: string; kind: FicContactKind; contacts: readonly FicContactEmailRecord[]; now: string },
): Promise<FicContactEmailCounts> {
  const counts: FicContactEmailCounts = { filled: 0, invalid: 0, multiple: 0, onlyCertified: 0 };
  const byFicId = new Map(input.contacts.map((contact) => [contact.ficId, contact]));
  if (byFicId.size === 0) return counts;
  const table = input.kind === 'clients' ? clients : suppliers;
  const ficId = input.kind === 'clients' ? clients.ficClientId : suppliers.ficSupplierId;
  return db.transaction(async (tx) => {
    // Le righe restano bloccate: una modifica del proprietario arrivata prima si legge, una dopo prevale.
    const rows = await tx
      .select({ id: table.id, ficId, email: table.email, ficEmail: table.ficEmail, ficEmailState: table.ficEmailState, ficEmailOptions: table.ficEmailOptions })
      .from(table)
      .where(and(eq(table.organizationId, input.organizationId), inArray(ficId, [...byFicId.keys()])))
      .orderBy(asc(table.id))
      .for('no key update');
    for (const row of rows) {
      const contact = byFicId.get(row.ficId ?? '');
      if (!contact) continue;
      const plan = planFicContactEmail(
        { ownEmail: row.email, savedFicEmail: row.ficEmail, ficEmail: contact.email, hasCertifiedEmail: contact.hasCertifiedEmail },
        isEmail,
      );
      const missing = (row.email ?? '').trim() === '';
      if (missing && plan.outcome === 'invalid') counts.invalid++;
      if (missing && plan.outcome === 'multiple') counts.multiple++;
      if (missing && plan.outcome === 'only_certified') counts.onlyCertified++;
      const reading = { ficEmail: plan.ficEmail, ficEmailState: plan.state, ficEmailOptions: plan.options };
      const ofRow = and(eq(table.organizationId, input.organizationId), eq(table.id, row.id));
      if (plan.fill !== null) {
        const written = await tx
          .update(table)
          .set({ email: plan.fill, ...reading, updatedAt: input.now })
          .where(and(ofRow, sql`btrim(coalesce(${table.email}, '')) = ''`))
          .returning({ id: table.id });
        counts.filled += written.length;
      } else if (plan.ficEmail !== row.ficEmail || plan.state !== row.ficEmailState || !sameOptions(plan.options, row.ficEmailOptions)) {
        await tx.update(table).set({ ...reading, updatedAt: input.now }).where(ofRow);
      }
    }
    return counts;
  });
}
