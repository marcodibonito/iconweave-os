// Organigramma degli agenti (puntata 89): parole, toni e rimandi della pagina «Squadra». Solo presentazione dei dati di
// `GET /agents/overview`: conteggi, spesa e segnali li calcola il server, qui non si ricalcola nulla. Ogni rimando porta a
// una pagina vera con filtri che quella pagina legge davvero (`/compiti?agente=&stato=&attesa=&chiusura=&domande=`, spesa con l'ancora del
// tetto per agente, modello dell'agente, deleghe, battito, rapporti). Nessuna parola di giudizio sulla bravura degli
// agenti: i segnali dicono un fatto e dove guardarlo.
import type {
  AgentOverviewAgentResponse,
  AgentOverviewLinkResponse,
  AgentOverviewSignalValue,
  AgentReportStatus,
  AgentTaskAgentKey,
} from '@iconweave/contracts';
import { AGENT_TASK_AGENT, AGENT_TASK_BASE, agentTaskHref, HEARTBEAT_HREF, skipText, UPDATES_ANCHOR } from './agent-task-labels';
import { agentBudgetLine, agentBudgetState } from './agent-budget-labels';
import { REPORT_STATUS, REPORT_TASKS, reportHref } from './agent-report-labels';
import { delegationInvalidText } from './delegation-codes';
import { DELEGATIONS_HREF } from './delegation-labels';
import { formatDateTime } from './format';
import { AGENT_BUDGET_HREF } from './model-budget-labels';
import type { PillTone } from '../components/ui';

export const TEAM_HREF = '/squadra';
export const AGENTS_HREF = '/impostazioni/agenti';
export const modelHrefOf = (agentKey: string): string => `/impostazioni/modelli/${encodeURIComponent(agentKey)}`;

/** Che cosa fa ciascun agente, in breve (nome del reparto). */
export const AGENT_AREA: Readonly<Record<AgentTaskAgentKey, string>> = {
  ceo: 'Direzione: coordina i reparti',
  cfo: 'Amministrazione',
  cmo: 'Commerciale e marketing',
  cto: 'Sviluppo',
  rnd: 'Ricerca',
};

export const TEAM_NOTE =
  'La squadra vista dall’alto: il CEO coordina, i quattro reparti eseguono. I legami vengono dai sotto-compiti aperti che il CEO ha affidato a un reparto e dalle deleghe che gli hai concesso, mai da altro. La pagina legge e basta: non cambia nulla e non chiama nessun modello.';

/** Elenco dei compiti con i filtri della pagina `/compiti` (gli stessi parametri del suo modulo). */
export function tasksHref(filters: { agente?: string; stato?: string; attesa?: 'true'; chiusura?: 'true'; domande?: 'true' }): string {
  const params = new URLSearchParams();
  if (filters.stato) params.set('stato', filters.stato);
  if (filters.agente) params.set('agente', filters.agente);
  if (filters.attesa) params.set('attesa', filters.attesa);
  if (filters.chiusura) params.set('chiusura', filters.chiusura);
  if (filters.domande) params.set('domande', filters.domande);
  const query = params.toString();
  return query ? `${AGENT_TASK_BASE}?${query}` : AGENT_TASK_BASE;
}

interface SignalText {
  label: string;
  tone: PillTone;
  text: string;
  link: (agentKey: AgentTaskAgentKey) => { href: string; label: string };
}

/** Segnali in parole, nell'ordine dell'API. Un fatto e dove guardarlo, mai un giudizio. */
export const SIGNAL_TEXT: Readonly<Record<AgentOverviewSignalValue, SignalText>> = {
  AGENT_INACTIVE: {
    label: 'Agente disattivato',
    tone: 'neutral',
    text: 'Non è attivo nel registro degli agenti: non riceve compiti nuovi e non chiama modelli.',
    link: () => ({ href: AGENTS_HREF, label: 'Agenti e permessi' }),
  },
  NO_MODEL: {
    label: 'Senza modello',
    tone: 'warning',
    text: 'Non ha un modello assegnato: nessun rapporto né aggiornamento può partire.',
    link: (agentKey) => ({ href: modelHrefOf(agentKey), label: 'Scegli il modello' }),
  },
  BUDGET_STOPPED: {
    label: 'Fermo per il tetto',
    tone: 'danger',
    text: 'Il suo tetto del mese è raggiunto (o è zero): le sue chiamate a pagamento non partono, gli altri agenti continuano.',
    link: () => ({ href: AGENT_BUDGET_HREF, label: 'Tetto per agente' }),
  },
  BUDGET_NEAR: {
    label: 'Vicino al tetto',
    tone: 'warning',
    text: 'Ha impegnato almeno l’80% del suo tetto del mese.',
    link: () => ({ href: AGENT_BUDGET_HREF, label: 'Tetto per agente' }),
  },
  TASKS_BLOCKED: {
    label: 'Compiti bloccati',
    tone: 'danger',
    text: 'Ha compiti che hai segnato come bloccati: aspettano una tua decisione.',
    link: (agentKey) => ({ href: tasksHref({ agente: agentKey, stato: 'blocked' }), label: 'Compiti bloccati' }),
  },
  MESSAGES_WAITING_24H: {
    label: 'Messaggi in attesa da oltre 24 ore',
    tone: 'warning',
    text: 'Un tuo messaggio aspetta la sua risposta da più di un giorno: risponde al prossimo aggiornamento del compito.',
    link: (agentKey) => ({ href: tasksHref({ agente: agentKey, attesa: 'true' }), label: 'Compiti con messaggi in attesa' }),
  },
  PROPOSALS_TO_DECIDE: {
    label: 'Proposte da decidere',
    tone: 'accent',
    text: 'Ci sono compiti proposti dal CEO che aspettano che tu li accetti o li rifiuti.',
    link: () => ({ href: tasksHref({ stato: 'proposed' }), label: 'Compiti proposti' }),
  },
  CLOSURES_TO_DECIDE: {
    label: 'Chiusure da decidere',
    tone: 'accent',
    text: 'Propone di chiudere uno o più compiti: decidi tu se sono finiti o che cosa manca.',
    link: (agentKey) => ({ href: tasksHref({ agente: agentKey, chiusura: 'true' }), label: 'Compiti con una chiusura proposta' }),
  },
  QUESTIONS_TO_ANSWER: {
    label: 'Domande per te',
    tone: 'warning',
    text: 'Ti ha fatto delle domande in uno o più compiti e non hai ancora risposto: finché non rispondi il battito non chiede altri aggiornamenti lì, salvo che modifichi il compito.',
    link: (agentKey) => ({ href: tasksHref({ agente: agentKey, domande: 'true' }), label: 'Compiti con domande' }),
  },
  HEARTBEAT_SKIPPING: {
    label: 'Il battito salta',
    tone: 'warning',
    text: 'Il battito salta alcuni suoi compiti (arresto, tetti di spesa, modello o delega). Il tetto del giorno o del mese si scioglie da solo, gli altri motivi chiedono te.',
    link: () => ({ href: HEARTBEAT_HREF, label: 'Battito' }),
  },
  DELEGATION_SUSPENDED: {
    label: 'Delega sospesa',
    tone: 'warning',
    text: 'Una delega che lo riguarda è sospesa: il CEO non apre compiti con quella delega finché non la riattivi.',
    link: () => ({ href: DELEGATIONS_HREF, label: 'Deleghe' }),
  },
  DELEGATION_EXPIRED: {
    label: 'Delega scaduta',
    tone: 'warning',
    text: 'Una delega che lo riguarda è scaduta: non vale più.',
    link: () => ({ href: DELEGATIONS_HREF, label: 'Deleghe' }),
  },
};

export const signalText = (code: string): SignalText | null => (Object.hasOwn(SIGNAL_TEXT, code) ? SIGNAL_TEXT[code as AgentOverviewSignalValue] : null);

export const agentName = (agentKey: AgentTaskAgentKey): string => AGENT_TASK_AGENT[agentKey];
/** «al CFO», «all’R&D». */
const toAgent = (agentKey: AgentTaskAgentKey): string => (agentKey === 'rnd' ? 'all’R&D' : `al ${agentName(agentKey)}`);
/** «del CFO», «dell’R&D». */
const ofAgent = (agentKey: AgentTaskAgentKey): string => (agentKey === 'rnd' ? 'dell’R&D' : `del ${agentName(agentKey)}`);

/** «Nessun segnale» o il numero dei segnali, per la riga di testa della scheda. */
export function signalsSummary(signals: readonly string[]): { label: string; tone: PillTone } {
  if (signals.length === 0) return { label: 'Niente da guardare', tone: 'success' };
  return { label: signals.length === 1 ? '1 cosa da guardare' : `${signals.length} cose da guardare`, tone: 'warning' };
}

/** Modello in una riga: «Etichetta (principale), riserva: Etichetta», oppure null senza modello. */
export function modelText(model: AgentOverviewAgentResponse['model']): string | null {
  if (!model) return null;
  const primary = `${model.primary.label}${model.primary.active ? '' : ' (voce disattivata)'}`;
  if (!model.fallback) return `${primary}, senza riserva`;
  return `${primary}, riserva ${model.fallback.label}${model.fallback.active ? '' : ' (voce disattivata)'}`;
}

/** Spesa del mese in parole: la stessa riga e lo stesso stato della pagina della spesa. */
export function budgetText(budget: AgentOverviewAgentResponse['budget']): { line: string; state: { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } } {
  return { line: agentBudgetLine(budget), state: agentBudgetState(budget) };
}

/** «1 compito», «3 compiti». */
export const tasksCount = (n: number): string => (n === 1 ? '1 compito' : `${n} compiti`);

/** Numeri della scheda, ciascuno col suo rimando alla pagina dei compiti filtrata. */
export function agentFigures(agent: AgentOverviewAgentResponse): { label: string; value: number; href: string }[] {
  const key = agent.agentKey;
  const byStatus = agent.tasks.byStatus;
  return [
    { label: 'Aperti', value: byStatus.open, href: tasksHref({ agente: key, stato: 'open' }) },
    { label: 'In corso', value: byStatus.in_progress, href: tasksHref({ agente: key, stato: 'in_progress' }) },
    { label: 'Bloccati', value: byStatus.blocked, href: tasksHref({ agente: key, stato: 'blocked' }) },
    { label: 'Proposti', value: byStatus.proposed, href: tasksHref({ agente: key, stato: 'proposed' }) },
    { label: 'Messaggi in attesa', value: agent.messages.waiting, href: tasksHref({ agente: key, attesa: 'true' }) },
  ];
}

/** Sotto-compiti in parole: per il CEO quanti ne ha affidati e a chi, per un reparto quanti ne ha ricevuti. */
export function subtasksText(agent: AgentOverviewAgentResponse): string | null {
  if (agent.role === 'coordinator') {
    const parts = (Object.entries(agent.subtasks.openChildrenByAgent) as [AgentTaskAgentKey, number][])
      .filter(([, n]) => n > 0)
      .map(([key, n]) => `${n} ${toAgent(key)}`);
    if (parts.length === 0) return null;
    return `Sotto-compiti aperti affidati: ${parts.join(', ')}.`;
  }
  const n = agent.subtasks.openAsChild;
  if (n === 0) return null;
  return n === 1 ? 'Ha 1 sotto-compito aperto ricevuto da un altro compito.' : `Ha ${n} sotto-compiti aperti ricevuti da altri compiti.`;
}

/** Legame tra il CEO e un reparto: «2 sotto-compiti aperti» e la delega, se una in regola lo copre. */
export function linkText(link: AgentOverviewLinkResponse): { count: string; delegation: string | null } {
  const count = link.openSubtasks === 0 ? 'Nessun sotto-compito aperto' : link.openSubtasks === 1 ? '1 sotto-compito aperto' : `${link.openSubtasks} sotto-compiti aperti`;
  return { count, delegation: link.coveredByDelegation ? 'Coperto da una delega in regola' : null };
}

/** Messaggi in attesa in parole, con il più vecchio. */
export function messagesText(messages: AgentOverviewAgentResponse['messages']): string | null {
  if (messages.waiting === 0) return null;
  const head = messages.waiting === 1 ? '1 tuo messaggio aspetta una risposta' : `${messages.waiting} tuoi messaggi aspettano una risposta`;
  return messages.oldestWaitingAt ? `${head} (il più vecchio dal ${formatDateTime(messages.oldestWaitingAt)}).` : `${head}.`;
}

/** Deleghe che riguardano l'agente, in parole. */
export function delegationLines(agent: AgentOverviewAgentResponse): string[] {
  return agent.delegations.map((delegation) => {
    const who = delegation.role === 'delegate' ? 'Delega al CEO' : 'Il CEO può affidargli compiti con una delega';
    const state = delegation.invalid === null ? 'in regola' : delegationInvalidText(delegation.invalid).label.toLowerCase();
    return `${who}: ${state}, scade il ${formatDateTime(delegation.expiresAt)}.`;
  });
}

/** Salti del battito in corso, in parole («Tetto dell’agente raggiunto: 2»). */
export function skipsText(skips: AgentOverviewAgentResponse['heartbeatSkips']): string | null {
  if (skips.total === 0) return null;
  return `Il battito salta ${tasksCount(skips.total)}: ${skips.byCode.map((skip) => `${skipText(skip.code).label} (${skip.count})`).join(', ')}.`;
}

const reportStatusLabel = (status: string): string =>
  Object.hasOwn(REPORT_STATUS, status) ? REPORT_STATUS[status as AgentReportStatus].label.toLowerCase() : status;
const reportTaskTitle = (taskKey: string): string =>
  Object.hasOwn(REPORT_TASKS, taskKey) ? REPORT_TASKS[taskKey as keyof typeof REPORT_TASKS].title : taskKey;

/** Ultima attività: rapporto e aggiornamento di compito, con il rimando. */
export function lastActivity(agent: AgentOverviewAgentResponse): { label: string; text: string; href: string }[] {
  const items: { label: string; text: string; href: string }[] = [];
  if (agent.lastReport) {
    const report = agent.lastReport;
    items.push({
      label: 'Ultimo rapporto',
      text: `${reportTaskTitle(report.taskKey)}, ${reportStatusLabel(report.status)}, chiesto il ${formatDateTime(report.requestedAt)}`,
      href: reportHref(report.id),
    });
  }
  if (agent.lastTaskUpdate) {
    const update = agent.lastTaskUpdate;
    items.push({
      label: 'Ultimo aggiornamento di un compito',
      text: `${reportStatusLabel(update.status)}, chiesto il ${formatDateTime(update.requestedAt)}`,
      href: update.agentTaskId ? `${agentTaskHref(update.agentTaskId)}#${UPDATES_ANCHOR}` : reportHref(update.id),
    });
  }
  return items;
}

/** Rimandi fissi della scheda: compiti dell'agente, modello, spesa. */
export function agentLinks(agentKey: AgentTaskAgentKey): { href: string; label: string }[] {
  return [
    { href: tasksHref({ agente: agentKey }), label: `Compiti ${ofAgent(agentKey)}` },
    { href: modelHrefOf(agentKey), label: 'Modello' },
    { href: AGENT_BUDGET_HREF, label: 'Spesa' },
  ];
}
