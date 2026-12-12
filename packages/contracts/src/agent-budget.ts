import { z } from 'zod';
import { listQueryShape, requiredText } from './common.js';

// Tetto di spesa mensile per agente (migrazione 0071, puntata 86): sopra il tetto generale dei modelli
// (`model-budget.ts`) il proprietario può dare a ciascun agente un tetto del mese tutto suo. Il tetto dell'agente non
// allarga mai quello generale: una chiamata deve stare in entrambi. Le regole pure stanno in `@iconweave/core`
// (`budget-rules.ts`); qui le copie, gli schemi e le risposte per API e interfaccia.

/** Agenti che possono avere un tetto proprio (copia di `AGENT_BUDGET_AGENT_KEYS` di core, controllata da una prova). */
export const AGENT_BUDGET_AGENT_KEY_VALUES = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentBudgetAgentKeyValue = (typeof AGENT_BUDGET_AGENT_KEY_VALUES)[number];

export const isAgentBudgetAgentKeyValue = (value: unknown): value is AgentBudgetAgentKeyValue =>
  typeof value === 'string' && (AGENT_BUDGET_AGENT_KEY_VALUES as readonly string[]).includes(value);

/** Soglie d'avviso del tetto di un agente (copia di `AGENT_BUDGET_ALERT_THRESHOLDS` di core); il 100% è il blocco. */
export const AGENT_BUDGET_ALERT_THRESHOLD_VALUES = [80] as const;

/** Codice del 409 sulla versione del tetto dell'agente. */
export const AGENT_BUDGET_VERSION_CONFLICT = 'AGENT_BUDGET_VERSION_CONFLICT' as const;
/** Codice del 422 sui valori non ammessi (oltre il massimo). */
export const AGENT_BUDGET_INVALID = 'AGENT_BUDGET_INVALID' as const;
/** Massimo motivo del cambio (come il CHECK del database). */
export const AGENT_BUDGET_REASON_MAX = 500;

/**
 * Nuova versione del tetto di un agente, con il compare-and-set sulla versione letta. `monthlyLimitEur` null = nessun
 * tetto proprio (vale solo quello generale); "0" o "0.00" = l'agente è fermo (nessuna chiamata, nemmeno a prezzo zero).
 * La forma si controlla qui (400 con il campo); il massimo lo controlla l'API (422 con il campo), e di nuovo il database.
 */
export const agentBudgetUpdateSchema = z.strictObject({
  /** Versione letta (`GET /models/budget/agents`); 0 se l'agente non ha ancora versioni. */
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  monthlyLimitEur: z
    .string('Tetto del mese: importo in euro')
    .trim()
    .regex(/^\d{1,7}(?:\.\d{1,2})?$/, 'Tetto del mese: importo in euro con al più due decimali, per esempio 30.00')
    .nullable(),
  /** Motivo del cambio (obbligatorio). */
  reason: requiredText(AGENT_BUDGET_REASON_MAX),
});
export type AgentBudgetUpdateRequest = z.output<typeof agentBudgetUpdateSchema>;
export type AgentBudgetUpdateInput = z.input<typeof agentBudgetUpdateSchema>;

export const agentBudgetVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type AgentBudgetVersionsQuery = z.output<typeof agentBudgetVersionsQuerySchema>;

export interface AgentBudgetVersionResponse {
  id: string;
  agentKey: AgentBudgetAgentKeyValue;
  version: number;
  /** Euro con due decimali; null = nessun tetto proprio. */
  monthlyLimitEur: string | null;
  reason: string;
  createdBy: string;
  createdAt: string;
}

/** Spesa del mese di un agente rispetto al suo tetto (importi in euro con quattro decimali, calcolati dall'API). */
export interface AgentBudgetRowResponse {
  agentKey: AgentBudgetAgentKeyValue;
  /** Versione in vigore; null se il proprietario non ha mai dato un tetto all'agente. */
  current: AgentBudgetVersionResponse | null;
  /** Versione da mandare come `expectedVersion` nel `PUT` (0 se nessuna). */
  version: number;
  /** Tetto in vigore; null = nessun tetto proprio. */
  limitEur: string | null;
  spentEur: string;
  reservedEur: string;
  committedEur: string;
  /** Tetto meno impegnato (negativo se oltre); null senza tetto proprio. */
  remainingEur: string | null;
  /** Percentuale intera per difetto; null senza tetto proprio o con tetto zero. */
  percent: number | null;
  /** Soglie raggiunte (80 e 100). */
  crossedThresholds: number[];
  /** L'agente non può fare nuove chiamate a pagamento (tetto raggiunto) o nessuna chiamata (tetto zero). */
  blocked: boolean;
  /** Il tetto dell'agente supera il tetto generale del mese (avviso: il generale vale comunque). */
  aboveGeneral: boolean;
}

export interface AgentBudgetsResponse {
  timeZone: 'Europe/Rome';
  now: string;
  /** Mese di Roma, `AAAA-MM`. */
  month: string;
  /** Tetto generale del mese in vigore; null senza tetto generale (nessuna chiamata parte comunque). */
  generalMonthlyLimitEur: string | null;
  agents: AgentBudgetRowResponse[];
}

/** Corpo del 409 `AGENT_BUDGET_VERSION_CONFLICT`: la versione in vigore adesso. */
export interface AgentBudgetConflictBody {
  currentVersion: number;
}

/**
 * Natura di un cambio del tetto dell'agente, per la conferma dell'interfaccia:
 * - `first`: primo tetto proprio (prima non c'era);
 * - `removed`: si toglie il tetto proprio (resta solo il generale);
 * - `increase` / `decrease` / `unchanged`: confronto tra i due importi;
 * - `none`: né prima né dopo un tetto proprio.
 * Valore non leggibile ⇒ null.
 */
export type AgentBudgetChangeKind = 'first' | 'removed' | 'increase' | 'decrease' | 'unchanged' | 'none';

const centsOf = (value: string): bigint | null => {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1] as string) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
};

export function agentBudgetChangeKind(current: string | null, next: string | null): AgentBudgetChangeKind | null {
  const after = next === null ? null : centsOf(next);
  if (next !== null && after === null) return null;
  const before = current === null ? null : centsOf(current);
  if (current !== null && before === null) return null;
  if (before === null && after === null) return 'none';
  if (before === null) return 'first';
  if (after === null) return 'removed';
  if (after > before) return 'increase';
  if (after < before) return 'decrease';
  return 'unchanged';
}

/** Il tetto dell'agente supera quello generale del mese? (in centesimi esatti; null se uno dei due manca o non si legge) */
export function agentBudgetAboveGeneral(agentLimitEur: string | null, generalLimitEur: string | null): boolean {
  if (agentLimitEur === null || generalLimitEur === null) return false;
  const a = centsOf(agentLimitEur);
  const g = centsOf(generalLimitEur);
  return a !== null && g !== null && a > g;
}
