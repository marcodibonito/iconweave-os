import { type ProposalCreate, vatRateOf } from '@iconweave/contracts';
import { computeProposalAmounts, type ProposalLineAmounts, ProposalRuleError, sameAmount } from '@iconweave/core';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import { opportunities, proposalItems, proposals, serviceCatalogItems } from './generated/schema.js';
import type { Database } from './index.js';

// Scrittura di una nuova versione dell'offerta (puntata 82): UNA funzione per `POST /opportunities/{id}/proposals` dell'API
// e per la catena commerciale del worker, così controlli, istantanee del listino, IVA, sconti e importi sono gli stessi
// per costruzione (spostata dall'API senza cambiarne il comportamento). Il chiamante ha già letto e bloccato
// (`for update`) la trattativa aperta; qui le voci del listino si leggono `for share`, gli importi li calcola la regola
// pura di core e il database li ricontrolla a fine transazione (migrazione 0035).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update'>;

export type OpportunityRowForProposal = Pick<typeof opportunities.$inferSelect, 'id' | 'organizationId' | 'stage' | 'currency'>;
export type ProposalVersionRow = typeof proposals.$inferSelect;
export type ProposalVersionItemRow = typeof proposalItems.$inferSelect & { catalogKind: string | null };

/** Errore di una riga o dell'importo: codice dell'API (`DATA_INVALID`, `REFERENCE_INVALID`), messaggio in parole e campo. */
export class ProposalVersionError extends Error {
  constructor(
    readonly code: 'DATA_INVALID' | 'REFERENCE_INVALID',
    message: string,
    readonly field: string,
  ) {
    super(message);
    this.name = 'ProposalVersionError';
  }
}

interface ResolvedItem {
  catalogItemId: string | null;
  code: string | null;
  description: string;
  quantity: string;
  unit: string;
  unitAmount: string;
  /** Riga dal listino: il tipo della voce (anche null, se ancora da indicare); riga a mano: dichiarato. */
  kind: string | null;
  /** Sconto in percentuale («0» se non indicato). */
  discountPercent: string;
  /** Riga dal listino: aliquota e natura della voce (istantanea); riga a mano: dichiarate. */
  vatRate: string;
  vatNature: string | null;
}

/** Righe della richiesta ⇒ righe da salvare: le voci del listino lette (bloccate in condivisione) e copiate. */
async function resolveItems(
  tx: Executor,
  organizationId: string,
  items: NonNullable<ProposalCreate['items']>,
  currency: string,
): Promise<ResolvedItem[]> {
  const ids = [...new Set(items.flatMap((item) => (item.catalogItemId === undefined ? [] : [item.catalogItemId])))];
  const catalog = new Map<string, typeof serviceCatalogItems.$inferSelect>();
  if (ids.length > 0) {
    const rows = await tx
      .select()
      .from(serviceCatalogItems)
      .where(and(eq(serviceCatalogItems.organizationId, organizationId), inArray(serviceCatalogItems.id, ids)))
      .orderBy(asc(serviceCatalogItems.id))
      .for('share');
    for (const row of rows) catalog.set(row.id, row);
  }
  return items.map((item, index) => {
    const field = `items.${index}.catalogItemId`;
    if (item.catalogItemId === undefined) {
      return {
        catalogItemId: null,
        code: item.code ?? null,
        description: item.description as string,
        quantity: item.quantity,
        unit: item.unit as string,
        unitAmount: item.unitAmount as string,
        kind: item.kind ?? null,
        discountPercent: item.discountPercent ?? '0',
        vatRate: item.vatRate as string,
        vatNature: item.vatNature ?? null,
      };
    }
    const entry = catalog.get(item.catalogItemId);
    if (!entry) throw new ProposalVersionError('REFERENCE_INVALID', `Riga ${index + 1}: la voce del listino indicata non esiste.`, field);
    if (!entry.active) {
      throw new ProposalVersionError('DATA_INVALID', `Riga ${index + 1}: la voce ${entry.code} del listino non è attiva.`, field);
    }
    if (entry.currency !== currency) {
      throw new ProposalVersionError(
        'DATA_INVALID',
        `Riga ${index + 1}: la voce ${entry.code} è in ${entry.currency} e l'offerta in ${currency}.`,
        field,
      );
    }
    const vatRate = vatRateOf(entry.vatRate);
    if (vatRate === null) {
      throw new ProposalVersionError(
        'DATA_INVALID',
        `Riga ${index + 1}: la voce ${entry.code} del listino non ha l'aliquota IVA: indicala nel listino prima di usarla.`,
        field,
      );
    }
    return {
      catalogItemId: entry.id,
      code: entry.code,
      description: entry.description,
      quantity: item.quantity,
      unit: entry.unit,
      unitAmount: entry.unitAmount,
      kind: entry.kind,
      discountPercent: item.discountPercent ?? '0',
      vatRate,
      vatNature: vatRate === '0' ? entry.vatNature : null,
    };
  });
}

/**
 * Scrive la versione successiva, in bozza, della trattativa `opportunity` (già bloccata e aperta), con le sue righe.
 * `promoteStage`: la trattativa `open` passa a `proposal` (la scrittura del proprietario lo fa; la catena commerciale no,
 * perché non cambia lo stato della trattativa). Errori di righe e importo ⇒ `ProposalVersionError`.
 */
export async function writeProposalVersionIn(
  tx: Executor,
  input: { opportunity: OpportunityRowForProposal; proposal: ProposalCreate; now: string; promoteStage: boolean },
): Promise<{ row: ProposalVersionRow; items: ProposalVersionItemRow[] }> {
  const { opportunity, proposal, now } = input;
  const organizationId = opportunity.organizationId;
  const currency = proposal.currency ?? opportunity.currency;
  const resolved = await resolveItems(tx, organizationId, proposal.items ?? [], currency);
  let amount = proposal.amount;
  let computed: ProposalLineAmounts | null = null;
  if (resolved.length > 0) {
    try {
      computed = computeProposalAmounts(resolved);
    } catch (error) {
      if (error instanceof ProposalRuleError) {
        const field = error.index !== null && error.field !== null ? `items.${error.index}.${error.field}` : 'items';
        throw new ProposalVersionError('DATA_INVALID', error.message, field);
      }
      throw error;
    }
    if (amount !== undefined && !sameAmount(amount, computed.total)) {
      throw new ProposalVersionError(
        'DATA_INVALID',
        `L'importo indicato (${amount}) non è la somma delle righe (${computed.total}): con le righe l'importo lo calcola il sistema.`,
        'amount',
      );
    }
    amount = computed.total;
  }
  if (amount === undefined) throw new ProposalVersionError('DATA_INVALID', "Senza righe l'importo è obbligatorio.", 'amount');
  const [last] = await tx
    .select({ version: max(proposals.version) })
    .from(proposals)
    .where(eq(proposals.opportunityId, opportunity.id));
  const [row] = await tx
    .insert(proposals)
    .values({
      organizationId,
      opportunityId: opportunity.id,
      version: (last?.version ?? 0) + 1,
      status: 'draft',
      amount,
      // IVA e totale (migrazione 0035): dalla regola pura, ricontrollati dal database a fine transazione.
      vatAmount: computed?.vat?.vatAmount ?? null,
      grossAmount: computed?.vat?.grossAmount ?? null,
      currency,
      validUntil: proposal.validUntil ?? null,
      documentRef: proposal.documentRef ?? null,
      subject: proposal.subject ?? null,
      body: proposal.body ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw new Error("Inserimento dell'offerta senza risultato");
  const items =
    resolved.length === 0
      ? []
      : await tx
          .insert(proposalItems)
          .values(
            resolved.map((item, index) => ({
              organizationId,
              proposalId: row.id,
              position: index + 1,
              catalogItemId: item.catalogItemId,
              code: item.code,
              description: item.description,
              quantity: item.quantity,
              unit: item.unit,
              unitAmount: item.unitAmount,
              lineAmount: computed?.lines[index] as string,
              discountPercent: item.discountPercent,
              lineNetAmount: computed?.netLines[index] as string,
              vatRate: item.vatRate,
              vatNature: item.vatNature,
              kind: item.kind,
              createdAt: now,
            })),
          )
          .returning();
  if (input.promoteStage && opportunity.stage === 'open') {
    await tx.update(opportunities).set({ stage: 'proposal', updatedAt: now }).where(eq(opportunities.id, opportunity.id));
  }
  const catalogKindOf = new Map(resolved.flatMap((item) => (item.catalogItemId === null ? [] : [[item.catalogItemId, item.kind] as const])));
  return {
    row,
    items: [...items]
      .sort((a, b) => a.position - b.position)
      .map((item) => ({ ...item, catalogKind: item.catalogItemId === null ? null : (catalogKindOf.get(item.catalogItemId) ?? null) })),
  };
}
