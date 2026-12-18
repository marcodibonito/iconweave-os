// Moduli dei compiti degli agenti e del battito: come si leggono i campi e con quale schema dei contratti si controllano.
// Le regole sono solo quelle di @iconweave/contracts; l'autorità resta l'API (transizioni, motivi, versioni, riferimenti
// dell'azienda). Il collegamento si sceglie in un solo campo (`link`, «tipo:id»): si mandano tutti e quattro i campi, quello
// scelto con l'identificativo e gli altri vuoti (lo schema li azzera), così una modifica sostituisce il collegamento di prima.
import {
  AGENT_TASK_LINK_KINDS,
  type AgentTaskAcceptInput,
  agentTaskAcceptSchema,
  type AgentTaskClosureAcceptInput,
  agentTaskClosureAcceptSchema,
  type AgentTaskClosureDeclineInput,
  agentTaskClosureDeclineSchema,
  type AgentTaskCreateInput,
  agentTaskCreateSchema,
  type AgentTaskHeartbeatUpdateInput,
  agentTaskHeartbeatUpdateSchema,
  type AgentTaskLinkKind,
  type AgentTaskNoteCreateRequest,
  agentTaskNoteCreateSchema,
  type AgentTaskQuestionsAnswerInput,
  agentTaskQuestionsAnswerSchema,
  type AgentTaskTakeOverRequest,
  agentTaskTakeOverSchema,
  type AgentTaskTransitionInput,
  agentTaskTransitionSchema,
  type AgentTaskUpdateInput,
  agentTaskUpdateSchema,
} from '@iconweave/contracts';
import { LINK_FIELD } from './agent-task-labels';
import { ANSWER_FIELD_PREFIX, answerField } from './agent-task-questions-labels';
import { checked, type ContractSchema, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

/** Nome del campo del modulo per un campo dell'API: i quattro collegamenti stanno nel solo campo `link`. */
export function agentTaskFieldOf(path: string): string {
  return path === 'initiativeId' || path === 'opportunityId' || path === 'leadId' || path === 'clientId' ? 'link' : path;
}

const withMappedPaths = (schema: { safeParse(value: unknown): { success: boolean; error?: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> } } }): ContractSchema => ({
  safeParse(value: unknown) {
    const result = schema.safeParse(value);
    if (result.success) return { success: true };
    const issues = (result.error?.issues ?? []).map((issue) => ({ path: [agentTaskFieldOf(issue.path.map(String).join('.'))], message: issue.message }));
    return { success: false, error: { issues } };
  },
});

/** Valore del campo `link` («tipo:id») ⇒ i quattro campi del collegamento; un valore estraneo vale «nessuno». */
export function linkFields(value: string): Record<'initiativeId' | 'opportunityId' | 'leadId' | 'clientId', string> {
  const out = { initiativeId: '', opportunityId: '', leadId: '', clientId: '' };
  const separator = value.indexOf(':');
  if (separator > 0) {
    const kind = value.slice(0, separator);
    if ((AGENT_TASK_LINK_KINDS as readonly string[]).includes(kind)) out[LINK_FIELD[kind as AgentTaskLinkKind]] = value.slice(separator + 1);
  }
  return out;
}

export const linkValue = (link: { kind: AgentTaskLinkKind; id: string } | null): string => (link ? `${link.kind}:${link.id}` : '');

export const AGENT_TASK_CONTENT_FIELDS = ['agentKey', 'title', 'description', 'deadline', 'maxCostEur', 'link', 'heartbeatEnabled', 'mayProposeEmail'] as const;

function content(form: FormData) {
  return {
    agentKey: text(form, 'agentKey') as AgentTaskCreateInput['agentKey'],
    title: text(form, 'title'),
    description: text(form, 'description'),
    deadline: text(form, 'deadline'),
    maxCostEur: normalizeAmountInput(text(form, 'maxCostEur')),
    ...linkFields(text(form, 'link')),
    heartbeatEnabled: checked(form, 'heartbeatEnabled'),
    mayProposeEmail: checked(form, 'mayProposeEmail'),
  };
}

function versionOf(form: FormData, min = 1): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) && Number(value) >= min ? Number(value) : -1;
}

/**
 * Nuovo compito: sempre del proprietario (l'origine non si manda). Il compito principale (puntata 88) arriva da un campo
 * nascosto della pagina `?padre=`; vuoto ⇒ compito principale.
 */
export const agentTaskCreateSpec: FormSpec<AgentTaskCreateInput> = {
  fields: [...AGENT_TASK_CONTENT_FIELDS, 'parentTaskId'],
  schema: withMappedPaths(agentTaskCreateSchema),
  read: (form) => ({ ...content(form), parentTaskId: text(form, 'parentTaskId') }),
};

/** Modifica: tutto il contenuto, con la versione letta dalla pagina. */
export const agentTaskUpdateSpec: FormSpec<AgentTaskUpdateInput> = {
  fields: [...AGENT_TASK_CONTENT_FIELDS, 'expectedVersion'],
  schema: withMappedPaths(agentTaskUpdateSchema),
  read: (form) => ({ expectedVersion: versionOf(form), ...content(form) }),
};

/** Cambio di stato: stato di arrivo e versione dalla pagina, motivo dove serve. */
export const agentTaskTransitionSpec: FormSpec<AgentTaskTransitionInput> = {
  fields: ['reason'],
  schema: agentTaskTransitionSchema,
  read: (form) => {
    const reason = text(form, 'reason');
    return { to: text(form, 'to') as AgentTaskTransitionInput['to'], expectedVersion: versionOf(form), ...(reason.trim() === '' ? {} : { reason }) };
  },
};

/**
 * Accettazione di un compito proposto dal CEO: lo stato di arrivo è sempre «aperto», il battito si sceglie in modo
 * esplicito (`on`/`off`, nessuna scelta ⇒ errore sul campo), il permesso di proporre email è una casella (spenta per
 * difetto), la nota è facoltativa.
 */
export const agentTaskAcceptSpec: FormSpec<AgentTaskAcceptInput> = {
  fields: ['heartbeatEnabled', 'mayProposeEmail', 'reason'],
  schema: agentTaskAcceptSchema,
  read: (form) => {
    const reason = text(form, 'reason');
    const heartbeat = text(form, 'heartbeatEnabled');
    return {
      to: 'open',
      expectedVersion: versionOf(form),
      heartbeatEnabled: (heartbeat === 'on' ? true : heartbeat === 'off' ? false : undefined) as boolean,
      mayProposeEmail: checked(form, 'mayProposeEmail'),
      ...(reason.trim() === '' ? {} : { reason }),
    };
  },
};

/** Presa in carico di un compito aperto con una delega: solo la versione letta dalla pagina. */
export const agentTaskTakeOverSpec: FormSpec<AgentTaskTakeOverRequest> = {
  fields: [],
  schema: agentTaskTakeOverSchema,
  read: (form) => ({ expectedVersion: versionOf(form) }),
};

/**
 * Messaggio del proprietario nel compito (puntata 87): il testo, l'aggiornamento a cui risponde (campo nascosto, solo
 * dal pulsante «Rispondi») e la casella «Aspetto una risposta» (spenta per difetto).
 */
export const agentTaskNoteSpec: FormSpec<AgentTaskNoteCreateRequest> = {
  fields: ['body', 'replyToReportId', 'expectsAnswer'],
  schema: agentTaskNoteCreateSchema,
  read: (form) => {
    const replyTo = text(form, 'replyToReportId').trim();
    return { body: text(form, 'body'), ...(replyTo === '' ? {} : { replyToReportId: replyTo }), expectsAnswer: checked(form, 'expectsAnswer') };
  },
};

/** Chiusura proposta accettata (puntata 91): la proposta e la versione mostrate dalla pagina. */
export const agentTaskClosureAcceptSpec: FormSpec<AgentTaskClosureAcceptInput> = {
  fields: [],
  schema: agentTaskClosureAcceptSchema,
  read: (form) => ({ reportId: text(form, 'reportId').trim(), expectedVersion: versionOf(form) }),
};

/** «Non ancora»: la proposta, la versione e che cosa manca (obbligatorio). */
export const agentTaskClosureDeclineSpec: FormSpec<AgentTaskClosureDeclineInput> = {
  fields: ['reason'],
  schema: agentTaskClosureDeclineSchema,
  read: (form) => ({ reportId: text(form, 'reportId').trim(), expectedVersion: versionOf(form), reason: text(form, 'reason') }),
};

/** Risposte compilate, in ordine di domanda: i campi vuoti non si mandano (il server scrive «Senza risposta»). */
function answersOf(form: FormData): { index: number; text: string }[] {
  const answers: { index: number; text: string }[] = [];
  for (const name of new Set(form.keys())) {
    const index = name.startsWith(ANSWER_FIELD_PREFIX) ? name.slice(ANSWER_FIELD_PREFIX.length) : '';
    if (!/^\d{1,2}$/.test(index)) continue;
    const value = text(form, name);
    if (value.trim() !== '') answers.push({ index: Number(index), text: value });
  }
  return answers.sort((a, b) => a.index - b.index);
}

/** Campo dell'API («answers.<posizione>.text») ⇒ campo della domanda nel modulo: la posizione è quella tra le compilate. */
function answerFieldAt(answers: readonly { index: number }[], path: string): string {
  const position = /^answers\.(\d+)(?:\.|$)/.exec(path)?.[1];
  const answer = position === undefined ? undefined : answers[Number(position)];
  return answer ? answerField(answer.index) : path;
}
export const questionsFieldOf =
  (form: FormData) =>
  (path: string): string =>
    answerFieldAt(answersOf(form), path);

/** Risposte alle domande dell'aggiornamento mostrato (puntata 98): solo il numero della domanda, mai il suo testo. */
export const agentTaskQuestionsAnswerSpec: FormSpec<AgentTaskQuestionsAnswerInput> = {
  fields: ['answer.*', 'note'],
  schema: {
    safeParse(value: unknown) {
      const result = agentTaskQuestionsAnswerSchema.safeParse(value);
      if (result.success) return { success: true };
      const { answers } = value as AgentTaskQuestionsAnswerInput;
      return { success: false, error: { issues: result.error.issues.map((issue) => ({ path: [answerFieldAt(answers, issue.path.map(String).join('.'))], message: issue.message })) } };
    },
  },
  read: (form) => ({ reportId: text(form, 'reportId').trim(), answers: answersOf(form), note: text(form, 'note') }),
};

/** Battito: acceso o spento, intervallo scelto (nessuno predefinito), motivo; la versione letta (0 se mai impostato). */
export const agentTaskHeartbeatSpec: FormSpec<AgentTaskHeartbeatUpdateInput> = {
  fields: ['enabled', 'interval', 'reason'],
  schema: agentTaskHeartbeatUpdateSchema,
  read: (form) => {
    const interval = text(form, 'interval');
    return {
      expectedVersion: versionOf(form, 0),
      enabled: text(form, 'enabled') === 'on',
      interval: interval === '' ? null : (interval as NonNullable<AgentTaskHeartbeatUpdateInput['interval']>),
      reason: text(form, 'reason'),
    };
  },
};

export const AGENT_TASK_FORM_SPECS = {
  agentTaskCreate: agentTaskCreateSpec,
  agentTaskUpdate: agentTaskUpdateSpec,
  agentTaskTransition: agentTaskTransitionSpec,
  agentTaskAccept: agentTaskAcceptSpec,
  agentTaskTakeOver: agentTaskTakeOverSpec,
  agentTaskNote: agentTaskNoteSpec,
  agentTaskClosureAccept: agentTaskClosureAcceptSpec,
  agentTaskClosureDecline: agentTaskClosureDeclineSpec,
  agentTaskQuestionsAnswer: agentTaskQuestionsAnswerSpec,
  agentTaskHeartbeat: agentTaskHeartbeatSpec,
} as const;
