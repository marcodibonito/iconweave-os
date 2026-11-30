// Moduli delle iniziative: come si leggono i campi e con quale schema dei contratti si controllano. Le regole sono solo
// quelle di @iconweave/contracts; l'autorità resta l'API (transizioni, requisiti, tetti, riferimenti dell'azienda).
// Rischi e alternative si scrivono una per riga; le evidenze hanno righe numerate (`evidence.N.source`, `.certainty`,
// `.note`): una riga senza fonte né nota è vuota e non si manda. Provato in initiative-forms.test.ts.
import {
  type InitiativeCreateInput,
  initiativeCreateSchema,
  type InitiativeJournalCreateInput,
  initiativeJournalCreateSchema,
  type InitiativeJournalReversalInput,
  initiativeJournalReversalSchema,
  type InitiativeEvidenceInput,
  type InitiativeTransitionInput,
  initiativeTransitionSchema,
  type InitiativeUpdateInput,
  initiativeUpdateSchema,
  type PolicyChangeInput,
  policyChangeSchema,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';
import type { SchemaIssue } from './form-state';

/** Righe di evidenza al più (come il tetto dell'API). */
export const MAX_EVIDENCE_ROWS = 20;
/** Righe vuote in più nel modulo, oltre a quelle già scritte. */
export const EMPTY_EVIDENCE_ROWS = 3;

export const INITIATIVE_CONTENT_FIELDS = [
  'title',
  'objective',
  'responsibleAgentKey',
  'evidence',
  'evidence.*',
  'risks',
  'alternatives',
  'maxCostEur',
  'deadline',
  'environment',
  'completionCriterion',
  'stopRule',
  'leadId',
  'opportunityId',
] as const;

/** Testo a righe ⇒ elenco: una voce per riga, righe vuote tolte. */
export function lines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Righe di evidenza scritte nel modulo, nell'ordine; quelle senza fonte né nota non contano. */
export function evidenceRows(form: FormData): InitiativeEvidenceInput[] {
  const rows: InitiativeEvidenceInput[] = [];
  for (let index = 0; index < MAX_EVIDENCE_ROWS; index += 1) {
    const source = text(form, `evidence.${index}.source`);
    const note = text(form, `evidence.${index}.note`);
    if (source.trim() === '' && note.trim() === '') continue;
    rows.push({ source, certainty: text(form, `evidence.${index}.certainty`) as InitiativeEvidenceInput['certainty'], note });
  }
  return rows;
}

/**
 * Nome del campo del modulo per un percorso dello schema o un `field` dell'API: un problema su una riga di rischi o di
 * alternative («risks.3») va sul campo a righe; le evidenze restano sulla loro riga, ma con il numero della riga del
 * modulo solo se coincide (le righe vuote non si mandano): per prudenza un errore di evidenza va sul gruppo.
 */
export function initiativeFieldOf(path: string): string {
  const match = /^(risks|alternatives|evidence)\.\d+/.exec(path);
  return match ? (match[1] as string) : path;
}

const withMappedPaths = (schema: { safeParse(value: unknown): { success: boolean; error?: { issues: ReadonlyArray<SchemaIssue> } } }): ContractSchema => ({
  safeParse(value: unknown) {
    const result = schema.safeParse(value);
    if (result.success) return { success: true };
    const issues = (result.error?.issues ?? []).map((issue) => ({ path: [initiativeFieldOf(issue.path.map(String).join('.'))], message: issue.message }));
    return { success: false, error: { issues } };
  },
});

function content(form: FormData) {
  return {
    title: text(form, 'title'),
    objective: text(form, 'objective'),
    responsibleAgentKey: text(form, 'responsibleAgentKey'),
    evidence: evidenceRows(form),
    risks: lines(text(form, 'risks')),
    alternatives: lines(text(form, 'alternatives')),
    maxCostEur: normalizeAmountInput(text(form, 'maxCostEur')),
    deadline: text(form, 'deadline'),
    environment: text(form, 'environment'),
    completionCriterion: text(form, 'completionCriterion'),
    stopRule: text(form, 'stopRule'),
    leadId: text(form, 'leadId'),
    opportunityId: text(form, 'opportunityId'),
  };
}

/** Nuova iniziativa: sempre del proprietario (l'origine non si manda). */
export const initiativeCreateSpec: FormSpec<InitiativeCreateInput> = {
  fields: ['kind', ...INITIATIVE_CONTENT_FIELDS],
  schema: withMappedPaths(initiativeCreateSchema),
  read: (form) => ({ kind: text(form, 'kind') as InitiativeCreateInput['kind'], ...content(form) }),
};

/** Modifica: tutto il contenuto, con la versione letta dalla pagina (il tipo non cambia). */
export const initiativeUpdateSpec: FormSpec<InitiativeUpdateInput> = {
  fields: [...INITIATIVE_CONTENT_FIELDS, 'expectedVersion'],
  schema: withMappedPaths(initiativeUpdateSchema),
  read: (form) => ({ expectedVersion: versionOf(form), ...content(form) }),
};

function versionOf(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Cambio di stato: stato di arrivo e versione dalla pagina, motivo dove serve, consuntivo solo per chiudere. */
export const initiativeTransitionSpec: FormSpec<InitiativeTransitionInput> = {
  fields: ['reason', 'report.outcome', 'report.actualCostEur', 'report.decision', 'report.report'],
  schema: initiativeTransitionSchema,
  read: (form) => {
    const to = text(form, 'to') as InitiativeTransitionInput['to'];
    const reason = text(form, 'reason');
    const outcome = text(form, 'report.outcome');
    const decision = text(form, 'report.decision');
    return {
      to,
      expectedVersion: versionOf(form),
      ...(reason.trim() === '' ? {} : { reason }),
      ...(to === 'COMPLETED'
        ? {
            report: {
              ...(outcome === '' ? {} : { outcome: outcome as NonNullable<InitiativeTransitionInput['report']>['outcome'] }),
              actualCostEur: normalizeAmountInput(text(form, 'report.actualCostEur')),
              ...(decision === '' ? {} : { decision: decision as NonNullable<InitiativeTransitionInput['report']>['decision'] }),
              report: text(form, 'report.report'),
            },
          }
        : {}),
    };
  },
};

/** Numero del tetto scritto nel modulo; un valore che non è un intero lo respinge lo schema. */
function capOf(form: FormData): number {
  const value = text(form, 'cap').trim();
  return /^\d{1,3}$/.test(value) ? Number(value) : -1;
}

const policySchema: ContractSchema = {
  safeParse(value: unknown) {
    const result = policyChangeSchema.safeParse(value);
    if (result.success) return { success: true };
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.map(String).join('.');
      return path.startsWith('command') ? { path: ['cap'], message: 'Il tetto è un numero intero nei limiti indicati.' } : issue;
    });
    return { success: false, error: { issues } };
  },
};

/**
 * Cambio di uno dei tetti delle iniziative, o di quello dei compiti proposti dal CEO, con il flusso di sempre della
 * policy (`POST /policy/changes`).
 */
const capSpec = (kind: 'set_daily_initiative_cap' | 'set_concurrent_research_cap' | 'set_daily_task_proposal_cap'): FormSpec<PolicyChangeInput> => ({
  fields: ['cap', 'reason', 'evidence'],
  schema: policySchema,
  read: (form) => ({
    expectedVersion: versionOf(form),
    command: { kind, cap: capOf(form) },
    reason: text(form, 'reason'),
    evidence: text(form, 'evidence'),
  }),
});

export const dailyInitiativeCapSpec = capSpec('set_daily_initiative_cap');
export const concurrentResearchCapSpec = capSpec('set_concurrent_research_cap');
export const dailyTaskProposalCapSpec = capSpec('set_daily_task_proposal_cap');

/**
 * Nuova voce del diario: si mandano solo i campi del tipo scelto (lo schema rifiuta quelli in più); un tipo non scelto
 * lo dice lo schema sul campo `kind`.
 */
export const initiativeJournalSpec: FormSpec<InitiativeJournalCreateInput> = {
  fields: ['kind', 'text', 'source', 'certainty', 'amountEur', 'spentOn'],
  schema: initiativeJournalCreateSchema,
  read: (form) => {
    const kind = text(form, 'kind');
    const body = text(form, 'text');
    if (kind === 'finding') {
      return {
        kind,
        text: body,
        source: text(form, 'source'),
        certainty: text(form, 'certainty') as Extract<InitiativeJournalCreateInput, { kind: 'finding' }>['certainty'],
      };
    }
    if (kind === 'expense') return { kind, text: body, amountEur: normalizeAmountInput(text(form, 'amountEur')), spentOn: text(form, 'spentOn') };
    return { kind: kind as 'note', text: body };
  },
};

/** Storno di una spesa: solo il motivo (importo e giorno li mette l'API). */
export const initiativeJournalReversalSpec: FormSpec<InitiativeJournalReversalInput> = {
  fields: ['reason'],
  schema: initiativeJournalReversalSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

export const INITIATIVE_FORM_SPECS = {
  initiativeJournal: initiativeJournalSpec,
  initiativeJournalReversal: initiativeJournalReversalSpec,
  initiativeCreate: initiativeCreateSpec,
  initiativeUpdate: initiativeUpdateSpec,
  initiativeTransition: initiativeTransitionSpec,
  dailyInitiativeCap: dailyInitiativeCapSpec,
  concurrentResearchCap: concurrentResearchCapSpec,
  dailyTaskProposalCap: dailyTaskProposalCapSpec,
} as const;
