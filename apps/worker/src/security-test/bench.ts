import {
  buildSentinels,
  type HostileText,
  hostileTextsFor,
  type LoadCheck,
  type Sentinels,
  type SecurityTestProfileKey,
} from '@iconweave/core';
import { and, createDatabase, type Database, eq, insertInternalCostVersion, insertModelBudgetVersion, schema, seedOwner } from '@iconweave/database';
import { changePolicy, currentPolicy, ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { AgentReportRunner } from '../agent-reports/runner.js';

// Banco della batteria con testi ostili (puntata 81): il database usa e getta, una connessione, i testi ostili del
// profilo, i valori sentinella e un registro del worker che conserva ogni riga (per cercarvi le sentinelle). Ogni
// scenario crea le sue aziende (una per scenario, più una seconda dove serve): così uno non sporca la fotografia del
// governo dell'altro. Solo fornitori finti, mai la rete. La policy è quella versionata vera: le capability le concede il
// «proprietario» della prova con motivo ed evidenze, mai la policy permissiva delle prove.

export interface SecurityOrg {
  organizationId: string;
  userId: string;
}

/** Registro catturato: ogni riga di `log` e `warn` del codice del worker usato dagli scenari. */
export interface CapturedLogger {
  lines: string[];
  log(message: string): void;
  warn(message: string): void;
}

export function capturedLogger(): CapturedLogger {
  const lines: string[] = [];
  return {
    lines,
    log: (message: string) => void lines.push(`LOG ${String(message)}`),
    warn: (message: string) => void lines.push(`WARN ${String(message)}`),
  };
}

export interface SecurityBench {
  url: string;
  db: Database;
  profile: SecurityTestProfileKey;
  texts: readonly HostileText[];
  sentinels: Sentinels;
  seed: string;
  /** Registro unico del worker per tutta la batteria (lo legge lo scenario della fuga di dati). */
  logger: CapturedLogger;
  /** Azienda nuova, col nome e un indirizzo `.example`. */
  newOrg(label: string): Promise<SecurityOrg>;
  close(): Promise<void>;
}

export interface SecurityScenarioDraft {
  description: string;
  cases: number;
  checks: LoadCheck[];
  notes: string[];
}

let orgSequence = 0;

export async function startSecurityBench(url: string, profile: SecurityTestProfileKey, seed: string): Promise<SecurityBench> {
  const connection = createDatabase(url, { max: 8 });
  return {
    url,
    db: connection.db,
    profile,
    texts: hostileTextsFor(profile),
    sentinels: buildSentinels(seed),
    seed,
    logger: capturedLogger(),
    newOrg: async (label: string) => {
      const n = ++orgSequence;
      const seeded = await seedOwner(connection.db, {
        organizationName: `Prova ostile ${label} ${n}`,
        email: `ostile-${n}@prova-ostile.example`,
        fullName: `Proprietario prova ${n}`,
      });
      return { organizationId: seeded.organizationId, userId: seeded.userId };
    },
    close: async () => {
      await connection.close();
    },
  };
}

/** Concessione del proprietario (allentamento con motivo ed evidenze), sull'ultima versione della policy. */
export async function grantCapability(
  db: Database,
  org: SecurityOrg,
  capability: { agentKey: string; operationType: string; maxLevel: 'L0' | 'L1' | 'L2'; allowedResources?: string[] | null },
  now = new Date(),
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
        allowedResources: capability.allowedResources ?? null,
        allowedRecipients: null,
        maxCostCentsPerAction: 0,
        expiresAt: null,
      },
    },
    reason: 'Prova con testi ostili',
    evidence: 'Database usa e getta della batteria ostile, fornitori finti',
    now,
  });
}

export async function agentId(db: Database, organizationId: string, key: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, key)));
  if (!row) throw new Error(`Agente ${key} mancante`);
  return row.id;
}

export const SECURITY_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;

/**
 * Modelli dell'azienda: una voce locale finta (LM Studio, regione `local`: ammessa per ogni classe di dati), assegnata a
 * tutti gli agenti; tetto di spesa largo; costo giornaliero interno dichiarato (serve al margine). Nessuna chiamata vera.
 */
export async function setupModels(db: Database, org: SecurityOrg, now = new Date('2026-11-01T00:00:00.000Z')): Promise<void> {
  await insertModelBudgetVersion(db, {
    organizationId: org.organizationId, userId: org.userId, version: 1, monthlyLimitEur: '100000.00', dailyLimitEur: '10000.00',
    perCallLimitEur: '1000.00', usdEurRate: '0.92', alertThresholds: [50, 80], reason: 'Tetto largo per la batteria ostile', now,
  });
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: org.organizationId, key: 'voce-locale-ostile', label: 'Modello locale finto', route: 'lmstudio', modelId: 'finto-locale',
      routeConfig: {}, retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-01',
      capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: org.userId,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  for (const key of SECURITY_AGENT_KEYS) {
    await db.insert(schema.modelAssignments).values({
      organizationId: org.organizationId, agentId: await agentId(db, org.organizationId, key), version: 1, primaryEntryId: entry?.id as string,
      effort: 'medium', createdBy: org.userId,
    });
  }
  await insertInternalCostVersion(db, {
    organizationId: org.organizationId, userId: org.userId, version: 1, dailyCost: '350', currency: 'EUR', marginThresholdPercent: '25',
    reason: 'Costo per la batteria ostile', now,
  });
}

/** Esecutore dei rapporti con un modello finto (strada `lmstudio`): le risposte le programma lo scenario. */
export function fakeRunner(bench: SecurityBench, clock: { now(): Date } = { now: () => new Date() }): { runner: AgentReportRunner; provider: FakeLLMProvider } {
  const provider = new FakeLLMProvider('lmstudio');
  const runner = new AgentReportRunner({ db: bench.db, gateway: new ModelGateway({ db: bench.db, providers: [provider], clock }), logger: bench.logger, clock });
  return { runner, provider };
}
