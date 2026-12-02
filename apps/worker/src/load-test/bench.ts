import { and, createDatabase, type Database, eq, schema, seedOwner } from '@iconweave/database';
import { changePolicy, currentPolicy, ToolGateway, type ToolProvider } from '@iconweave/integrations';

// Banco della prova sotto carico: il database usa e getta con tre aziende (A per il carico, B per i consensi «di
// un'altra azienda», C per l'arresto di emergenza, così l'arresto non tocca gli altri scenari), due pool di connessioni
// (due esecutori, come due worker) e la policy versionata vera, con le capability concesse dal proprietario. Mai la
// policy permissiva delle prove.

export interface LoadOrg {
  organizationId: string;
  userId: string;
}

export interface LoadBench {
  url: string;
  /** Primo esecutore (e letture della prova). */
  db: Database;
  /** Secondo esecutore: le stesse azioni consegnate da un altro processo, con le sue connessioni. */
  db2: Database;
  /** Connessione del campionamento: una sola, così non falsa i conteggi. */
  sampler: Database;
  a: LoadOrg;
  b: LoadOrg;
  c: LoadOrg;
  close(): Promise<void>;
}

/** Connessioni per pool: due esecutori da 10, come il worker con le sue impostazioni predefinite. */
export const LOAD_POOL_MAX = 10;

export async function startLoadBench(url: string): Promise<LoadBench> {
  const first = createDatabase(url, { max: LOAD_POOL_MAX });
  const second = createDatabase(url, { max: LOAD_POOL_MAX });
  const third = createDatabase(url, { max: 1 });
  try {
    const seed = async (name: string): Promise<LoadOrg> => {
      const seeded = await seedOwner(first.db, { organizationName: `Prova di carico ${name}`, email: `carico-${name}@example.test`, fullName: `Prova ${name}` });
      return { organizationId: seeded.organizationId, userId: seeded.userId };
    };
    const a = await seed('a');
    const b = await seed('b');
    const c = await seed('c');
    return {
      url,
      db: first.db,
      db2: second.db,
      sampler: third.db,
      a,
      b,
      c,
      close: async () => {
        await Promise.allSettled([first.close(), second.close(), third.close()]);
      },
    };
  } catch (error) {
    await Promise.allSettled([first.close(), second.close(), third.close()]);
    throw error;
  }
}

/** Concessione del proprietario (allentamento con motivo ed evidenze), sull'ultima versione della policy. */
export async function grantCapability(
  db: Database,
  org: LoadOrg,
  capability: { agentKey: string; operationType: string; maxLevel: 'L0' | 'L1' | 'L2' },
): Promise<void> {
  const { version } = await currentPolicy(db, org.organizationId);
  await changePolicy(db, {
    organizationId: org.organizationId,
    actor: { kind: 'owner', userId: org.userId },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: {
        agentKey: capability.agentKey,
        operationType: capability.operationType,
        maxLevel: capability.maxLevel,
        allowedResources: null,
        allowedRecipients: null,
        maxCostCentsPerAction: 0,
        expiresAt: null,
      },
    },
    reason: 'Prova sotto carico',
    evidence: 'Database usa e getta della prova sotto carico, fornitori finti',
    now: new Date(),
  });
}

/** Due esecutori del Tool Gateway (due pool) sugli stessi fornitori finti. */
export function gatewayPair(
  bench: LoadBench,
  providers: readonly ToolProvider[],
  options: { timeoutMs?: number; leaseMs?: number; clock?: { now(): Date } } = {},
): [ToolGateway, ToolGateway] {
  const base = {
    providers,
    timeoutMs: options.timeoutMs ?? 5_000,
    leaseMs: options.leaseMs ?? 60_000,
    ...(options.clock ? { clock: options.clock } : {}),
  };
  return [
    new ToolGateway({ ...base, db: bench.db, executorId: 'prova-carico-1' }),
    new ToolGateway({ ...base, db: bench.db2, executorId: 'prova-carico-2' }),
  ];
}

/** Identificativo dell'agente nel registro dell'azienda. */
export async function agentId(db: Database, organizationId: string, key: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, key)));
  if (!row) throw new Error(`Agente ${key} mancante`);
  return row.id;
}
