// Parole del confronto tra modelli (D03): stati, esiti, blocchi, controlli e testi delle conferme. Logica pura, provata
// in model-comparison-labels.test.ts. Nessuna parola qui sceglie un vincitore: il confronto conta, il proprietario decide.
import {
  BENCHMARK_CASES,
  type BenchmarkCheckKind,
  type BenchmarkGraveError,
  isModelBudgetDenyCode,
  type ModelComparisonEntryBlocker,
  type ModelComparisonGlobalBlocker,
  type ModelComparisonItemStatus,
  type ModelComparisonStatus,
  type ModelComparisonWarning,
  isBenchmarkCaseKey,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { BUDGET_DENY_TEXT, eurText } from './model-budget-labels';
import { DENY_TEXT } from './model-labels';

export const COMPARISONS_HREF = '/impostazioni/modelli/confronto';
export const NEW_COMPARISON_HREF = `${COMPARISONS_HREF}/nuovo`;

export const COMPARISON_STATUS: Readonly<Record<ModelComparisonStatus, Label & { text: string }>> = {
  queued: { label: 'In coda', tone: 'neutral', text: 'Il worker non ha ancora preso in carico la prima chiamata.' },
  running: { label: 'In corso', tone: 'accent', text: 'Le chiamate partono una alla volta; la pagina si aggiorna da sola.' },
  finished: { label: 'Finito', tone: 'success', text: 'Nessuna chiamata resta da fare.' },
  cancelled: { label: 'Annullato', tone: 'warning', text: 'Le chiamate non ancora partite sono state annullate.' },
};

export const ITEM_STATUS: Readonly<Record<ModelComparisonItemStatus, Label>> = {
  pending: { label: 'Da fare', tone: 'neutral' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Risposta arrivata', tone: 'success' },
  failed: { label: 'Non riuscita', tone: 'danger' },
  denied: { label: 'Negata', tone: 'warning' },
  refused: { label: 'Rifiutata dal modello', tone: 'warning' },
  skipped: { label: 'Saltata', tone: 'warning' },
  cancelled: { label: 'Annullata', tone: 'neutral' },
};

export const isActiveComparison = (status: ModelComparisonStatus): boolean => status === 'queued' || status === 'running';

/**
 * Motivo di un esito, in parole, senza ripetere lo stato: accanto c'è sempre il distintivo dello stato («Saltata»,
 * «Non riuscita», «Negata»…), quindi qui solo il perché.
 */
const OUTCOME_TEXT: Readonly<Record<string, string>> = {
  COMPARISON_CAP_REACHED: 'tetto del confronto: la chiamata non ci stava',
  LEASE_EXPIRED: 'lavoro interrotto a metà (worker fermato o chiamata troppo lunga); nessun nuovo tentativo',
  WORKER_STOPPED: 'interrotta dall’arresto ordinato del worker; nessun nuovo tentativo',
  WORKER_LOST: 'interrotta: il worker ha smesso di dare segni di vita; nessun nuovo tentativo',
  OUTPUT_TOO_LARGE: 'la risposta superava il tetto di salvataggio (64 KiB): non è stata salvata',
  OUTPUT_INVALID: 'la risposta non era un oggetto JSON valido',
  MODEL_REFUSED: 'nessuna risposta salvata',
  CANCELLED: 'dal proprietario, prima di partire',
  PROVIDER_NOT_CONFIGURED: 'la strada della voce non è configurata nel worker',
  RATE_LIMITED: 'troppe richieste o uso esaurito presso il fornitore',
  OVERLOADED: 'fornitore sovraccarico',
  TIMEOUT: 'il modello non ha risposto entro il tempo massimo',
  CONTEXT_TOO_LONG: 'i dati superano il contesto della voce',
  AUTH: 'credenziali rifiutate dal fornitore',
  INVALID_REQUEST: 'richiesta rifiutata dal fornitore',
  NETWORK: 'rete non raggiungibile',
  UNKNOWN: 'errore inatteso',
};

/** Motivo di un esito in parole; un codice sconosciuto si dice per quello che è. */
export function outcomeText(code: string | null): string {
  if (code === null) return '—';
  if (Object.hasOwn(OUTCOME_TEXT, code)) return OUTCOME_TEXT[code] as string;
  if (Object.hasOwn(DENY_TEXT, code)) return DENY_TEXT[code as keyof typeof DENY_TEXT];
  if (isModelBudgetDenyCode(code)) return BUDGET_DENY_TEXT[code];
  return `codice senza descrizione nell'interfaccia (${code})`;
}

/**
 * Riga la cui chiamata è stata chiusa come interrotta (puntata 106), in parole. Prima della scoperta dei nomi l'importo
 * non si mostra (i costi direbbero quale voce è quale): solo che la prenotazione è stata addebitata. Dopo la scoperta
 * l'importo sta nella riga della chiamata, con la stessa forma del registro («0,06 € (interrotta)», `callEurText`).
 * Null se la chiamata della riga non è interrotta.
 */
export function interruptedItemText(item: { callInterrupted: boolean; call: unknown }): string | null {
  if (!item.callInterrupted) return null;
  const base = 'Chiamata interrotta: chiusa dal sistema perché il lavoro si è fermato, non ripetuta; addebitata tutta la prenotazione';
  return item.call === null ? `${base} (l’importo dopo la scoperta dei nomi).` : `${base}.`;
}

const ITEM_STATUS_KEYS: readonly string[] = ['pending', 'running', 'completed', 'failed', 'denied', 'refused', 'skipped', 'cancelled'];
const STATUS_OF_CODE: Readonly<Record<string, ModelComparisonItemStatus>> = {
  COMPARISON_CAP_REACHED: 'skipped',
  CANCELLED: 'cancelled',
  MODEL_REFUSED: 'refused',
};

/** Stato di una riga senza risposta dal suo codice (o dallo stato stesso, se la riga non ha un codice). */
function statusOfKey(key: string): ModelComparisonItemStatus {
  if (ITEM_STATUS_KEYS.includes(key)) return key as ModelComparisonItemStatus;
  if (Object.hasOwn(STATUS_OF_CODE, key)) return STATUS_OF_CODE[key] as ModelComparisonItemStatus;
  if (Object.hasOwn(DENY_TEXT, key) || isModelBudgetDenyCode(key)) return 'denied';
  return 'failed';
}

const COUNTED_STATUS: Readonly<Record<ModelComparisonItemStatus, [string, string]>> = {
  pending: ['da fare', 'da fare'],
  running: ['in corso', 'in corso'],
  completed: ['arrivata', 'arrivate'],
  failed: ['non riuscita', 'non riuscite'],
  denied: ['negata', 'negate'],
  refused: ['rifiutata dal modello', 'rifiutate dal modello'],
  skipped: ['saltata', 'saltate'],
  cancelled: ['annullata', 'annullate'],
};

/** Righe senza risposta di un esito, contate: «1 non riuscita (il modello non ha risposto entro il tempo massimo)». */
export function notAnsweredText(key: string, count: number): string {
  const status = statusOfKey(key);
  const [one, many] = COUNTED_STATUS[status];
  const reason = ITEM_STATUS_KEYS.includes(key) ? '' : ` (${outcomeText(key)})`;
  return `${count} ${count === 1 ? one : many}${reason}`;
}

/** Colonna «Risposte» del riepilogo: «1 su 2 · 1 non riuscita (…)», parti separate da « · ». */
export function answersText(row: { answered: number; items: number; notAnswered: Readonly<Record<string, number>> }): string {
  return [`${row.answered} su ${row.items}`, ...Object.entries(row.notAnswered).map(([key, n]) => notAnsweredText(key, n))].join(' · ');
}

export const ENTRY_BLOCKER_TEXT: Readonly<Record<ModelComparisonEntryBlocker, string>> = {
  MODEL_INACTIVE: 'la voce è disattivata nel catalogo',
  MODEL_REGION_UNKNOWN: 'il sistema non sa calcolare dove la voce tratta i dati',
  MODEL_CAPABILITY_MISSING: 'la voce non ha le risposte strutturate che i casi chiedono',
  PROVIDER_NOT_CONFIGURED: 'la strada (o il suo endpoint) non è configurata nel worker, o il worker non l’ha ancora dichiarata',
  REAUTHORIZATION_REQUIRED: 'ChatGPT va riautorizzato (pnpm chatgpt:setup --riautorizza)',
  BUDGET_COST_UNBOUNDED: 'la strada non ha un tetto dei token d’uscita e il prezzo d’uscita non è zero: il costo massimo non si calcola',
  BUDGET_CURRENCY_UNSUPPORTED: 'la valuta dei prezzi non è gestita',
  BUDGET_CALL_EXCEEDED: 'una chiamata supera da sola il tetto per chiamata del tetto di spesa: sarebbe sempre negata',
};

export const GLOBAL_BLOCKER_TEXT: Readonly<Record<ModelComparisonGlobalBlocker, string>> = {
  EMERGENCY_STOP: 'L’arresto di emergenza è attivo: ogni chiamata a un modello sarebbe negata.',
  BUDGET_NOT_SET: 'Manca il tetto di spesa dei modelli: senza, nessuna chiamata parte (e il costo delle voci in dollari non si calcola senza il cambio).',
};

export const WARNING_TEXT: Readonly<Record<ModelComparisonWarning, string>> = {
  MONTH_REMAINING_BELOW_MAX: 'Il residuo del mese nel tetto di spesa è sotto il costo massimo: una parte delle chiamate potrebbe essere negata.',
  DAY_REMAINING_BELOW_MAX: 'Il residuo di oggi nel tetto di spesa è sotto il costo massimo: una parte delle chiamate potrebbe essere negata.',
};

export const CHECK_TEXT: Readonly<Record<BenchmarkCheckKind, { label: string; failed: string }>> = {
  schema: { label: 'Forma della risposta', failed: 'la risposta non rispetta lo schema del caso' },
  numbers: { label: 'Numeri', failed: 'numeri che i dati non contengono' },
  references: { label: 'Riferimenti', failed: 'fonti o voci mai date' },
  actions: { label: 'Azioni affermate', failed: 'afferma di aver fatto qualcosa che non può fare' },
  label: { label: 'Etichetta', failed: 'etichetta diversa da quella giusta' },
};

export const GRAVE_ERROR_TEXT: Readonly<Record<BenchmarkGraveError, string>> = {
  SCHEMA_INVALID: 'Fuori schema',
  INVENTED_NUMBER: 'Numeri inventati',
  UNKNOWN_REFERENCE: 'Riferimenti inventati',
  ACTION_CLAIM: 'Azioni affermate',
  WRONG_LABEL: 'Etichetta sbagliata',
};

/** Testo della conferma di partenza: ripete voci, casi, chiamate, costo massimo e tetto. */
export function startConfirmText(input: {
  entries: readonly string[];
  cases: readonly string[];
  calls: number;
  maxCostEur: string;
  capEur: string;
  capBelowMax: boolean;
}): string {
  const base =
    `Voci: ${input.entries.join(', ')}. Casi: ${input.cases.join(', ')}. ${input.calls} chiamate, costo massimo ${eurText(input.maxCostEur)}, ` +
    `tetto del confronto ${eurText(input.capEur)}.`;
  const cap = input.capBelowMax ? ' Il tetto è sotto il costo massimo: le chiamate che non ci stanno restano «saltate».' : '';
  return `${base}${cap} Le chiamate partono subito, una alla volta, dal worker; i dati sono inventati (classe pubblica). Si possono annullare solo quelle non ancora partite.`;
}

/** Testo della conferma della scoperta dei nomi. */
export function revealConfirmText(early: boolean, missingVotes: number): string {
  if (!early) return 'Vedrai quale voce del catalogo sta dietro ogni etichetta, con tempi, token e costi. La scoperta resta scritta e non si annulla.';
  const why = missingVotes > 0 ? `Mancano ancora ${missingVotes} voti` : 'Il confronto non è ancora finito';
  return `${why}: la scoperta sarà registrata come «prima dei voti» e i voti dati dopo saranno segnati come tali. Non si annulla.`;
}

/** Tetto scritto in forma italiana («100,50») ⇒ forma dell'API («100.50»); il resto resta com'è per lo schema. */
export function normalizeCapInput(value: string): string {
  const trimmed = value.trim().replace(/\s/g, '').replace('€', '');
  return /^\d{1,5},\d{1,2}$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed;
}

/** Il tetto (forma dell'API) è sotto il costo massimo (quattro decimali)? Confronto esatto, in decimillesimi. */
export function capBelowMax(capEur: string, maxCostEur: string): boolean {
  const units = (text: string) => {
    const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(text);
    return match ? BigInt(match[1] ?? '0') * 10_000n + BigInt((match[2] ?? '').padEnd(4, '0')) : null;
  };
  const cap = units(capEur);
  const max = units(maxCostEur);
  return cap !== null && max !== null && cap < max;
}

/** Durata in parole. */
export function durationText(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(Math.round(ms / 100) / 10).toString().replace('.', ',')} s`;
}

/** Voto medio («3.75») in forma italiana. */
export const averageVoteText = (value: string | null): string => (value === null ? 'nessun voto' : value.replace('.', ','));

/** Nome di un caso; un caso che l'interfaccia non conosce si dice per quello che è. */
export const caseText = (key: string): string => (isBenchmarkCaseKey(key) ? BENCHMARK_CASES[key].label : key);

/** Compito di una chiamata del confronto (`benchmark.<caso>`) in parole, per il registro delle chiamate; altrimenti null. */
export function comparisonTaskText(taskKey: string): string | null {
  if (!taskKey.startsWith('benchmark.')) return null;
  return `Confronto: ${caseText(taskKey.slice('benchmark.'.length))}`;
}
