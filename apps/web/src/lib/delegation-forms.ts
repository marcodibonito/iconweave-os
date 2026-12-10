// Moduli delle deleghe a gradi: ogni cambio è una modifica della policy (`POST /policy/changes`) con la versione letta dalla
// pagina. Schema dei contratti con i percorsi tradotti nei campi del modulo; importi in euro ⇒ centesimi esatti, scadenza
// come giorno ⇒ fine di quella giornata a Roma. L'autorità resta il Governor. Provato in delegation-forms.test.ts.
import { DELEGATION_BOUND_VALUES, DELEGATION_TARGET_AGENT_VALUES, policyChangeSchema, type PolicyChangeInput } from '@iconweave/contracts';
import { checked, type ContractSchema, type FormSpec, text } from './crm-forms';
import { type DelegationTerms, endOfRomeDay, romeDayOf } from './delegation-labels';
import type { SchemaIssue } from './form-state';
import { euroToCents } from './governance-forms';
import { centsText } from './governance-labels';

export const targetField = (key: string): string => `target.${key}`;

const range = (field: 'maxCostCentsPerTask' | 'plafondCents'): string =>
  `Importo in euro da ${centsText(DELEGATION_BOUND_VALUES[field].min)} a ${centsText(DELEGATION_BOUND_VALUES[field].max)}, con al massimo 2 decimali`;

const FIELD_OF: Readonly<Record<string, string>> = {
  targetAgents: 'targetAgents',
  maxPerDay: 'maxPerDay',
  maxCostCentsPerTask: 'maxCost',
  plafondCents: 'plafond',
  heartbeatAllowed: 'heartbeatAllowed',
  expiresAt: 'expiresOn',
  stopAfterCancelled: 'stopAfterCancelled',
};
export const DELEGATION_EVIDENCE_MESSAGE = 'Servono le evidenze: concedere, allargare o riattivare una delega allenta la policy.';
const EXPIRY_DAY_MESSAGE = 'Scegli un giorno valido per la scadenza';
const PLAFOND_TOO_LOW = 'Il plafond non è più basso del tetto di un compito';

function mapIssue(issue: SchemaIssue): SchemaIssue {
  const [root, group, key] = issue.path.map(String);
  if (root !== 'command') return issue;
  if (group === 'reason') return { path: ['reason'], message: issue.message };
  const field = (group === 'delegation' || group === 'changes') && key !== undefined ? FIELD_OF[key] : undefined;
  if (field === undefined) return issue;
  const message =
    field === 'maxCost' ? range('maxCostCentsPerTask') : field === 'plafond' && issue.message !== PLAFOND_TOO_LOW ? range('plafondCents') : field === 'expiresOn' ? EXPIRY_DAY_MESSAGE : issue.message;
  return { path: [field], message };
}

const blank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** `loosens`: il comando è sempre un allentamento (concessione, riattivazione), quindi le evidenze si chiedono subito. */
function delegationSchema(loosens: boolean): ContractSchema {
  return {
    safeParse(value: unknown) {
      const result = policyChangeSchema.safeParse(value);
      const issues: SchemaIssue[] = result.success ? [] : result.error.issues.map(mapIssue);
      const input = value as PolicyChangeInput;
      if (loosens && blank(input.evidence)) issues.push({ path: ['evidence'], message: DELEGATION_EVIDENCE_MESSAGE });
      // Modifica: il controllo che lo schema fa solo sulla concessione (qui arrivano sempre entrambi i valori).
      if (input.command.kind === 'update_delegation') {
        const { plafondCents, maxCostCentsPerTask } = input.command.changes;
        if (typeof plafondCents === 'number' && typeof maxCostCentsPerTask === 'number' && plafondCents < maxCostCentsPerTask) {
          issues.push({ path: ['plafond'], message: PLAFOND_TOO_LOW });
        }
      }
      return issues.length === 0 ? { success: true } : { success: false, error: { issues } };
    },
  };
}

const integer = (form: FormData, name: string): number | string => {
  const value = text(form, name).trim();
  return /^\d{1,6}$/.test(value) ? Number(value) : value;
};

/**
 * Valori scritti nel modulo. In modifica `currentExpiresAt` porta la scadenza in vigore: se il giorno non cambia si rimanda
 * quell'istante, così una modifica d'altro non sposta la scadenza di qualche ora.
 */
export function readDelegationTerms(form: FormData): DelegationTerms {
  const day = text(form, 'expiresOn').trim();
  const current = text(form, 'currentExpiresAt');
  const keep = current !== '' && !Number.isNaN(Date.parse(current)) && romeDayOf(current) === day;
  return {
    targetAgents: DELEGATION_TARGET_AGENT_VALUES.filter((key) => checked(form, targetField(key))),
    maxPerDay: integer(form, 'maxPerDay'),
    maxCostCentsPerTask: euroToCents(text(form, 'maxCost')),
    plafondCents: euroToCents(text(form, 'plafond')),
    heartbeatAllowed: checked(form, 'heartbeatAllowed'),
    expiresAt: keep ? current : endOfRomeDay(day),
    stopAfterCancelled: integer(form, 'stopAfterCancelled'),
  };
}

type Grant = Extract<PolicyChangeInput['command'], { kind: 'grant_delegation' }>['delegation'];
type Changes = Extract<PolicyChangeInput['command'], { kind: 'update_delegation' }>['changes'];

function expectedVersion(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

export const DELEGATION_TERM_FIELDS = ['targetAgents', 'maxPerDay', 'maxCost', 'plafond', 'heartbeatAllowed', 'expiresOn', 'stopAfterCancelled', 'reason', 'evidence'] as const;

export const delegationGrantSpec: FormSpec<PolicyChangeInput> = {
  fields: DELEGATION_TERM_FIELDS,
  schema: delegationSchema(true),
  read: (form) => ({
    expectedVersion: expectedVersion(form),
    command: { kind: 'grant_delegation', delegation: { agentKey: 'ceo', activity: 'task.open', ...readDelegationTerms(form) } as Grant },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

/** Modifica: le evidenze servono solo se allarga; lo decide il Governor e il suo rifiuto compare accanto al campo. */
export const delegationUpdateSpec: FormSpec<PolicyChangeInput> = {
  fields: DELEGATION_TERM_FIELDS,
  schema: delegationSchema(false),
  read: (form) => ({
    expectedVersion: expectedVersion(form),
    command: { kind: 'update_delegation', delegationId: text(form, 'delegationId'), changes: readDelegationTerms(form) as Changes },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

export const delegationSuspendSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason'],
  schema: delegationSchema(false),
  read: (form) => ({
    expectedVersion: expectedVersion(form),
    command: { kind: 'suspend_delegation', delegationId: text(form, 'delegationId'), reason: text(form, 'reason') },
    reason: text(form, 'reason'),
  }),
};

export const delegationReactivateSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason', 'evidence'],
  schema: delegationSchema(true),
  read: (form) => ({
    expectedVersion: expectedVersion(form),
    command: { kind: 'reactivate_delegation', delegationId: text(form, 'delegationId') },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

export const delegationRevokeSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason'],
  schema: delegationSchema(false),
  read: (form) => ({
    expectedVersion: expectedVersion(form),
    command: { kind: 'revoke_delegation', delegationId: text(form, 'delegationId') },
    reason: text(form, 'reason'),
  }),
};

/** Rifiuti dell'API (senza `field`) che riguardano un campo preciso. */
export const DELEGATION_CODE_FIELDS: Readonly<Record<string, string>> = {
  POLICY_EVIDENCE_REQUIRED: 'evidence',
  POLICY_REASON_REQUIRED: 'reason',
  DELEGATION_EXPIRY_INVALID: 'expiresOn',
  DELEGATION_STOP_RULE_LOCKED: 'stopAfterCancelled',
  AGENT_UNKNOWN: 'targetAgents',
};

export const DELEGATION_FORM_SPECS = {
  delegationGrant: delegationGrantSpec,
  delegationUpdate: delegationUpdateSpec,
  delegationSuspend: delegationSuspendSpec,
  delegationReactivate: delegationReactivateSpec,
  delegationRevoke: delegationRevokeSpec,
} as const;
