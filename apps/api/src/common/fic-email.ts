import type { FicEmailReadingResponse, FicEmailState } from '@iconweave/contracts';
import { type AnyPgColumn, type SQL, sql } from '@iconweave/database';
import { DomainError } from './domain-error.js';

// Indirizzi letti da Fatture in Cloud (puntata 103): parti uguali per clienti e fornitori.

interface FicEmailRow {
  ficEmail: string | null;
  ficEmailState: string | null;
  ficEmailOptions: string[] | null;
}

export const ficEmailReading = (row: FicEmailRow): FicEmailReadingResponse => ({
  ficEmail: row.ficEmail,
  ficEmailState: row.ficEmailState as FicEmailState | null,
  ficEmailOptions: row.ficEmailOptions ?? [],
});

/** Filtro `email=missing`: senza un'email propria (i referenti non contano). */
export const emailMissing = (column: AnyPgColumn): SQL => sql`btrim(coalesce(${column}, '')) = ''`;

/**
 * Indirizzo scelto dal proprietario, da scrivere sulla riga letta e bloccata nella stessa transazione: solo se l'email è
 * ancora vuota e solo tra gli indirizzi trovati. I messaggi non lo ripetono: è un dato personale.
 */
export function chosenFicEmail(row: { email: string | null; ficEmailOptions: string[] | null }, address: string): string {
  if ((row.email ?? '').trim() !== '') {
    throw new DomainError('FIC_EMAIL_ALREADY_SET', "Nel frattempo la scheda ha già un'email: non è stata cambiata.", 'address');
  }
  const chosen = address.toLowerCase();
  if (!(row.ficEmailOptions ?? []).includes(chosen)) {
    throw new DomainError('FIC_EMAIL_NOT_AN_OPTION', "L'indirizzo non è tra quelli trovati in Fatture in Cloud all'ultima lettura.", 'address');
  }
  return chosen;
}
