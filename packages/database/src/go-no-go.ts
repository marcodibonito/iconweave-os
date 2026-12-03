import {
  composeGoNoGo,
  evaluateGateEvidence,
  GATE_KEYS,
  type GateDecision,
  type GateFacts,
  type GateKey,
  type GoNoGoDecisionInput,
  type GoNoGoDossier,
  type GoNoGoResults,
  isGateKey,
} from '@iconweave/core';
import { type GateDecisionRow, latestGateDecisions } from './gate-decisions.js';
import { GATE_FACTS_READ_TRANSACTION, type GateFactsInput, readGateFactsIn } from './gate-facts.js';
import type { Database } from './index.js';

// Dossier del Go/No-Go (baseline sezioni 28 e 31): sola lettura. In UNA transazione `repeatable read, read only` gli
// stessi fatti dei gate (`readGateFactsIn`) e l'ultimo verbale di ogni gate (`latestGateDecisions`); poi la
// composizione pura di core (`composeGoNoGo`). Nessuna migrazione, nessuna scrittura, nessun audit. `GET /gates` usa la
// stessa lettura delle fonti (`readGateSourcesIn`), così i conteggi coincidono per costruzione.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface GateSources {
  facts: GateFacts;
  /** Ultimo verbale di ciascun gate che ne ha uno. */
  latestDecisions: GateDecisionRow[];
}

/** Fatti dei gate e ultimi verbali, dentro una transazione già aperta dal chiamante. */
export async function readGateSourcesIn(tx: Transaction, input: GateFactsInput): Promise<GateSources> {
  const facts = await readGateFactsIn(tx, input);
  const latestDecisions = await latestGateDecisions(tx, input.organizationId);
  return { facts, latestDecisions };
}

const iso = (value: Date | string): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

const attestedCodesOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        item && typeof item === 'object' && typeof (item as { code?: unknown }).code === 'string' ? [(item as { code: string }).code] : [],
      )
    : [];

/** Un verbale come lo vuole la composizione: date in ISO, fotografia così come salvata. */
export function goNoGoDecisionInput(row: GateDecisionRow): GoNoGoDecisionInput | null {
  if (!isGateKey(row.gateKey)) return null;
  return {
    gateKey: row.gateKey,
    id: row.id,
    version: row.version,
    decision: row.decision as GateDecision,
    decidedAt: iso(row.decidedAt),
    reviewOn: row.reviewOn,
    attestedCodes: attestedCodesOf(row.attested),
    evidenceSnapshot: row.evidenceSnapshot,
    evidenceHash: row.evidenceHash,
  };
}

/** Dossier dalle fonti già lette (puro). */
export function goNoGoFromSources(sources: GateSources, now: Date): GoNoGoDossier {
  const results = Object.fromEntries(GATE_KEYS.map((gate: GateKey) => [gate, evaluateGateEvidence(gate, sources.facts)])) as unknown as GoNoGoResults;
  const decisions = sources.latestDecisions.flatMap((row) => {
    const input = goNoGoDecisionInput(row);
    return input ? [input] : [];
  });
  return composeGoNoGo(results, decisions, now);
}

/** Il dossier, in una transazione di sola lettura (`GATE_FACTS_READ_TRANSACTION`). */
export async function readGoNoGo(db: Database, input: GateFactsInput): Promise<GoNoGoDossier> {
  const sources = await db.transaction((tx) => readGateSourcesIn(tx, input), GATE_FACTS_READ_TRANSACTION);
  return goNoGoFromSources(sources, input.now);
}
