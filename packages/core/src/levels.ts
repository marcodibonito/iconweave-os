/**
 * Livelli di rischio (baseline, sezione 11):
 * L0 autonomo, L1 delegato, L2 consenso esplicito sul payload, L3 riservato all'umano (mai eseguito da agenti).
 */
export const RISK_LEVELS = Object.freeze(['L0', 'L1', 'L2', 'L3'] as const);
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Livelli che una capability può concedere: L3 non è mai concedibile. */
export const GRANTABLE_LEVELS = Object.freeze(['L0', 'L1', 'L2'] as const);
export type GrantableLevel = (typeof GRANTABLE_LEVELS)[number];

export const isRiskLevel = (value: unknown): value is RiskLevel =>
  typeof value === 'string' && (RISK_LEVELS as readonly string[]).includes(value);

/** Negativo se `a` è meno rischioso di `b`, zero se uguali, positivo se più rischioso. */
export const compareLevels = (a: RiskLevel, b: RiskLevel): number => RISK_LEVELS.indexOf(a) - RISK_LEVELS.indexOf(b);

/** Il più rischioso dei due. */
export const maxLevel = (a: RiskLevel, b: RiskLevel): RiskLevel => (compareLevels(a, b) >= 0 ? a : b);
