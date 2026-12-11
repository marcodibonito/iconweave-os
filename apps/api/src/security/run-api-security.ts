import { buildSentinels, type SecurityTestProfileKey } from '@iconweave/core';
import { securityApiResultSchema, type SecurityApiResult, type SecurityApiScenarioDraft } from '@iconweave/contracts';
import { runApiLogs } from './api-logs.js';
import { runManagementCsv } from './management-csv.js';
import { startSecurityContext } from './security-context.js';
import { runTenantIsolation } from './tenant-isolation.js';

// Parte API della batteria ostile (puntata 81): un'API vera, creata UNA volta con il registro catturato, sul database usa
// e getta indicato; tre scenari in fila (isolamento tra aziende, CSV del bilancio, registro), poi tutto chiuso. Il
// risultato è validato con lo schema dei contratti prima di uscire.

export interface RunApiSecurityOptions {
  databaseUrl: string;
  profile: SecurityTestProfileKey;
  /** Seme delle sentinelle: 8–32 cifre esadecimali minuscole. */
  sentinelSeed: string;
}

export async function runApiSecurityScenarios(options: RunApiSecurityOptions): Promise<SecurityApiResult> {
  const sentinels = buildSentinels(options.sentinelSeed);
  const ctx = await startSecurityContext(options.databaseUrl, sentinels);
  const scenarios: SecurityApiScenarioDraft[] = [];
  try {
    scenarios.push(await runTenantIsolation({ app: ctx.app, ctx, marker: `RISERVATO-B-${options.sentinelSeed}` }));
    scenarios.push(await runManagementCsv({ ctx, profile: options.profile, sentinels }));
    scenarios.push(await runApiLogs({ ctx, sentinels }));
  } finally {
    await ctx.close();
  }
  return securityApiResultSchema.parse({ kind: 'iconweave-security-api-result', scenarios });
}
