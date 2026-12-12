import {
  AGENT_BUDGET_AGENT_KEY_VALUES,
  agentBudgetAboveGeneral,
  agentBudgetChangeKind,
  type AgentBudgetAgentKeyValue,
  type AgentBudgetRowResponse,
  type AgentBudgetsResponse,
} from '@iconweave/contracts';
import { eurText } from './model-budget-labels';

// Tetto di spesa mensile per agente (puntata 86): parole, stati e testi della conferma. Solo forma: importi,
// percentuali e blocchi arrivano dall'API (calcolati in decimillesimi esatti), qui non si ricalcolano.

export const AGENT_BUDGET_ANCHOR = 'tetto-agenti';

/** Nomi degli agenti nella sezione (stessi del resto dell'interfaccia). */
export const AGENT_BUDGET_AGENT_NAME: Readonly<Record<AgentBudgetAgentKeyValue, string>> = {
  ceo: 'CEO',
  cfo: 'CFO',
  cmo: 'CMO',
  cto: 'CTO',
  rnd: 'R&D',
};

/** «del CEO», «dell’R&D»: il nome con la preposizione, per le frasi. */
export const agentBudgetAgentOf = (key: string): string => (key === 'rnd' ? 'dell’R&D' : `del ${agentBudgetAgentName(key)}`);

export const agentBudgetAgentName = (key: string): string =>
  Object.hasOwn(AGENT_BUDGET_AGENT_NAME, key) ? AGENT_BUDGET_AGENT_NAME[key as AgentBudgetAgentKeyValue] : key;

/** Soglia della Home e della barra: dall'80% del tetto dell'agente. */
export const AGENT_BUDGET_WATCH_PERCENT = 80;

export const AGENT_BUDGET_NO_LIMIT_TEXT = 'Nessun tetto proprio: vale quello generale';

export const AGENT_BUDGET_NOTE =
  'Il tetto di un agente vale per il mese di Roma e si somma a quello generale: una chiamata deve stare in entrambi. ' +
  'Non allarga mai il tetto generale. Con 0 l’agente è fermo (nessuna chiamata, nemmeno ai modelli gratuiti); senza un tetto ' +
  'proprio vale solo quello generale. Quando un agente arriva al suo tetto le sue chiamate si fermano, gli altri continuano.';

/** Esiti del salvataggio (`?esito=`), solo valori noti. */
export const AGENT_BUDGET_OUTCOMES = {
  'tetto-agente-salvato': { tone: 'success', text: 'Tetto dell’agente salvato.' },
  'tetto-agente-in-conflitto': {
    tone: 'error',
    text: 'Il tetto di questo agente era cambiato nel frattempo (un’altra scheda o un altro salvataggio): la pagina mostra quello in vigore adesso. Ricontrolla e salva di nuovo.',
  },
} as const;
export type AgentBudgetOutcome = keyof typeof AGENT_BUDGET_OUTCOMES;
export const isAgentBudgetOutcome = (value: unknown): value is AgentBudgetOutcome =>
  typeof value === 'string' && Object.hasOwn(AGENT_BUDGET_OUTCOMES, value);

/** Stato di un agente in parole e tono (la parola accompagna sempre la barra). */
export function agentBudgetState(row: Pick<AgentBudgetRowResponse, 'limitEur' | 'percent' | 'blocked' | 'crossedThresholds'>): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  if (row.limitEur === null) return { label: 'Nessun tetto proprio', tone: 'neutral' };
  if (row.blocked && row.percent === null) return { label: 'Fermo: tetto zero', tone: 'danger' };
  if (row.blocked) return { label: 'Tetto raggiunto: chiamate ferme', tone: 'danger' };
  if (row.crossedThresholds.some((threshold) => threshold >= AGENT_BUDGET_WATCH_PERCENT)) return { label: `Oltre l’${AGENT_BUDGET_WATCH_PERCENT}%`, tone: 'warning' };
  return { label: 'Entro il tetto', tone: 'success' };
}

/** Riga dell'agente: «4,75 € su 10,00 € (47%)», oppure l'impegnato senza tetto. */
export function agentBudgetLine(row: Pick<AgentBudgetRowResponse, 'committedEur' | 'limitEur' | 'percent'>): string {
  if (row.limitEur === null) return `${eurText(row.committedEur)} impegnati`;
  if (row.percent === null) return `${eurText(row.committedEur)} impegnati, tetto 0 €`;
  return `${eurText(row.committedEur)} su ${eurText(row.limitEur)} (${row.percent}%)`;
}

/** Avviso non bloccante: il tetto scritto supera quello generale del mese (che vale comunque). */
export function aboveGeneralWarning(agentLimitEur: string | null, generalLimitEur: string | null): string | null {
  if (!agentBudgetAboveGeneral(agentLimitEur, generalLimitEur)) return null;
  return `Il tetto dell’agente supera quello generale del mese (${eurText(generalLimitEur)}): vale comunque il generale, quindi l’agente non potrà spendere oltre.`;
}

/** Testo della conferma: dice se il tetto sale, scende, resta, nasce o si toglie. Valore illeggibile ⇒ null. */
export function agentBudgetConfirmText(agentKey: string, current: string | null, next: string | null, generalLimitEur: string | null): string | null {
  const kind = agentBudgetChangeKind(current, next);
  if (kind === null) return null;
  const name = agentBudgetAgentName(agentKey);
  const of = agentBudgetAgentOf(agentKey);
  const what: Record<NonNullable<typeof kind>, string> = {
    first: `Dai ${agentKey === 'rnd' ? 'all’R&D' : `al ${name}`} un tetto proprio di ${eurText(next)} al mese.`,
    removed: `Togli il tetto proprio ${of} (era ${eurText(current)}): resta solo quello generale.`,
    increase: `Alzi il tetto ${of} da ${eurText(current)} a ${eurText(next)} al mese: è un allentamento.`,
    decrease: `Abbassi il tetto ${of} da ${eurText(current)} a ${eurText(next)} al mese.`,
    unchanged: `Il tetto ${of} resta ${eurText(next)} al mese (cambia solo il motivo).`,
    none: `${agentKey === 'rnd' ? 'L’R&D' : `Il ${name}`} resta senza tetto proprio (cambia solo il motivo).`,
  };
  const zero = next !== null && /^0+(\.0+)?$/.test(next.trim()) ? ` Con 0 ${agentKey === 'rnd' ? 'l’R&D' : `il ${name}`} si ferma: nessuna sua chiamata parte.` : '';
  const above = aboveGeneralWarning(next, generalLimitEur);
  return `${what[kind]}${zero}${above ? ` ${above}` : ''} Confermi?`;
}

/** «al 50%», «all’80%», «all’11%», «all’1%»: l'articolo davanti a un numero che si legge con la vocale. */
function percentArticle(percent: number): string {
  // si legge con la vocale: uno, undici, otto, ottanta…, ottocento…
  const vowel = percent === 1 || percent === 11 || String(percent).startsWith('8');
  return `${vowel ? 'all’' : 'al '}${percent}%`;
}

/** Riga di «Da guardare» in Home: agenti dall'80% del loro tetto o fermi. Nessuno ⇒ null. */
export function agentBudgetWatch(state: { agents: readonly (Pick<AgentBudgetRowResponse, 'limitEur' | 'percent' | 'blocked'> & { agentKey: string })[] }): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  const watched = state.agents.filter((row) => row.limitEur !== null && (row.blocked || (row.percent ?? 0) >= AGENT_BUDGET_WATCH_PERCENT));
  if (watched.length === 0) return null;
  const blocked = watched.filter((row) => row.blocked);
  const parts = watched.map((row) =>
    row.blocked ? `${agentBudgetAgentName(row.agentKey)} fermo` : `${agentBudgetAgentName(row.agentKey)} ${percentArticle(row.percent ?? 0)}`,
  );
  const many = watched.length > 1;
  const manyBlocked = blocked.length > 1;
  return {
    title: blocked.length > 0
      ? (manyBlocked ? 'Modelli: alcuni agenti hanno raggiunto il loro tetto' : 'Modelli: un agente ha raggiunto il suo tetto')
      : (many ? 'Modelli: alcuni agenti vicini al loro tetto' : 'Modelli: un agente vicino al suo tetto'),
    detail: parts.join(', '),
    tone: blocked.length > 0 ? 'danger' : 'warning',
    meta: blocked.length > 0
      ? (manyBlocked ? 'Le loro chiamate a pagamento sono ferme, gli altri agenti continuano' : 'Le sue chiamate a pagamento sono ferme, gli altri agenti continuano')
      : (many ? 'Al tetto le loro chiamate si fermano' : 'Al tetto le sue chiamate si fermano'),
  };
}

/** Riga del riepilogo di Impostazioni: quanti agenti hanno un tetto proprio, quanti sono fermi. Nessuno ⇒ null. */
export function agentBudgetSummaryText(state: { agents: readonly Pick<AgentBudgetRowResponse, 'limitEur' | 'blocked'>[] }): string | null {
  const withLimit = state.agents.filter((row) => row.limitEur !== null);
  if (withLimit.length === 0) return null;
  const blocked = withLimit.filter((row) => row.blocked).length;
  const head = withLimit.length === 1 ? 'Un agente con un tetto proprio' : `${withLimit.length} agenti con un tetto proprio`;
  return blocked === 0 ? head : `${head}, ${blocked === 1 ? 'uno fermo' : `${blocked} fermi`}`;
}

/** Ordine fisso degli agenti nella tabella. */
export const AGENT_BUDGET_ORDER: readonly AgentBudgetAgentKeyValue[] = AGENT_BUDGET_AGENT_KEY_VALUES;
