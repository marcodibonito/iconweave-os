import { eq } from 'drizzle-orm';
import type { Database } from './index.js';
import { organizations, users } from './generated/schema.js';

export interface OwnerSeed {
  organizationName: string;
  email: string;
  fullName: string;
}

export interface OwnerSeedResult {
  organizationId: string;
  userId: string;
  created: boolean;
}

/**
 * Crea l'azienda e il proprietario se mancano. Idempotente: se l'utente con quell'email esiste già,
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
    return { organizationId: organization.id, userId: user.id, created: true };
  });
}
