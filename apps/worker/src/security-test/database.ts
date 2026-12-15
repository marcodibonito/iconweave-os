import { randomBytes } from 'node:crypto';
import { isSecurityTestDatabaseName, maskDatabaseUrl, SECURITY_TEST_SERVICE_DATABASE } from '@iconweave/core';
import { createTestDatabase } from '@iconweave/database/testing';

// Database delle prove con testi ostili (puntata 81): solo un database usa e getta `iw_sec_<16 hex>`, creato dal
// database di servizio (`postgres`) indicato da SECURITY_TEST_DATABASE_URL, migrato e cancellato sempre alla fine.
// Mai il `.env`, mai il database di sviluppo, mai un nome diverso dai suoi. Stessa regola della prova sotto carico.

/** Variabile d'ambiente letta dalla batteria: l'unica. */
export const SECURITY_TEST_DATABASE_ENV = 'SECURITY_TEST_DATABASE_URL';

export type SecurityTestUrlCheck = { ok: true; url: string; masked: string } | { ok: false; message: string };

export function checkSecurityTestUrl(raw: string | undefined): SecurityTestUrlCheck {
  if (raw === undefined || raw.trim() === '') {
    return {
      ok: false,
      message: `Manca ${SECURITY_TEST_DATABASE_ENV}: indica un server PostgreSQL con il permesso di creare database, con il database di servizio «${SECURITY_TEST_SERVICE_DATABASE}» nell'indirizzo.`,
    };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, message: `${SECURITY_TEST_DATABASE_ENV} non è un indirizzo leggibile.` };
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return { ok: false, message: `${SECURITY_TEST_DATABASE_ENV} deve iniziare con postgres:// o postgresql://.` };
  }
  if (url.hostname === '') return { ok: false, message: `${SECURITY_TEST_DATABASE_ENV} non indica il server.` };
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== SECURITY_TEST_SERVICE_DATABASE) {
    return {
      ok: false,
      message: `Rifiutato: l'indirizzo punta al database «${database || '(nessuno)'}», non a quello di servizio «${SECURITY_TEST_SERVICE_DATABASE}». La batteria crea da lì un database usa e getta e non scrive mai su un database esistente.`,
    };
  }
  return { ok: true, url: url.toString(), masked: maskDatabaseUrl(url.toString()) };
}

export interface SecurityTestDatabase {
  name: string;
  url: string;
  /** Cancella il database usa e getta (solo un nome `iw_sec_<16 hex>`). Ripetibile. */
  drop(): Promise<boolean>;
}

export function newSecurityTestDatabaseName(): string {
  return `iw_sec_${randomBytes(8).toString('hex')}`;
}

/** Crea `iw_sec_<16 hex>` dal database di servizio e applica tutte le migrazioni. */
export async function createSecurityTestDatabase(serviceUrl: string, name = newSecurityTestDatabaseName()): Promise<SecurityTestDatabase> {
  if (!isSecurityTestDatabaseName(name)) throw new Error('Nome del database della batteria non ammesso');
  // Migrazioni da zero, senza il modello delle prove (puntata 90): la batteria promette di non lasciare nulla sul server
  // del proprietario, e un modello `iw_tpl_…` resterebbe.
  const created = await createTestDatabase(serviceUrl, { name, fromScratch: true });
  let dropped = false;
  return {
    name,
    url: created.url,
    drop: async () => {
      if (dropped) return true;
      if (!isSecurityTestDatabaseName(name)) return false;
      await created.drop();
      dropped = true;
      return true;
    },
  };
}
