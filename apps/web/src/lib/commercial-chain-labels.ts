// Parole della catena commerciale (puntata 82): passi, stati, motivi d'arresto, ostacoli e avvisi dell'anteprima, esiti
// della catena e rimandi che risolvono ciascun motivo. Logica pura, provata in commercial-chain-labels.test.ts: un codice
// dei contratti senza parole fa fallire la prova. I numeri arrivano dall'API e non si ricalcolano qui; il testo dei modelli
// non passa mai da queste funzioni.
import {
  type CommercialChainBlocker,
  type CommercialChainEventKind,
  type CommercialChainListItem,
  type CommercialChainPreviewResponse,
  type CommercialChainPreviewStep,
  type CommercialChainQualificationSkip,
  type CommercialChainStatus,
  type CommercialChainStep,
  type CommercialChainStepState,
  type CommercialChainStopCode,
  type CommercialChainWarning,
  COMMERCIAL_CHAIN_PROPOSAL_STEP,
  COMMERCIAL_CHAIN_STOP_CODES,
} from '@iconweave/contracts';
import { reportHref } from './agent-report-labels';
import type { Label } from './crm-labels';
import { countLabel } from './format';
import { MARGIN_REASON_TEXT } from './margin-labels';
import { agentBudgetAgentName } from './agent-budget-labels';
import { AGENT_BUDGET_HREF, BUDGET_HREF, eurText } from './model-budget-labels';
import { denyText } from './model-labels';
import { INTERNAL_COST_HREF } from './offer-review-labels';
import { SENDS_NOTHING_NOTE } from './commercial-chain-forms';
import { proposalSendHref } from './outbound-email-labels';

export const CHAINS_HREF = '/crm/catene';
export const CHAIN_ANCHOR = 'catena';
export const opportunityChainHref = (opportunityId: string): string => `/crm/trattative/${encodeURIComponent(opportunityId)}#${CHAIN_ANCHOR}`;

export interface ChainLink {
  href: string;
  label: string;
}

const CATALOG: ChainLink = { href: '/crm/listino', label: 'Listino' };
const BUDGET: ChainLink = { href: BUDGET_HREF, label: 'Spesa dei modelli' };
const INTERNAL_COST: ChainLink = { href: INTERNAL_COST_HREF, label: 'Costo interno' };
const MODEL_CATALOG: ChainLink = { href: '/impostazioni/modelli/catalogo', label: 'Catalogo dei modelli' };
const EMERGENCY: ChainLink = { href: '/impostazioni', label: 'Arresto di emergenza' };
const RESUME: ChainLink = { href: '/impostazioni/ripresa', label: 'Ripresa' };
const KIND_MISSING: ChainLink = { href: '/crm/listino?tipo=missing', label: 'Voci senza tipo' };
const VAT_MISSING: ChainLink = { href: '/crm/listino?iva=missing', label: 'Voci senza IVA' };

/** Chi fa ogni passo e come si chiama. La versione la scrive il codice, non un agente. */
export const CHAIN_STEP: Readonly<Record<CommercialChainStep, { title: string; who: string; agentKey: string | null }>> = {
  'cmo.lead_qualification': { title: 'Qualificazione del lead', who: 'CMO', agentKey: 'cmo' },
  'cmo.offer_draft': { title: 'Bozza d’offerta', who: 'CMO', agentKey: 'cmo' },
  proposal_version: { title: 'Versione dell’offerta in bozza', who: 'il sistema, dal listino', agentKey: null },
  'cto.offer_estimate': { title: 'Stima delle giornate', who: 'CTO', agentKey: 'cto' },
  'cfo.offer_review': { title: 'Parere sull’offerta', who: 'CFO', agentKey: 'cfo' },
  'ceo.offer_assessment': { title: 'Valutazione dell’offerta', who: 'CEO', agentKey: 'ceo' },
};

export const stepTitle = (step: CommercialChainStep): string => `${CHAIN_STEP[step].title} (${CHAIN_STEP[step].who})`;
const modelLink = (agentKey: string): ChainLink => ({ href: `/impostazioni/modelli/${encodeURIComponent(agentKey)}`, label: `Modello del ${agentKey.toUpperCase()}` });

export const CHAIN_STATUS: Readonly<Record<CommercialChainStatus, Label & { text: string }>> = {
  running: { label: 'In corso', tone: 'accent', text: 'I passi partono uno dopo l’altro, ciascuno quando il precedente è finito.' },
  ready_for_consent: {
    label: 'Pronta per il consenso',
    tone: 'success',
    text: 'Tutti i passi sono fatti e la versione è in bozza. Nulla è partito verso il cliente: l’invio lo prepari tu.',
  },
  stopped: { label: 'Ferma', tone: 'danger', text: 'La catena si è fermata: il motivo è qui sotto. Non riparte da sola.' },
  cancelled: { label: 'Annullata', tone: 'neutral', text: 'L’hai annullata tu: i passi non partiti non partiranno.' },
};

export const STEP_STATE: Readonly<Record<CommercialChainStepState, Label>> = {
  pending: { label: 'Da fare', tone: 'neutral' },
  queued: { label: 'In coda', tone: 'medium' },
  running: { label: 'In preparazione', tone: 'accent' },
  completed: { label: 'Fatto', tone: 'success' },
  failed: { label: 'Non riuscito', tone: 'danger' },
  denied: { label: 'Negato', tone: 'danger' },
  not_reached: { label: 'Non raggiunto', tone: 'neutral' },
};

export const EVENT_KIND: Readonly<Record<CommercialChainEventKind, string>> = {
  started: 'Catena avviata',
  step_queued: 'Passo accodato',
  proposal_created: 'Versione creata in bozza',
  ready_for_consent: 'Pronta per il consenso',
  stopped: 'Catena ferma',
  cancelled: 'Catena annullata',
};

export const QUALIFICATION_SKIP: Readonly<Record<CommercialChainQualificationSkip, string>> = {
  NO_LEAD: 'La qualificazione del lead non c’è: la trattativa non viene da un lead.',
  ALREADY_QUALIFIED: 'La qualificazione del lead non c’è: il lead ha già una qualificazione completata con i controlli superati, la catena usa quella.',
};

export interface ChainReason {
  title: string;
  text: string;
  /** Che cosa fare, in parole. */
  todo: string;
  links: ChainLink[];
}

/** Ostacoli dell'avvio: con uno qualsiasi il pulsante resta spento. I passi danno i rimandi ai modelli. */
export function blockerReason(
  code: CommercialChainBlocker,
  preview: Pick<CommercialChainPreviewResponse, 'steps' | 'runningChainId'> & Partial<Pick<CommercialChainPreviewResponse, 'agentsOverBudget'>>,
): ChainReason {
  const deniedSteps = preview.steps.filter((step) => step.allowed === false || (step.denyCode !== null && step.step !== COMMERCIAL_CHAIN_PROPOSAL_STEP));
  switch (code) {
    case 'OPPORTUNITY_CLOSED':
      return { title: 'Trattativa chiusa', text: 'La trattativa è vinta o persa: la catena non serve più.', todo: 'Niente da fare.', links: [] };
    case 'CHAIN_RUNNING':
      return {
        title: 'Catena già in corso',
        text: 'Per questa trattativa c’è già una catena in corso.',
        todo: 'Aspetta che finisca, oppure annullala qui sotto.',
        links: [{ href: `#${CHAIN_ANCHOR}-in-corso`, label: 'Catena in corso' }],
      };
    case 'EMERGENCY_STOP':
      return { title: 'Arresto di emergenza attivo', text: 'Con l’arresto attivo nessun agente lavora.', todo: 'Riprendi quando è il momento.', links: [EMERGENCY] };
    case 'BUDGET_NOT_SET':
      return { title: 'Nessun tetto di spesa', text: 'Senza un tetto di spesa dei modelli nessuna chiamata parte.', todo: 'Fissa il tetto di spesa.', links: [BUDGET] };
    case 'STEP_MODEL_DENIED':
      return {
        title: 'Un passo non ha un modello ammesso',
        text: deniedSteps.length > 0 ? deniedSteps.map((step) => `${stepTitle(step.step)}: ${denyText(step.denyCode)}.`).join(' ') : 'Un passo non ha un modello ammesso.',
        todo: 'Assegna all’agente un modello che tratti i dati riservati in Europa o sui nostri server, o una forzatura.',
        links: [...new Set(deniedSteps.map((step) => step.agentKey).filter((key): key is string => key !== null))].map(modelLink),
      };
    case 'STEP_COST_UNKNOWN':
      return {
        title: 'Costo massimo non calcolabile',
        text: 'Per un passo il costo massimo non si calcola (una strada senza tetto d’uscita, o una valuta senza cambio).',
        todo: 'Controlla le voci dei modelli e il cambio nel tetto di spesa.',
        links: [MODEL_CATALOG, BUDGET],
      };
    case 'INTERNAL_COST_NOT_SET':
      return {
        title: 'Costo giornaliero interno non dichiarato',
        text: 'Senza il costo giornaliero il margine non si calcola e il parere del CFO non parte.',
        todo: 'Dichiara il costo giornaliero.',
        links: [INTERNAL_COST],
      };
    case 'CATALOG_EMPTY':
      return { title: 'Listino vuoto', text: 'Nessuna voce attiva del listino nella valuta della trattativa: il CMO non ha da dove scegliere.', todo: 'Aggiungi le voci al listino.', links: [CATALOG] };
    case 'REPORT_PENDING':
      return {
        title: 'Un rapporto è già in corso',
        text: 'Uno dei rapporti dei passi è già in coda o in preparazione per questa trattativa o per il suo lead.',
        todo: 'Aspetta che finisca: la pagina si aggiorna da sola.',
        links: [{ href: '/rapporti', label: 'Rapporti' }],
      };
    case 'BUDGET_AGENT_MONTH_EXCEEDED': {
      const names = (preview.agentsOverBudget ?? []).map(agentBudgetAgentName);
      return {
        title: 'Tetto di un agente insufficiente',
        text:
          names.length > 0
            ? `Il costo massimo dei passi di ${names.join(', ')} non sta nel residuo del tetto del mese di quell’agente (o il suo tetto è zero): la catena si fermerebbe a quel passo.`
            : 'Il costo massimo dei passi di un agente non sta nel residuo del suo tetto del mese: la catena si fermerebbe a quel passo.',
        todo: 'Aspetta il mese nuovo, oppure alza o togli il tetto di quell’agente (resta quello generale).',
        links: [{ href: AGENT_BUDGET_HREF, label: 'Tetto per agente' }],
      };
    }
  }
}

export function warningReason(code: CommercialChainWarning): ChainReason {
  switch (code) {
    case 'CATALOG_ITEMS_INCOMPLETE':
      return {
        title: 'Voci del listino incomplete',
        text: 'Alcune voci attive del listino non hanno il tipo (prodotto o lavoro) o l’aliquota IVA: se la bozza le usa, la catena si ferma prima della versione o del margine.',
        todo: 'Completa le voci prima di partire.',
        links: [KIND_MISSING, VAT_MISSING],
      };
    case 'TOTAL_OVER_MONTH_REMAINING':
      return {
        title: 'Oltre il residuo del mese',
        text: 'Il costo massimo supera quanto resta nel tetto di spesa del mese: un passo potrebbe essere negato.',
        todo: 'Guarda la spesa dei modelli.',
        links: [BUDGET],
      };
    case 'TOTAL_OVER_DAY_REMAINING':
      return {
        title: 'Oltre il residuo di oggi',
        text: 'Il costo massimo supera quanto resta nel tetto di spesa di oggi: un passo potrebbe essere negato.',
        todo: 'Guarda la spesa dei modelli, o parti domani.',
        links: [BUDGET],
      };
  }
}

/** Il dettaglio d'arresto in parole: un codice di margine, di modello, del tetto o di un errore del rapporto. */
export function stopDetailText(detail: string | null): string | null {
  if (detail === null) return null;
  if (Object.hasOwn(MARGIN_REASON_TEXT, detail)) return MARGIN_REASON_TEXT[detail as keyof typeof MARGIN_REASON_TEXT].title;
  const known: Readonly<Record<string, string>> = {
    NO_LEAD: 'la trattativa non ha più un lead',
    AGENT_REPORT_PENDING: 'un rapporto dello stesso compito era già in corso',
    AGENT_REPORT_SUBJECT_CLOSED: 'la trattativa si è chiusa',
    AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE: 'il margine non si calcolava',
    DATA_INVALID: 'le righe non rispettavano le regole di importi, IVA o listino',
    ITEMS_INACTIVE: 'la bozza usa voci non più attive nel listino',
    ITEMS_WITHOUT_VAT: 'la bozza usa voci senza aliquota IVA',
    CHECKS_FAILED: 'i controlli sulla bozza hanno trovato errori gravi',
    CHECKS_MISSING: 'mancavano i controlli sulla bozza',
    NOT_COMPLETED: 'la bozza non era completata',
  };
  if (Object.hasOwn(known, detail)) return known[detail] ?? null;
  const deny = denyText(detail);
  return deny.startsWith('codice senza descrizione') ? `codice ${detail}` : deny;
}

/** Titolo di ogni motivo d'arresto (una prova lo chiede per tutti i codici dei contratti). */
export const STOP_TITLE: Readonly<Record<CommercialChainStopCode, string>> = {
  STEP_DENIED: 'Passo negato',
  STEP_FAILED: 'Passo non riuscito',
  STEP_INTERRUPTED: 'Passo interrotto',
  CHECKS_FAILED: 'Controlli non superati',
  DRAFT_NOT_USABLE: 'Bozza non utilizzabile',
  PROPOSAL_INVALID: 'Versione non scritta',
  MARGIN_NOT_AVAILABLE: 'Margine non calcolabile',
  OPPORTUNITY_CLOSED: 'Trattativa chiusa',
  EMERGENCY_STOP: 'Arresto di emergenza',
  CHAIN_BUDGET_REACHED: 'Tetto della catena raggiunto',
  STEP_NOT_STARTABLE: 'Passo non avviabile',
  ADVANCE_FAILED: 'Avanzamento non riuscito',
};

/** Il motivo d'arresto in parole, con che cosa fare e i rimandi giusti per il codice. */
export function stopReason(chain: Pick<CommercialChainListItem, 'stopCode' | 'stopDetail' | 'currentStep' | 'steps' | 'opportunityId'>): ChainReason | null {
  if (chain.stopCode === null) return null;
  const step = chain.currentStep;
  const reportId = chain.steps.find((item) => item.step === step)?.reportId ?? null;
  const report: ChainLink[] = reportId ? [{ href: reportHref(reportId), label: 'Rapporto del passo' }] : [];
  const agentKey = CHAIN_STEP[step].agentKey;
  const model = agentKey ? [modelLink(agentKey)] : [];
  const detail = stopDetailText(chain.stopDetail);
  const at = `Al passo «${stepTitle(step)}»`;
  const withDetail = (text: string) => (detail ? `${text} (${detail}).` : `${text}.`);
  const again = 'Quando è risolto, avvia una nuova catena: quella ferma non riparte.';
  switch (chain.stopCode as CommercialChainStopCode) {
    case 'STEP_DENIED':
      return { title: STOP_TITLE.STEP_DENIED, text: withDetail(`${at} il rapporto è stato negato`), todo: `Guarda il motivo nel rapporto e il modello dell’agente. ${again}`, links: [...report, ...model, BUDGET] };
    case 'STEP_FAILED':
      return { title: STOP_TITLE.STEP_FAILED, text: withDetail(`${at} il rapporto non è riuscito`), todo: `Il sistema non riprova da solo. ${again}`, links: [...report, ...model] };
    case 'STEP_INTERRUPTED':
      return { title: STOP_TITLE.STEP_INTERRUPTED, text: withDetail(`${at} il rapporto si è interrotto (worker fermato o perso, presa in carico scaduta)`), todo: `Non si riprende da solo. ${again}`, links: [...report, RESUME] };
    case 'CHECKS_FAILED':
      return { title: STOP_TITLE.CHECKS_FAILED, text: `${at} i controlli sulla risposta hanno trovato errori gravi: la catena non usa una risposta così.`, todo: `Leggi il rapporto, poi chiedi di nuovo il passo a mano o una nuova catena.`, links: report };
    case 'DRAFT_NOT_USABLE':
      return { title: STOP_TITLE.DRAFT_NOT_USABLE, text: withDetail('La bozza del CMO non si può usare per la versione'), todo: `Completa le voci nel listino, poi avvia una nuova catena.`, links: [...report, CATALOG, KIND_MISSING, VAT_MISSING] };
    case 'PROPOSAL_INVALID':
      return { title: STOP_TITLE.PROPOSAL_INVALID, text: withDetail('La versione dell’offerta non si è potuta scrivere'), todo: `Controlla le voci del listino. ${again}`, links: [CATALOG] };
    case 'MARGIN_NOT_AVAILABLE':
      return {
        title: STOP_TITLE.MARGIN_NOT_AVAILABLE,
        text: withDetail('Il margine della versione non si calcola, quindi CFO e CEO non hanno i numeri'),
        todo: `Dichiara il costo interno o completa il tipo delle voci. La versione in bozza resta: puoi chiedere i passi a mano. ${again}`,
        links: [INTERNAL_COST, KIND_MISSING],
      };
    case 'OPPORTUNITY_CLOSED':
      return { title: STOP_TITLE.OPPORTUNITY_CLOSED, text: 'La trattativa si è chiusa (vinta o persa) mentre la catena lavorava.', todo: 'Niente da fare.', links: [] };
    case 'EMERGENCY_STOP':
      return { title: STOP_TITLE.EMERGENCY_STOP, text: 'L’arresto di emergenza era attivo: il passo non è partito.', todo: `Dopo la ripresa, ${again.charAt(0).toLowerCase()}${again.slice(1)}`, links: [EMERGENCY] };
    case 'CHAIN_BUDGET_REACHED':
      return {
        title: STOP_TITLE.CHAIN_BUDGET_REACHED,
        text: `${at} il costo massimo non stava nel residuo del tetto che hai scritto.`,
        todo: 'Avvia una nuova catena con un tetto più alto, oppure chiedi i passi mancanti a mano.',
        links: report,
      };
    case 'STEP_NOT_STARTABLE':
      return { title: STOP_TITLE.STEP_NOT_STARTABLE, text: withDetail(`${at} il rapporto non poteva partire`), todo: `Controlla il modello dell’agente e il tetto di spesa. ${again}`, links: [...model, BUDGET] };
    case 'ADVANCE_FAILED':
      return {
        title: STOP_TITLE.ADVANCE_FAILED,
        text: `Dopo il passo «${stepTitle(step)}» il sistema non è riuscito a preparare il successivo, per un errore interno: il rapporto del passo resta valido.`,
        todo: 'Non dipende dalle tue impostazioni. Riprova con una nuova catena; se si ripete, guarda i log del worker.',
        links: report,
      };
  }
}

/** Il codice di un esito della storia: un motivo d'arresto col suo titolo, altrimenti il dettaglio in parole. */
export function eventCodeText(code: string): string {
  if ((COMMERCIAL_CHAIN_STOP_CODES as readonly string[]).includes(code)) return STOP_TITLE[code as CommercialChainStopCode];
  return stopDetailText(code) ?? code;
}

/** Nella riga chiusa della scheda: lo stato in breve. */
export function chainShortStatus(chain: Pick<CommercialChainListItem, 'status' | 'currentStep' | 'proposalVersion'>): string {
  if (chain.status === 'running') return `In corso: ${CHAIN_STEP[chain.currentStep].title.toLowerCase()}`;
  if (chain.status === 'ready_for_consent') return chain.proposalVersion !== null ? `Pronta: versione ${chain.proposalVersion} in bozza` : 'Pronta per il consenso';
  return CHAIN_STATUS[chain.status].label;
}

/** Per la catena pronta: dove si prepara l'invio, con la nota sulla validità. */
export function readyLink(chain: Pick<CommercialChainListItem, 'status' | 'opportunityId' | 'proposalId' | 'proposalVersion'>): ChainLink | null {
  if (chain.status !== 'ready_for_consent' || chain.proposalId === null) return null;
  return { href: proposalSendHref(chain.opportunityId, chain.proposalId), label: `Prepara l’invio della versione ${chain.proposalVersion ?? ''}`.trim() };
}

export const VALIDITY_NOTE =
  'La versione nasce senza «valida fino al»: email e PDF partono senza la riga della validità. Se vuoi una scadenza, crea una versione nuova con la data prima di inviare (stima, parere e valutazione diranno che riguardano la versione precedente).';

export { SENDS_NOTHING_NOTE };

export const CANCEL_NOTE = 'Un passo già partito arriva in fondo (e costa); quelli non partiti non partono più.';

/** I passi dell'anteprima in righe per la conferma: chi, che cosa, costo massimo. */
export function previewStepLines(steps: readonly CommercialChainPreviewStep[]): string[] {
  return steps.map((step, index) => {
    const cost = step.step === COMMERCIAL_CHAIN_PROPOSAL_STEP ? 'nessun costo' : `al più ${eurText(step.maxCostEur)}`;
    return `${index + 1}. ${stepTitle(step.step)}: ${cost}`;
  });
}

export function cancelConfirmText(chain: Pick<CommercialChainListItem, 'currentStep' | 'steps'>): string {
  const running = chain.steps.some((step) => step.step === chain.currentStep && (step.state === 'running' || step.state === 'queued'));
  return running
    ? `Il passo «${stepTitle(chain.currentStep)}» è già in coda o in preparazione: se è già partito arriva in fondo e costa. I passi successivi non partono più.`
    : CANCEL_NOTE;
}

// ——— Esiti nell'indirizzo della trattativa (`?esito=`) ———

export const CHAIN_OUTCOMES = {
  'catena-avviata': { tone: 'success', text: 'Catena avviata: il primo passo è in coda. La pagina si aggiorna da sola.' },
  'catena-costo-cambiato': {
    tone: 'error',
    text: 'Il costo massimo è cambiato dall’anteprima (prezzi, modelli, cambio o passi diversi): la catena non è partita. Ricontrolla l’anteprima qui sotto e conferma di nuovo.',
  },
  'catena-in-corso': { tone: 'info', text: 'Per questa trattativa c’era già una catena in corso: eccola qui sotto.' },
  'catena-annullata': { tone: 'success', text: 'Catena annullata. Un passo già partito arriva in fondo; gli altri non partono.' },
  'catena-gia-finita': { tone: 'info', text: 'La catena era già finita: non c’era nulla da annullare.' },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export type ChainOutcomeKey = keyof typeof CHAIN_OUTCOMES;

export function chainOutcome(value: string | string[] | undefined): (typeof CHAIN_OUTCOMES)[ChainOutcomeKey] | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(CHAIN_OUTCOMES, key) ? CHAIN_OUTCOMES[key as ChainOutcomeKey] : null;
}

// ——— Home ———

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Quante catene per stato legge la Home (le più recenti): bastano per i 7 giorni. */
export const CHAIN_WATCH_LIMIT = 50;

/**
 * Riga di «Da guardare»: catene pronte per il consenso o ferme negli ultimi 7 giorni (dalla fine). Null se non ce n'è.
 * Le pronte vogliono che tu prepari l'invio; le ferme che tu guardi il motivo.
 */
export function chainWatch(
  ready: readonly Pick<CommercialChainListItem, 'finishedAt' | 'opportunityId'>[],
  stopped: readonly Pick<CommercialChainListItem, 'finishedAt' | 'opportunityId'>[],
  now: Date,
): { detail: string; href: string; tone: 'warning' | 'danger'; hint: string } | null {
  const recent = (items: readonly Pick<CommercialChainListItem, 'finishedAt' | 'opportunityId'>[]) =>
    items.filter((item) => item.finishedAt !== null && now.getTime() - Date.parse(item.finishedAt) <= WEEK_MS);
  const r = recent(ready);
  const s = recent(stopped);
  if (r.length + s.length === 0) return null;
  const parts = [
    r.length > 0 ? countLabel(r.length, 'catena pronta per il consenso', 'catene pronte per il consenso') : null,
    s.length > 0 ? countLabel(s.length, 'catena ferma', 'catene ferme') : null,
  ].filter((part): part is string => part !== null);
  const only = r.length + s.length === 1 ? (r[0] ?? s[0]) : undefined;
  const href = only ? opportunityChainHref(only.opportunityId) : r.length > 0 && s.length === 0 ? `${CHAINS_HREF}?stato=ready_for_consent` : s.length > 0 && r.length === 0 ? `${CHAINS_HREF}?stato=stopped` : CHAINS_HREF;
  return {
    detail: `${parts.join(', ')} negli ultimi 7 giorni`,
    href,
    tone: s.length > 0 ? 'danger' : 'warning',
    hint: r.length > 0 ? 'Nulla è partito verso il cliente: l’invio lo prepari tu' : 'Il motivo e che cosa fare sono nella trattativa',
  };
}
