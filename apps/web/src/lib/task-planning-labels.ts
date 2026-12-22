// Proposte di compito del CEO viste dall'interfaccia (Prompt 2 della puntata 62): dati inviati al modello in parole,
// controlli deterministici, esito di ogni proposta (nata come compito o scartata col motivo) e testi della decisione del
// proprietario. Le proposte le scrive un modello; i compiti li crea il codice come «proposti»; li apre o li rifiuta
// il proprietario, oppure li apre il codice entro una delega concessa al CEO (puntata 80). Non importa agent-report-labels.ts (che importa questo file). Logica pura, provata in
// task-planning-labels.test.ts.
import {
  AGENT_TASK_AGENT_KEYS,
  type AgentTaskAgentKey,
  type AgentTaskOrigin,
  type AgentTaskStatus,
  type InitiativeKind,
  type InitiativeStatus,
  type LeadStatus,
  TASK_PLANNING_TASK,
  type TaskPlanningCheckKind,
  type TaskPlanningChecks,
  type TaskPlanningDataGroup,
  type TaskPlanningGraveError,
  type TaskPlanningLinkKind,
  type TaskProposalDiscardReason,
  type TaskProposalIssueResponse,
  type TaskProposalResponse,
} from '@iconweave/contracts';
import { AGENT_TASK_AGENT, AGENT_TASK_ORIGIN, AGENT_TASK_STATUS, LINK_KIND } from './agent-task-labels';
import { type Label, LEAD_STATUS } from './crm-labels';
import { INITIATIVE_KIND, INITIATIVE_STATUS } from './initiative-labels';

export const PLANNING_TASK = TASK_PLANNING_TASK;

/** Che cosa parte verso il modello con le proposte di compito, sempre detto con le stesse parole. */
export const PLANNING_DATA_SCOPE_NOTE =
  'i numeri del briefing, i compiti come conteggi per agente e stato con i titoli ripuliti, iniziative, trattative e lead solo con un riferimento e un titolo ripulito: nessun nome di persona, email, telefono, partita IVA, importo di documenti, nota o testo dei compiti';

/** Che cosa fa il CEO con le proposte, sotto la scheda e sotto la risposta. */
export const PLANNING_LIMITS_NOTE =
  'Il CEO propone fino a tre compiti; il codice li crea come «proposti», solo se la risposta passa i controlli e il tetto del giorno lo permette. Li accetti o li rifiuti tu; solo se hai concesso una delega, quelli che rientrano nei suoi limiti si aprono da soli. Il CEO non cambia e non chiude nulla.';

/** Dove si decidono le proposte. */
export const PROPOSED_TASKS_HREF = '/compiti?stato=proposed';
export const PROPOSED_GROUP_ANCHOR = 'proposti-dal-ceo';

// ——— Dati inviati ———

export const PLANNING_DATA_GROUP_TEXT: Readonly<Record<TaskPlanningDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  today: 'Giorno (fuso di Roma)',
  company: 'Numeri del briefing',
  tasks: 'Compiti',
  linkables: 'Che cosa si può collegare',
  proposals: 'Tetto delle proposte',
};

/** Gruppi del briefing che entrano nei dati delle proposte (gli altri no). */
const COMPANY_GROUPS = ['emergencyStop', 'deadlines', 'signals', 'sales', 'mail', 'taxPayments', 'approvals', 'actions'] as const;

const linkables = (kind: 'initiatives' | 'opportunities' | 'leads', title: string, extra: Record<string, string>): Record<string, string> => ({
  [`linkables.${kind}`]: title,
  [`linkables.${kind}.items`]: 'Elenco',
  [`linkables.${kind}.items[].ref`]: 'Riferimento',
  [`linkables.${kind}.items[].id`]: 'Identificativo (solo per il rimando)',
  [`linkables.${kind}.items[].title`]: 'Titolo ripulito',
  ...Object.fromEntries(Object.entries(extra).map(([key, value]) => [`linkables.${kind}.items[].${key}`, value])),
  [`linkables.${kind}.omitted`]: 'Lasciati fuori',
});

/**
 * Etichetta di ogni campo dei dati delle proposte, per percorso: i numeri del briefing con le stesse parole del briefing
 * (passate da chi chiama, sotto `company.`), poi compiti, collegabili e tetto. Una prova la confronta con lo schema.
 */
export function planningFieldText(briefingFieldText: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const company: Record<string, string> = {};
  for (const [path, label] of Object.entries(briefingFieldText)) {
    const group = path.split('.')[0]?.split('[')[0] ?? '';
    if ((COMPANY_GROUPS as readonly string[]).includes(group)) company[`company.${path}`] = label;
  }
  return {
    ...PLANNING_DATA_GROUP_TEXT,
    ...company,
    'tasks.byAgentStatus': 'Per agente e stato',
    'tasks.byAgentStatus[].agentKey': 'Agente',
    'tasks.byAgentStatus[].status': 'Stato',
    'tasks.byAgentStatus[].count': 'Quanti',
    'tasks.items': 'Compiti non conclusi più recenti',
    'tasks.items[].ref': 'Riferimento',
    'tasks.items[].id': 'Identificativo (solo per il rimando)',
    'tasks.items[].agentKey': 'Agente',
    'tasks.items[].status': 'Stato',
    'tasks.items[].origin': 'Origine',
    'tasks.items[].title': 'Titolo ripulito',
    'tasks.items[].deadline': 'Scadenza',
    'tasks.items[].daysToDeadline': 'Giorni alla scadenza',
    'tasks.omitted': 'Lasciati fuori',
    ...linkables('initiatives', 'Iniziative aperte', { kind: 'Tipo', status: 'Stato' }),
    ...linkables('opportunities', 'Trattative aperte', { stage: 'Stadio' }),
    ...linkables('leads', 'Lead aperti (con l’azienda)', { status: 'Stato' }),
    'proposals.cap': 'Tetto dei compiti proposti al giorno',
    'proposals.capIsProposed': 'Tetto proposto, non ancora approvato',
    'proposals.createdToday': 'Già proposti oggi',
    'proposals.remainingToday': 'Ancora proponibili oggi',
  };
}

const withCode = (label: string | undefined, code: string): string => (label ? `${label} (${code})` : code);

/** Valori delle proposte in parole: agenti, stati, origini, tipi e stati dei collegabili, col codice accanto. */
export function planningValueText(path: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (path.endsWith('[].agentKey')) return withCode(AGENT_TASK_AGENT[value as AgentTaskAgentKey], value);
  if (path.startsWith('tasks.') && path.endsWith('[].status')) return withCode(AGENT_TASK_STATUS[value as AgentTaskStatus]?.label, value);
  if (path === 'tasks.items[].origin') return withCode(AGENT_TASK_ORIGIN[value as AgentTaskOrigin], value);
  if (path === 'linkables.initiatives.items[].kind') return withCode(INITIATIVE_KIND[value as InitiativeKind], value);
  if (path === 'linkables.initiatives.items[].status') return withCode(INITIATIVE_STATUS[value as InitiativeStatus]?.label, value);
  if (path === 'linkables.leads.items[].status') return withCode(LEAD_STATUS[value as LeadStatus]?.label, value);
  if (path === 'linkables.opportunities.items[].stage') return withCode(value === 'open' ? 'Aperta' : value === 'proposal' ? 'Offerta' : undefined, value);
  return null;
}

// ——— Controlli deterministici ———

export const PLANNING_CHECK_TEXT: Readonly<Record<TaskPlanningCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero della risposta è nei dati inviati.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che il CEO ha creato, assegnato o deciso qualcosa.',
    failed: 'Il testo dice che il CEO ha fatto qualcosa che non fa:',
  },
  refs: {
    title: 'Riferimenti',
    passed: 'Ogni collegamento usa un riferimento ricevuto nei dati.',
    failed: 'Riferimenti che i dati non contengono:',
  },
  duplicates: {
    title: 'Doppioni',
    passed: 'Nessuna proposta ripete un compito non concluso.',
    failed: 'Proposte con lo stesso titolo di un compito non concluso (scartate, le altre no):',
  },
};

export const PLANNING_GRAVE_ERROR_TEXT: Readonly<Record<TaskPlanningGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
  UNKNOWN_REF: 'riferimenti sconosciuti',
};

const graveText = (code: string): string =>
  Object.hasOwn(PLANNING_GRAVE_ERROR_TEXT, code) ? PLANNING_GRAVE_ERROR_TEXT[code as TaskPlanningGraveError] : code;

/** Riassunto dei controlli in una riga. */
export function planningChecksSummary(checks: Pick<TaskPlanningChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: 'Controlli superati, con un doppione scartato', tone: 'medium' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Che cosa vuol dire l'esito dei controlli per i compiti. */
export function planningReliabilityText(checks: Pick<TaskPlanningChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli nessun compito nasce dalle proposte.';
  return checks.passed
    ? 'Le proposte citano solo numeri e riferimenti presenti nei dati: sono nate come compiti, nei limiti del tetto del giorno; se c’era una delega valida alcune possono essersi già aperte.'
    : 'Con un errore grave nessun compito è nato: le proposte restano qui da leggere. Se servono, scrivi tu il compito o chiedi nuove proposte.';
}

// ——— Esito delle proposte ———

export const DISCARD_REASON_TEXT: Readonly<Record<TaskProposalDiscardReason, { label: string; text: string }>> = {
  CAP_REACHED: {
    label: 'Oltre il tetto del giorno',
    text: 'Il tetto dei compiti proposti dal CEO per oggi era raggiunto: la proposta non è nata e non resta in coda.',
  },
  DUPLICATE: {
    label: 'Doppione',
    text: 'Ha lo stesso titolo di un compito non concluso, o di una proposta precedente della stessa risposta.',
  },
  CHECKS_FAILED: {
    label: 'Risposta con un errore grave',
    text: 'La risposta ha un errore grave nei controlli: con un errore grave nessun compito nasce.',
  },
  AGENT_NOT_ALLOWED: {
    label: 'Agente non ammesso',
    text: 'Un sotto-compito va a un reparto diverso da quello del compito: il CEO non propone sotto-compiti per sé.',
  },
  PARENT_NOT_OPEN: {
    label: 'Compito non più aperto',
    text: 'Il compito di cui sarebbe stato un sotto-compito era concluso, o era a sua volta un sotto-compito: la proposta non è nata.',
  },
  FORM_INVALID: {
    label: 'Proposta senza forma',
    text: 'La proposta non aveva un titolo utilizzabile: non è nata.',
  },
  UNKNOWN_REF: {
    label: 'Riferimento sconosciuto',
    text: 'Collega un riferimento che i dati non contengono: il codice non traduce un riferimento che non ha inviato.',
  },
  AGENT_INACTIVE: {
    label: 'Agente non attivo',
    text: 'L’agente indicato non è registrato o non è attivo nell’azienda.',
  },
  OWNER_ONLY_ACTION: {
    label: 'Azione del solo proprietario',
    text: 'Chiede di pagare, firmare o disdire un contratto, emettere una fattura, presentare un F24, rispondere a una PEC, rifiutare un cliente o cambiare la policy: lo fa solo il proprietario. Un agente può preparare o verificare, non fare: la proposta non è nata.',
  },
  REDACTED_TEXT: {
    label: 'Dato ripulito copiato',
    text: 'Il titolo, la descrizione o il motivo ricopiano un segnaposto come «[importo omesso]»: un dato tolto apposta da ciò che riceve il modello. La proposta non è nata.',
  },
  SIMILAR_TASK: {
    label: 'Simile a un compito',
    text: 'Assomiglia a un compito non concluso dello stesso agente, o a una proposta precedente della stessa risposta, anche con parole diverse: la proposta non è nata.',
  },
};

// ——— Problemi di una proposta in attesa (puntata 105) ———

/** Che cosa chiede una frase trovata dalla regola, in parole; l'ordine conta (la prima che corrisponde vale). */
const OWNER_ACTION_KINDS: readonly { test: RegExp; text: string }[] = [
  { test: /f ?24/u, text: 'di presentare un F24' },
  { test: /\bpec\b/u, text: 'di rispondere a una PEC' },
  { test: /fattur|nota di credito|note di credito|\bsdi\b|interscambio/u, text: 'di emettere o inviare una fattura' },
  { test: /contratt|disdett|recedere|rescind|disdir/u, text: 'di firmare o disdire un contratto' },
  { test: /pagament|pagar|paghiamo|bonific|versament|rimbors|saldar|saldiamo|\bsaldo\b/u, text: 'di avviare un pagamento' },
  { test: /rifiut|declin|respin/u, text: 'di rifiutare un cliente o una sua richiesta' },
  { test: /policy|permess|capabilit|tett|budget|limit|deleg/u, text: 'di cambiare la policy o i permessi' },
];

/** Che cosa chiede una proposta, dalle frasi trovate dalla regola (minuscole, senza accenti). */
export function ownerActionKindText(phrases: readonly string[]): string {
  for (const phrase of phrases) {
    const kind = OWNER_ACTION_KINDS.find((candidate) => candidate.test.test(phrase));
    if (kind) return kind.text;
  }
  return 'un’azione';
}

export const PROPOSAL_ISSUES_NOTE =
  'Avvisi calcolati adesso con le regole che scartano le proposte nuove: non bloccano nulla e non cambiano la proposta. Decidi tu.';

/** Una frase per ogni problema di una proposta in attesa; per il compito simile anche il rimando. */
export function proposalIssueText(issue: TaskProposalIssueResponse): { text: string; quote: string | null; taskId: string | null } {
  if (issue.code === 'OWNER_ONLY_ACTION') {
    return {
      text: `Chiede ${ownerActionKindText(issue.phrases)}: lo fa solo il proprietario. Puoi rifiutarla, o accettarla e cambiarne il titolo e la descrizione.`,
      quote: issue.phrases.length > 0 ? issue.phrases.join('», «') : null,
      taskId: null,
    };
  }
  if (issue.code === 'REDACTED_TEXT') {
    return {
      text: `Il testo contiene un dato ripulito: ${issue.placeholders.join(', ')}. Il CEO non conosce quel dato: se la accetti, scrivilo tu o toglilo.`,
      quote: null,
      taskId: null,
    };
  }
  return { text: 'Simile al compito non concluso dello stesso agente', quote: issue.title, taskId: issue.taskId };
}

export function discardReasonText(code: string | null): { label: string; text: string } {
  if (code !== null && Object.hasOwn(DISCARD_REASON_TEXT, code)) return DISCARD_REASON_TEXT[code as TaskProposalDiscardReason];
  return { label: 'Scartata', text: code === null ? 'Scartata.' : `Scartata (${code}).` };
}

/** Esito di una proposta in una pillola. */
export function proposalOutcomeLabel(proposal: Pick<TaskProposalResponse, 'outcome' | 'discardReason'>): Label {
  if (proposal.outcome === 'created') return { label: 'Nata come compito', tone: 'success' };
  return { label: `Scartata: ${discardReasonText(proposal.discardReason).label.toLowerCase()}`, tone: 'neutral' };
}

/** Quante proposte sono nate e quante scartate, in una frase. */
export function proposalsCountText(proposals: readonly Pick<TaskProposalResponse, 'outcome'>[]): string {
  if (proposals.length === 0) return 'Il CEO non ha proposto compiti.';
  const created = proposals.filter((proposal) => proposal.outcome === 'created').length;
  const discarded = proposals.length - created;
  const createdText = created === 0 ? 'nessuna è nata come compito' : created === 1 ? 'una è nata come compito' : `${created} sono nate come compiti`;
  const discardedText = discarded === 0 ? '' : discarded === 1 ? ', una scartata' : `, ${discarded} scartate`;
  return `${proposals.length === 1 ? 'Una proposta' : `${proposals.length} proposte`}: ${createdText}${discardedText}.`;
}

/** Oggetto collegabile come l'hanno ricevuto i dati inviati al modello (tipo, identificativo, titolo ripulito). */
export interface SentLinkable {
  kind: TaskPlanningLinkKind;
  id: string;
  title: string;
}

/**
 * Collegamento di una proposta in parole: tipo e titolo ripulito presi dai dati inviati, con il rimando quando c'è
 * l'identificativo (tradotto dal codice, mai dal modello); il riferimento interno («I1») solo tra parentesi. Un
 * riferimento che i dati non contengono resta testo, detto come tale.
 */
export function proposalLinkText(
  link: { kind: TaskPlanningLinkKind; id: string } | null,
  linkRef: string | null,
  sent?: ReadonlyMap<string, SentLinkable>,
): { label: string; href: string | null } {
  const ref = linkRef?.trim() ?? null;
  const known = ref ? (sent?.get(ref) ?? null) : null;
  const target = link ?? (known ? { kind: known.kind, id: known.id } : null);
  const refText = ref ? ` (riferimento ${ref})` : '';
  if (target) {
    const title = known && known.kind === target.kind && known.id === target.id ? known.title : null;
    const kindLabel = LINK_KIND[target.kind].label;
    return { label: title ? `${kindLabel} «${title}»${refText}` : `${kindLabel} senza titolo nei dati inviati${refText}`, href: LINK_KIND[target.kind].href(target.id) };
  }
  if (ref) return { label: `Riferimento «${ref}» non riconosciuto: i dati inviati non lo contengono, nessun collegamento`, href: null };
  return { label: 'Nessun collegamento', href: null };
}

/** Agente in parole, anche per una chiave che l'interfaccia non conosce. */
export const planningAgentText = (key: string): string =>
  (AGENT_TASK_AGENT_KEYS as readonly string[]).includes(key) ? AGENT_TASK_AGENT[key as AgentTaskAgentKey] : key;

// ——— Decisione del proprietario ———

export const ACCEPT_CONFIRM =
  'Il compito diventa aperto e l’agente può darti aggiornamenti. Scegli qui se il battito vale per questo compito: dopo si cambia dalla modifica.';
export const REJECT_CONFIRM = 'Il compito resta nella storia come rifiutato, con il tuo motivo. Non si riapre.';
/** Scelta del battito nell'accettazione: nessuna preselezionata. */
export const HEARTBEAT_OPTIONS = [
  { value: 'off', label: 'Spento: aggiornamenti solo quando li chiedi' },
  { value: 'on', label: 'Acceso: l’agente scrive da solo all’intervallo del battito' },
] as const;

export const HEARTBEAT_CHOICE_HINT =
  'Con il battito acceso l’agente scrive un aggiornamento da solo, all’intervallo scelto in Impostazioni · Battito (che costa una chiamata al modello ogni volta).';

/** Riga della voce «Compiti» e della Home: quanti compiti proposti aspettano la tua decisione. */
export function proposedCountText(count: number): string {
  return count === 1 ? 'Un compito proposto dal CEO aspetta la tua decisione' : `${count} compiti proposti dal CEO aspettano la tua decisione`;
}
