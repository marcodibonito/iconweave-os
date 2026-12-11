import { COMPARISON_CAP_MAX_EUR, COMPARISON_CAP_PATTERN } from './comparison-rules.js';
import { EUR_SCALE, parseEurAmount } from './budget-rules.js';

// Tetto della catena commerciale (puntata 82): regole pure in decimillesimi di euro, interi esatti. Il costo massimo di
// ogni passo si controlla PRIMA di accodarlo contro il residuo della catena (addebitato più prenotato delle chiamate dei
// suoi rapporti); lo stesso conto lo rifà il database, sotto il lock della porta dei modelli, nei trigger
// `commercial_chain_events_guard` (all'accodamento) e `model_calls_chain_cap_guard` (a ogni chiamata).

/** Tetto della catena in decimillesimi di euro, oppure null se fuori regola (zero, oltre 10 000 €, forma sbagliata). */
export function parseChainCap(text: string): bigint | null {
  const trimmed = text.trim();
  if (!COMPARISON_CAP_PATTERN.test(trimmed)) return null;
  const units = parseEurAmount(trimmed);
  if (units <= 0n || units > COMPARISON_CAP_MAX_EUR * EUR_SCALE) return null;
  return units;
}

/** Vero se il passo, al suo costo massimo, sta nel residuo: impegnato più costo massimo non oltre il tetto. */
export function chainStepFits(input: { capEur: bigint; committedEur: bigint; stepMaxEur: bigint }): boolean {
  if (input.capEur <= 0n || input.committedEur < 0n || input.stepMaxEur < 0n) throw new Error('Importi non validi');
  return input.committedEur + input.stepMaxEur <= input.capEur;
}

/** Residuo del tetto (mai negativo). */
export function chainRemaining(capEur: bigint, committedEur: bigint): bigint {
  return capEur > committedEur ? capEur - committedEur : 0n;
}
