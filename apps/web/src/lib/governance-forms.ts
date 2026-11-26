// Moduli del governo delle azioni: arresto di emergenza e modifiche della policy (concedere, sospendere, riattivare,
// revocare un permesso). Lo schema è quello di @iconweave/contracts; in più, per dare l'errore accanto al campo
// prima dell'invio, qui si anticipano due regole del Governor che lo schema non vede (evidenze per l'allentamento,
// livello non sotto quello di base). L'autorità resta l'API: se il Governor rifiuta, il suo messaggio fa fede.
// Logica pura, provata in governance-forms.test.ts.
import {
  emergencyStopSchema,
  type EmergencyStopInput,
  type GrantableLevel,
  policyChangeSchema,
  type PolicyChangeInput,
  RISK_LEVELS,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { fromLocalDateTimeInput, normalizeAmountInput } from './format';
import type { SchemaIssue } from './form-state';
import { findOperationInfo } from './governance-labels';

// ——— Lettura dei campi ———

/**
 * Elenco scritto una voce per riga (o separato da virgole). Nessuna voce ⇒ `null`, cioè «nessun vincolo»: una lista
 * vuota non ammetterebbe nulla e non avrebbe senso concederla.
 */
export function parseList(value: string): string[] | null {
  const items = value
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter((item) => item !== '');
  return items.length === 0 ? null : [...new Set(items)];
}

/**
 * Importo in euro scritto da una persona ("0,50", "1.250", "2") ⇒ centesimi interi. Un testo che non è un importo
 * resta com'è, così lo schema lo respinge (con il messaggio di `MAX_COST_MESSAGE`).
 */
export function euroToCents(value: string): number | string {
  const clean = normalizeAmountInput(value.trim());
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return value.trim();
  const [, whole = '0', decimals = ''] = match;
  return Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
}

/** Centesimi ⇒ testo del campo in euro ("0,50"). */
export const centsToEuroInput = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

/** Versione della policy letta dalla pagina (campo nascosto); un valore malformato lo respinge lo schema. */
function versionField(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Scadenza facoltativa: vuota ⇒ nessuna scadenza. */
function expiryField(form: FormData): string | null {
  const value = text(form, 'expiresAt').trim();
  return value === '' ? null : fromLocalDateTimeInput(value);
}

// ——— Errori accanto ai campi ———

export const MAX_COST_MESSAGE = 'Tetto di costo non valido: importo in euro, per esempio 0,50 (al massimo 2 decimali)';
export const EXPIRY_MESSAGE = 'Data e ora della scadenza non valide';
export const EVIDENCE_MESSAGE = 'Servono le evidenze: concedere o riattivare un permesso allenta la policy.';

/** Percorso dello schema dei contratti ⇒ nome del campo nel modulo. */
const PATH_TO_FIELD: Readonly<Record<string, string>> = {
  'command.capability.operationType': 'operationType',
  'command.capability.maxLevel': 'maxLevel',
  'command.capability.allowedResources': 'resources',
  'command.capability.allowedRecipients': 'recipients',
  'command.capability.maxCostCentsPerAction': 'maxCost',
  'command.capability.expiresAt': 'expiresAt',
  'command.cap': 'cap',
  // La sospensione ha due motivi nello schema (della modifica e della sospensione): nel modulo sono un campo solo.
  'command.reason': 'reason',
  reason: 'reason',
  evidence: 'evidence',
};

export const DAILY_CAP_MESSAGE = 'Tetto non valido: un numero intero di richieste al giorno, da 1 a 50';

const MESSAGE_FOR_FIELD: Readonly<Record<string, string>> = { maxCost: MAX_COST_MESSAGE, expiresAt: EXPIRY_MESSAGE, cap: DAILY_CAP_MESSAGE };

/** Il percorso di un problema tradotto nel campo del modulo; le voci delle liste ("…allowedRecipients.2") vanno alla lista. */
function mapIssue(issue: SchemaIssue): SchemaIssue {
  const joined = issue.path.map(String).join('.');
  const key = Object.keys(PATH_TO_FIELD)
    .filter((path) => joined === path || joined.startsWith(`${path}.`))
    .sort((a, b) => b.length - a.length)[0];
  if (key === undefined) return issue;
  const field = PATH_TO_FIELD[key] as string;
  return { path: [field], message: MESSAGE_FOR_FIELD[field] ?? issue.message };
}

const blank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** Regole del Governor anticipate nel modulo (solo per la forma dell'errore: l'API le applica comunque). */
function governorChecks(value: unknown): SchemaIssue[] {
  const input = value as PolicyChangeInput;
  const issues: SchemaIssue[] = [];
  const command = input.command;
  const loosening = command.kind === 'grant' || command.kind === 'reactivate';
  if (loosening && blank(input.evidence)) issues.push({ path: ['evidence'], message: EVIDENCE_MESSAGE });
  if (command.kind === 'grant') {
    const operation = findOperationInfo(command.capability.operationType);
    const level = command.capability.maxLevel as string;
    const type: unknown = command.capability.operationType;
    if (!operation && typeof type === 'string' && type.trim() !== '') {
      issues.push({ path: ['operationType'], message: "L'operazione non è nel registro delle operazioni: non si può concedere." });
    } else if (operation?.baseLevel === 'L3') {
      issues.push({ path: ['operationType'], message: 'Operazione L3: è riservata al proprietario e non si concede mai.' });
    } else if (operation && (RISK_LEVELS as readonly string[]).includes(level)) {
      if (RISK_LEVELS.indexOf(level as GrantableLevel) < RISK_LEVELS.indexOf(operation.baseLevel)) {
        issues.push({ path: ['maxLevel'], message: `Per questa operazione il livello minimo è ${operation.baseLevel}.` });
      }
    }
  }
  return issues;
}

/** Schema dei contratti con i percorsi tradotti nei campi del modulo e le regole anticipate. */
function policySchema(): ContractSchema {
  return {
    safeParse(value: unknown) {
      const result = policyChangeSchema.safeParse(value);
      const issues = [...(result.success ? [] : result.error.issues.map(mapIssue)), ...governorChecks(value)];
      return issues.length === 0 ? { success: true } : { success: false, error: { issues } };
    },
  };
}

// ——— Moduli ———

const capabilityRef = (form: FormData) => ({ agentKey: text(form, 'agentKey'), operationType: text(form, 'operationType') });

export const GRANT_FIELDS = ['operationType', 'maxLevel', 'resources', 'recipients', 'maxCost', 'expiresAt', 'reason', 'evidence'] as const;

/** Concessione (o sostituzione) di un permesso. Agente e versione arrivano da campi nascosti. */
export const capabilityGrantSpec: FormSpec<PolicyChangeInput> = {
  fields: GRANT_FIELDS,
  schema: policySchema(),
  read: (form) => ({
    expectedVersion: versionField(form),
    command: {
      kind: 'grant',
      capability: {
        ...capabilityRef(form),
        maxLevel: text(form, 'maxLevel') as GrantableLevel,
        allowedResources: parseList(text(form, 'resources')),
        allowedRecipients: parseList(text(form, 'recipients')),
        maxCostCentsPerAction: euroToCents(text(form, 'maxCost')) as number,
        expiresAt: expiryField(form),
      },
    },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

/** Sospensione: il motivo vale per la sospensione e per la modifica della policy. */
export const capabilitySuspendSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason'],
  schema: policySchema(),
  read: (form) => ({
    expectedVersion: versionField(form),
    command: { kind: 'suspend', ...capabilityRef(form), reason: text(form, 'reason') },
    reason: text(form, 'reason'),
  }),
};

/** Riattivazione: allentamento, quindi motivazione ed evidenze. */
export const capabilityReactivateSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason', 'evidence'],
  schema: policySchema(),
  read: (form) => ({
    expectedVersion: versionField(form),
    command: { kind: 'reactivate', ...capabilityRef(form) },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

/** Revoca: restrizione, basta il motivo. */
export const capabilityRevokeSpec: FormSpec<PolicyChangeInput> = {
  fields: ['reason'],
  schema: policySchema(),
  read: (form) => ({
    expectedVersion: versionField(form),
    command: { kind: 'revoke', ...capabilityRef(form) },
    reason: text(form, 'reason'),
  }),
};

/** Numero di richieste al giorno scritto nel modulo; un valore che non è un intero lo respinge lo schema. */
function capField(form: FormData): number {
  const value = text(form, 'cap').trim();
  return /^\d{1,3}$/.test(value) ? Number(value) : -1;
}

/**
 * Tetto giornaliero delle richieste di consenso presentate (regola 6). Abbassarlo è una restrizione (basta il motivo);
 * alzarlo, o fissare per la prima volta il valore proposto, è un allentamento e chiede le evidenze: lo decide il
 * Governor, che conosce il valore in vigore, e il suo rifiuto (`POLICY_EVIDENCE_REQUIRED`) compare accanto al campo.
 */
export const dailyDecisionCapSpec: FormSpec<PolicyChangeInput> = {
  fields: ['cap', 'reason', 'evidence'],
  schema: policySchema(),
  read: (form) => ({
    expectedVersion: versionField(form),
    command: { kind: 'set_daily_decision_cap', cap: capField(form) },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
};

/** Arresto di emergenza e ripresa: solo il motivo. */
export const emergencyStopSpec: FormSpec<EmergencyStopInput> = {
  fields: ['reason'],
  schema: emergencyStopSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

/** Codici d'errore dell'API (senza `field`) che riguardano un campo preciso del modulo. */
export const GOVERNANCE_CODE_FIELDS: Readonly<Record<string, string>> = {
  POLICY_EVIDENCE_REQUIRED: 'evidence',
  POLICY_REASON_REQUIRED: 'reason',
  EMERGENCY_STOP_REASON_REQUIRED: 'reason',
};

/** Messaggio quando un'altra modifica della policy è arrivata prima (409). */
export function versionConflictMessage(current: number | null): string {
  const where = current === null ? 'La pagina mostra ora la policy aggiornata' : `La policy è ora alla versione ${current} e la pagina la mostra aggiornata`;
  return `Un'altra modifica della policy è arrivata prima della tua, che non è stata applicata. ${where}: controlla e ripeti l'operazione se serve ancora.`;
}

export const GOVERNANCE_FORM_SPECS = {
  capabilityGrant: capabilityGrantSpec,
  capabilitySuspend: capabilitySuspendSpec,
  capabilityReactivate: capabilityReactivateSpec,
  capabilityRevoke: capabilityRevokeSpec,
  dailyDecisionCap: dailyDecisionCapSpec,
  emergencyStop: emergencyStopSpec,
} as const;
