// Parole del tetto di spesa dei modelli (migrazione 0024, scheda D06): rifiuti BUDGET_*, importi in euro come arrivano
// dall'API (solo la forma italiana, mai ricalcolati), barre del mese e del giorno, riga di «Da guardare» in Home e del
// riepilogo di Impostazioni, natura di un cambio per la conferma. Funzioni pure, provate in model-budget-labels.test.ts.
import {
  budgetChangeKind,
  type ModelBudgetChangeKind,
  type ModelBudgetDenyCode,
  type ModelBudgetSummary,
  type ModelBudgetWindowResponse,
  MODEL_CALL_INTERRUPTED_ERROR_CODE,
} from '@iconweave/contracts';

export const BUDGET_HREF = '/impostazioni/modelli/spesa';
/** Sezione «Tetto per agente» della stessa pagina (puntata 86). */
export const AGENT_BUDGET_HREF = '/impostazioni/modelli/spesa#tetto-agenti';

/** Soglia della Home: dall'80% del mese o del giorno la riga compare (la seconda soglia proposta da D06). */
export const BUDGET_WATCH_PERCENT = 80;

/** Perché il tetto nega una chiamata, in parole (dopo «negata perché…»). */
export const BUDGET_DENY_TEXT: Readonly<Record<ModelBudgetDenyCode, string>> = {
  BUDGET_NOT_SET: 'non c’è ancora un tetto di spesa: senza, nessuna chiamata parte',
  BUDGET_CURRENCY_UNSUPPORTED: 'i prezzi della voce non sono in euro né in dollari',
  BUDGET_COST_UNBOUNDED: 'il costo massimo non si può limitare (la strada non accetta un tetto ai token d’uscita)',
  BUDGET_CALL_EXCEEDED: 'il costo massimo della chiamata supera il tetto per chiamata',
  BUDGET_MONTH_EXCEEDED: 'la chiamata farebbe superare il tetto del mese',
  BUDGET_DAY_EXCEEDED: 'la chiamata farebbe superare il tetto del giorno',
  BUDGET_AGENT_MONTH_EXCEEDED: 'la chiamata farebbe superare il tetto del mese dell’agente (o l’agente è fermo)',
};

/** Titoli brevi dei rifiuti del tetto (esiti dei rapporti, blocchi). */
export const BUDGET_DENY_TITLE: Readonly<Record<ModelBudgetDenyCode, string>> = {
  BUDGET_NOT_SET: 'Tetto di spesa non impostato',
  BUDGET_CURRENCY_UNSUPPORTED: 'Valuta dei prezzi non gestita',
  BUDGET_COST_UNBOUNDED: 'Costo non limitabile',
  BUDGET_CALL_EXCEEDED: 'Oltre il tetto per chiamata',
  BUDGET_MONTH_EXCEEDED: 'Tetto del mese raggiunto',
  BUDGET_DAY_EXCEEDED: 'Tetto del giorno raggiunto',
  BUDGET_AGENT_MONTH_EXCEEDED: 'Tetto dell’agente raggiunto',
};

/** Che cosa fare per ciascun rifiuto (sempre verso la pagina della spesa, tranne valuta e costo non limitabile). */
export const BUDGET_DENY_FIX: Readonly<Record<ModelBudgetDenyCode, string>> = {
  BUDGET_NOT_SET: 'Decidi il tetto di spesa: senza, il sistema non fa partire nessuna chiamata a un modello.',
  BUDGET_CURRENCY_UNSUPPORTED: 'Correggi la valuta dei prezzi della voce nel catalogo (euro o dollari).',
  BUDGET_COST_UNBOUNDED: 'Metti a zero il prezzo d’uscita della voce, se l’abbonamento non si paga a consumo, o scegli un’altra strada.',
  BUDGET_CALL_EXCEEDED: 'Alza il tetto per chiamata, se lo ritieni giusto, o scegli un modello meno caro.',
  BUDGET_MONTH_EXCEEDED: 'Aspetta il mese nuovo o alza il tetto del mese: lo decidi solo tu, con un motivo.',
  BUDGET_DAY_EXCEEDED: 'Aspetta domani o alza il tetto del giorno: lo decidi solo tu, con un motivo.',
  BUDGET_AGENT_MONTH_EXCEEDED:
    'Aspetta il mese nuovo, alza il tetto di questo agente o toglilo (resta quello generale): lo decidi solo tu, con un motivo. Gli altri agenti continuano.',
};

const WHOLE = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' });

/**
 * Importo dell'API (stringa decimale, fino a quattro decimali) in forma italiana: «1.234,50 €». Solo forma: il valore
 * resta quello dell'API (i decimali oltre il secondo si mostrano se non sono zeri, mai arrotondati). Illeggibile ⇒ così
 * com'è.
 */
export function eurText(value: string | null): string {
  if (value === null) return '—';
  if (!/^-?\d+(\.\d+)?$/.test(value)) return value;
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const decimals = trimmed.length > 2 ? trimmed : trimmed.padEnd(2, '0');
  return `${negative ? '−' : ''}${WHOLE.format(BigInt(whole))},${decimals} €`;
}

/** Percentuale per la barra: tra 0 e 100 (oltre il tetto la barra è piena e lo dice il testo). */
export const barPercent = (percent: number | null): number => (percent === null ? 0 : Math.max(0, Math.min(100, percent)));

/** Stato di una finestra in parole e tono (mai solo colore: la parola accompagna sempre la barra). */
export function windowState(window: Pick<ModelBudgetWindowResponse, 'percent' | 'blocked' | 'crossedThresholds' | 'limitEur'>): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  if (window.limitEur === null || window.percent === null) return { label: 'Nessun tetto', tone: 'neutral' };
  if (window.blocked) return { label: 'Tetto raggiunto: chiamate a pagamento bloccate', tone: 'danger' };
  const alerts = window.crossedThresholds.filter((threshold) => threshold < 100);
  if (alerts.length > 0) return { label: `Oltre la soglia del ${alerts[alerts.length - 1]}%`, tone: 'warning' };
  return { label: 'Entro le soglie', tone: 'success' };
}

/** Riga di una finestra: «4,75 € su 10,00 € (47%)». */
export function windowLine(window: Pick<ModelBudgetWindowResponse, 'committedEur' | 'limitEur' | 'percent'>): string {
  if (window.limitEur === null || window.percent === null) return `${eurText(window.committedEur)} impegnati, nessun tetto`;
  return `${eurText(window.committedEur)} su ${eurText(window.limitEur)} (${window.percent}%)`;
}

/** Soglie in parole: «50% e 80%, poi il blocco al 100%». */
export function thresholdsText(thresholds: readonly number[]): string {
  if (thresholds.length === 0) return 'nessun avviso prima del blocco al 100%';
  const list = thresholds.map((value) => `${value}%`);
  const joined = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} e ${list[list.length - 1]}`;
  return `${joined}, poi il blocco al 100%`;
}

/** Cambio dichiarato: «0,92 € per un dollaro». */
export const rateText = (rate: string): string => `${rate.replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')} € per un dollaro`;

/** Riga di «Da guardare» in Home: tetto mancante con un modello assegnato, oppure mese o giorno dall'80%. */
export function budgetWatch(budget: ModelBudgetSummary): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  if (!budget.configured) {
    if (budget.agentsWithModel === 0) return null;
    return {
      title: 'Modelli: tetto di spesa da decidere',
      detail:
        budget.agentsWithModel === 1
          ? 'Un agente ha un modello, ma senza tetto nessuna chiamata parte'
          : `${budget.agentsWithModel} agenti hanno un modello, ma senza tetto nessuna chiamata parte`,
      tone: 'warning',
      meta: 'Valori proposti: 120 € al mese, 8 € al giorno, 2 € per chiamata',
    };
  }
  const month = budget.monthPercent ?? 0;
  const day = budget.dayPercent ?? 0;
  if (month < BUDGET_WATCH_PERCENT && day < BUDGET_WATCH_PERCENT) return null;
  const blocked = month >= 100 || day >= 100;
  const parts = [month >= BUDGET_WATCH_PERCENT ? `mese al ${month}%` : null, day >= BUDGET_WATCH_PERCENT ? `giorno al ${day}%` : null].filter(
    (part): part is string => part !== null,
  );
  return {
    title: blocked ? 'Modelli: tetto di spesa raggiunto' : 'Modelli: spesa vicina al tetto',
    detail: `Spesa impegnata: ${parts.join(', ')}`,
    tone: blocked ? 'danger' : 'warning',
    meta: blocked ? 'Le nuove chiamate a pagamento sono bloccate' : 'Oltre il tetto le chiamate si fermano',
  };
}

/** Riga del riepilogo di Impostazioni. */
export function budgetSummaryText(budget: ModelBudgetSummary): string {
  if (!budget.configured) return 'Nessun tetto: nessuna chiamata parte finché non lo decidi';
  return `Mese al ${budget.monthPercent ?? 0}%, giorno al ${budget.dayPercent ?? 0}%`;
}

/** Testo della conferma del salvataggio, secondo la natura del cambio. */
export function budgetConfirmText(
  current: { monthlyLimitEur: string; dailyLimitEur: string; perCallLimitEur: string } | null,
  next: { monthlyLimitEur: string; dailyLimitEur: string; perCallLimitEur: string },
): { kind: ModelBudgetChangeKind | null; title: string; message: string } {
  const kind = budgetChangeKind(current, next);
  const values = `${eurText(next.monthlyLimitEur)} al mese, ${eurText(next.dailyLimitEur)} al giorno, ${eurText(next.perCallLimitEur)} per chiamata`;
  switch (kind) {
    case 'first':
      return { kind, title: 'Decidere il tetto di spesa?', message: `Primo tetto: ${values}. Da adesso le chiamate ai modelli possono partire entro questi limiti.` };
    case 'increase':
      return { kind, title: 'Alzare il tetto di spesa?', message: `È un aumento (allentamento): ${values}. Resta nell'audit con il tuo motivo.` };
    case 'decrease':
      return { kind, title: 'Ridurre il tetto di spesa?', message: `È una riduzione: ${values}. Le chiamate già partite restano sulla loro prenotazione.` };
    case 'mixed':
      return { kind, title: 'Cambiare il tetto di spesa?', message: `Alcuni limiti salgono e altri scendono: ${values}. Resta nell'audit con il tuo motivo.` };
    case 'unchanged':
      return { kind, title: 'Salvare una versione nuova?', message: `I tre tetti restano uguali (${values}); cambiano solo cambio, soglie o motivo.` };
    default:
      return { kind: null, title: 'Salvare il tetto di spesa?', message: 'Controlla gli importi: alcuni non si leggono.' };
  }
}

/** Euro di una chiamata nell'elenco: addebitati se chiusa, prenotati se in corso, altrimenti nulla. */
export function callEurText(call: { status: string; reservedEur: string | null; costEur: string | null; errorCode?: string | null }): string {
  if (call.costEur !== null) return call.errorCode === MODEL_CALL_INTERRUPTED_ERROR_CODE ? `${eurText(call.costEur)} (interrotta)` : eurText(call.costEur);
  if (call.status === 'started' && call.reservedEur !== null) return `${eurText(call.reservedEur)} prenotati`;
  return '—';
}

/**
 * Chiamate interrotte comprese nell'addebitato (puntata 106), in parole: «di cui 2 chiamate interrotte, 0,58 € (tutta la
 * prenotazione)». Null se non ce ne sono. Gli importi come arrivano dall'API, mai ricalcolati.
 */
export function interruptedCallsText(value: { interruptedCalls: number; interruptedEur: string }): string | null {
  if (value.interruptedCalls <= 0) return null;
  const calls = value.interruptedCalls === 1 ? '1 chiamata interrotta' : `${value.interruptedCalls} chiamate interrotte`;
  return `di cui ${calls}, ${eurText(value.interruptedEur)} (tutta la prenotazione)`;
}

/** Euro di una chiamata nella scheda, in parole: prenotazione e addebito sul tetto. */
export function callBudgetLines(call: {
  status: string;
  reservedEur: string | null;
  costEur: string | null;
  budgetVersionId: string | null;
  errorCode?: string | null;
}): {
  reserved: string | null;
  charged: string | null;
} {
  const reserved =
    call.reservedEur === null
      ? call.budgetVersionId === null
        ? null
        : 'Nessuna prenotazione: la chiamata non è partita'
      : `${eurText(call.reservedEur)} (costo massimo possibile, prenotato prima della chiamata)`;
  const charged =
    call.costEur === null
      ? call.status === 'started' && call.reservedEur !== null
        ? 'Non ancora: la chiamata è in corso e conta sul tetto per la prenotazione'
        : null
      : call.status === 'failed' && call.errorCode === MODEL_CALL_INTERRUPTED_ERROR_CODE
        ? `${eurText(call.costEur)} (tutta la prenotazione: la chiamata è stata interrotta e non ripetuta)`
        : `${eurText(call.costEur)} (dai token, o la prenotazione intera se l'esito è incerto)`;
  return { reserved, charged };
}

const MONTH = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Mese dell'API (`AAAA-MM`) in parole: «novembre 2026». Illeggibile ⇒ così com'è. */
export function monthLabelText(label: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(label);
  if (!match) return label;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return label;
  return MONTH.format(new Date(Date.UTC(Number(match[1]), month - 1, 1)));
}

/** Tetto nella verifica preliminare di un rapporto: costo massimo da prenotare e quanto resta, in parole. */
export function preflightBudgetLines(budget: {
  configured: boolean;
  maxCostEur: string | null;
  monthRemainingEur: string | null;
  dayRemainingEur: string | null;
  perCallLimitEur: string | null;
}): { maxCost: string; remaining: string } {
  const maxCost =
    budget.maxCostEur === null
      ? 'Non calcolabile per la voce che verrebbe usata'
      : `${eurText(budget.maxCostEur)} al massimo, prenotati prima della chiamata${budget.perCallLimitEur === null ? '' : ` (tetto per chiamata ${eurText(budget.perCallLimitEur)})`}`;
  if (!budget.configured) return { maxCost, remaining: 'Nessun tetto deciso: nessuna chiamata parte' };
  return { maxCost, remaining: `${eurText(budget.monthRemainingEur)} nel mese, ${eurText(budget.dayRemainingEur)} oggi` };
}
