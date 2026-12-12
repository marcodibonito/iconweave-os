import { z } from 'zod';
import { listQueryShape, requiredText } from './common.js';

// Tetto di spesa delle chiamate ai modelli (migrazione 0024, scheda D06, opzione B): nessuna chiamata parte senza un
// tetto deciso dal proprietario, e prima di ogni chiamata si prenota il costo massimo possibile. Le regole pure stanno
// in `@iconweave/core` (`budget-rules.ts`); qui le copie che servono a API e interfaccia, gli schemi e le risposte.

/** Rifiuti della porta d'ingresso per il tetto (copia di `BUDGET_DENY_CODES` di core, controllata da una prova). */
export const MODEL_BUDGET_DENY_CODE_VALUES = [
  'BUDGET_NOT_SET',
  'BUDGET_CURRENCY_UNSUPPORTED',
  'BUDGET_COST_UNBOUNDED',
  'BUDGET_CALL_EXCEEDED',
  'BUDGET_MONTH_EXCEEDED',
  'BUDGET_DAY_EXCEEDED',
  'BUDGET_AGENT_MONTH_EXCEEDED',
] as const;
export type ModelBudgetDenyCode = (typeof MODEL_BUDGET_DENY_CODE_VALUES)[number];

export const isModelBudgetDenyCode = (value: unknown): value is ModelBudgetDenyCode =>
  typeof value === 'string' && (MODEL_BUDGET_DENY_CODE_VALUES as readonly string[]).includes(value);

/**
 * Valori proposti dalla scheda D06 (copia di `PROPOSED_MODEL_BUDGET` di core): proposti, non approvati. L'interfaccia
 * li mostra come «proposti» e li precompila solo quando non c'è ancora un tetto. Il cambio non ha un valore proposto.
 */
export const PROPOSED_MODEL_BUDGET_VALUES = {
  monthlyLimitEur: '120.00',
  dailyLimitEur: '8.00',
  perCallLimitEur: '2.00',
  alertThresholds: [50, 80],
} as const;

/** La soglia del 100% è il blocco: non si dichiara tra gli avvisi. */
export const MODEL_BUDGET_BLOCK_PERCENT = 100;
/** Al più quattro soglie d'avviso, intere, crescenti, tra 1 e 99. */
export const MODEL_BUDGET_MAX_ALERT_THRESHOLDS = 4;

/** Codice del 409 sulla versione del tetto. */
export const MODEL_BUDGET_VERSION_CONFLICT = 'MODEL_BUDGET_VERSION_CONFLICT' as const;
/** Codice del 422 sui valori incoerenti (giornaliero oltre il mensile, per chiamata oltre il giornaliero…). */
export const MODEL_BUDGET_INVALID = 'MODEL_BUDGET_INVALID' as const;

const eurLimit = (label: string) =>
  z
    .string(`${label}: importo in euro`)
    .trim()
    .regex(/^\d{1,7}(?:\.\d{1,2})?$/, `${label}: importo in euro con al più due decimali, per esempio 120.00`);

/**
 * Nuova versione del tetto, in sostituzione completa, con il compare-and-set sulla versione letta. La forma si
 * controlla qui (400 con il campo); la coerenza tra i valori (maggiore di zero, giornaliero entro il mensile, per
 * chiamata entro il giornaliero, cambio maggiore di zero, soglie crescenti) la controlla l'API con `checkBudgetLimits`
 * di core (422 con il campo), e di nuovo il database.
 */
export const modelBudgetUpdateSchema = z.strictObject({
  /** Versione letta (`GET /models/budget`); 0 se non c'è ancora un tetto. */
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  monthlyLimitEur: eurLimit('Tetto del mese'),
  dailyLimitEur: eurLimit('Tetto del giorno'),
  perCallLimitEur: eurLimit('Tetto per chiamata'),
  /** Euro per un dollaro, dichiarato dal proprietario: converte le voci con prezzi in dollari. */
  usdEurRate: z
    .string('Cambio: euro per un dollaro')
    .trim()
    .regex(/^\d{1,3}(?:\.\d{1,6})?$/, 'Cambio in euro per un dollaro, per esempio 0.92 (al più sei decimali)'),
  alertThresholds: z
    .array(z.number('Soglia non valida').int('Soglia intera').min(1, 'Soglia tra 1 e 99').max(99, 'Soglia tra 1 e 99'), 'Soglie non valide')
    .max(MODEL_BUDGET_MAX_ALERT_THRESHOLDS, `Al più ${MODEL_BUDGET_MAX_ALERT_THRESHOLDS} soglie`),
  /** Motivo del cambio (obbligatorio: alzare il tetto è un allentamento del proprietario). */
  reason: requiredText(2000),
});
export type ModelBudgetUpdateRequest = z.output<typeof modelBudgetUpdateSchema>;
export type ModelBudgetUpdateInput = z.input<typeof modelBudgetUpdateSchema>;

export const modelBudgetVersionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type ModelBudgetVersionsQuery = z.output<typeof modelBudgetVersionsQuerySchema>;

export interface ModelBudgetVersionResponse {
  id: string;
  version: number;
  /** Stringhe decimali con due decimali. */
  monthlyLimitEur: string;
  dailyLimitEur: string;
  perCallLimitEur: string;
  /** Euro per un dollaro, sei decimali. */
  usdEurRate: string;
  alertThresholds: number[];
  reason: string;
  createdBy: string;
  createdAt: string;
}

/** Spesa di una finestra (mese o giorno di Roma); importi in euro con quattro decimali, calcolati dall'API. */
export interface ModelBudgetWindowResponse {
  /** `AAAA-MM` per il mese, `AAAA-MM-GG` per il giorno. */
  label: string;
  start: string;
  end: string;
  /** Costo delle chiamate chiuse nella finestra. */
  spentEur: string;
  /** Prenotazioni delle chiamate ancora in corso iniziate nella finestra. */
  reservedEur: string;
  /** Speso + prenotato: è ciò che il tetto confronta. */
  committedEur: string;
  /** Tetto in vigore; null senza tetto. */
  limitEur: string | null;
  /** Tetto meno impegnato (negativo se oltre); null senza tetto. */
  remainingEur: string | null;
  /** Percentuale intera per difetto dell'impegnato sul tetto; null senza tetto. */
  percent: number | null;
  /** Soglie superate (comprese le soglie d'avviso e 100 = tetto raggiunto). */
  crossedThresholds: number[];
  /** Raggiunto: le nuove chiamate a pagamento sono bloccate. */
  blocked: boolean;
}

export interface ModelBudgetResponse {
  /** Versione in vigore; null finché il proprietario non decide un tetto (ogni chiamata è negata `BUDGET_NOT_SET`). */
  current: ModelBudgetVersionResponse | null;
  /** Versione da mandare come `expectedVersion` nel `PUT` (0 se nessuna). */
  version: number;
  /** Valori proposti dalla scheda D06, non approvati. */
  proposed: typeof PROPOSED_MODEL_BUDGET_VALUES;
  timeZone: 'Europe/Rome';
  /** Istante della lettura, secondo l'orologio dell'API. */
  now: string;
  month: ModelBudgetWindowResponse;
  day: ModelBudgetWindowResponse;
  /** Chiamate ancora in corso con una prenotazione maggiore di zero (di qualunque periodo). */
  openReservations: { count: number; reservedEur: string; oldestStartedAt: string | null };
  /** Agenti con un modello assegnato: senza tetto le loro chiamate sono negate. */
  agentsWithModel: number;
}

/** Riepilogo per la Home e per le Impostazioni (sottoinsieme della lettura completa). */
export interface ModelBudgetSummary {
  configured: boolean;
  monthPercent: number | null;
  dayPercent: number | null;
  agentsWithModel: number;
  /**
   * Tetto mensile degli agenti (puntata 86), solo quelli con un tetto proprio: per la riga di «Da guardare» e del
   * riepilogo di Impostazioni. Assente nelle risposte di prima.
   */
  agentBudgets?: { agentKey: string; limitEur: string | null; percent: number | null; blocked: boolean }[];
}

/** Corpo del 409 `MODEL_BUDGET_VERSION_CONFLICT`: la versione in vigore adesso. */
export interface ModelBudgetConflictBody {
  currentVersion: number;
}

/**
 * Natura di un cambio del tetto, per la conferma dell'interfaccia (dai tre tetti; cambio e soglie non contano):
 * - `first`: primo tetto;
 * - `increase`: almeno uno sale e nessuno scende (allentamento);
 * - `decrease`: almeno uno scende e nessuno sale (restrizione);
 * - `mixed`: qualcuno sale e qualcuno scende;
 * - `unchanged`: tetti invariati (cambiano solo cambio, soglie o motivo).
 * Valori non leggibili ⇒ null (il modulo li segnala prima).
 */
export type ModelBudgetChangeKind = 'first' | 'increase' | 'decrease' | 'mixed' | 'unchanged';

const centsOf = (value: string): bigint | null => {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1] as string) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
};

type Limits = { monthlyLimitEur: string; dailyLimitEur: string; perCallLimitEur: string };

export function budgetChangeKind(current: Limits | null, next: Limits): ModelBudgetChangeKind | null {
  const keys = ['monthlyLimitEur', 'dailyLimitEur', 'perCallLimitEur'] as const;
  const after = keys.map((key) => centsOf(next[key]));
  if (after.some((value) => value === null)) return null;
  if (!current) return 'first';
  const before = keys.map((key) => centsOf(current[key]));
  let up = false;
  let down = false;
  for (let i = 0; i < keys.length; i++) {
    const a = before[i];
    const b = after[i];
    if (a === null || a === undefined || b === null || b === undefined) return null;
    if (b > a) up = true;
    if (b < a) down = true;
  }
  if (up && down) return 'mixed';
  if (up) return 'increase';
  if (down) return 'decrease';
  return 'unchanged';
}
