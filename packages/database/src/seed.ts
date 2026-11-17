import { eq } from 'drizzle-orm';
import type { Database } from './index.js';
import { agents, organizations, users } from './generated/schema.js';

export interface OwnerSeed {
  organizationName: string;
  email: string;
  fullName: string;
}

/**
 * Attori di sistema dei prossimi passi (nessun agente AI reale). Nascono attivi e senza capability: le concede solo il
 * proprietario. Gli stessi li inserisce la migrazione 0005 (`cfo`, `cmo`, `notifier`) o la 0020 (`ceo`, `cto`, `rnd`)
 * nelle aziende già esistenti.
 */
export const SYSTEM_AGENTS = [
  { key: 'ceo', name: 'CEO AI (attore di sistema)' },
  { key: 'cfo', name: 'CFO AI (attore di sistema)' },
  { key: 'cmo', name: 'CMO AI (attore di sistema)' },
  { key: 'cto', name: 'CTO AI (attore di sistema)' },
  { key: 'rnd', name: 'Ricerca AI (attore di sistema)' },
  { key: 'notifier', name: 'Notifiche di sistema' },
] as const;

export interface OwnerSeedResult {
  organizationId: string;
  userId: string;
  created: boolean;
}

/**
 * Crea l'azienda, il proprietario e gli attori di sistema se mancano. Idempotente: se l'utente con quell'email esiste già,
 * non cambia nulla. Un lock consultivo evita doppioni se due seed partono insieme.
 */
export async function seedOwner(db: Database, input: OwnerSeed): Promise<OwnerSeedResult> {
  const email = input.email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    await tx.execute(`select pg_advisory_xact_lock(hashtext('iconweave:seed-owner'))`);
    const [existing] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      return { organizationId: existing.organizationId, userId: existing.id, created: false };
    }
    let [organization] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.name, input.organizationName))
      .limit(1);
    organization ??= (await tx.insert(organizations).values({ name: input.organizationName }).returning())[0];
    if (!organization) throw new Error("Impossibile creare l'azienda");
    const [user] = await tx
      .insert(users)
      .values({ organizationId: organization.id, email, fullName: input.fullName })
      .returning();
    if (!user) throw new Error('Impossibile creare il proprietario');
    const organizationId = organization.id;
    await tx
      .insert(agents)
      .values(SYSTEM_AGENTS.map((agent) => ({ organizationId, key: agent.key, name: agent.name })))
      .onConflictDoNothing();
    return { organizationId: organization.id, userId: user.id, created: true };
  });
}
