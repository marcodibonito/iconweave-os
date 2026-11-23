// Modulo del verbale di un gate: decisione, campi della sezione 28, per ogni evidenza del proprietario la casella
// «attesto» con la nota (`attest.<CODICE>`, `attestNote.<CODICE>`) e, solo con un Go, per ogni evidenza del sistema non
// soddisfatta la casella di conferma (`ack.<CODICE>`). La forma la controlla lo schema dei contratti; la coerenza con
// le evidenze di adesso la controlla l'API (422 accanto al campo). Gli errori sugli elenchi (`attested.N.code`) tornano
// accanto alla casella del codice. Logica pura, provata in gate-forms.test.ts.
import { type GateDecisionCreateInput, gateDecisionCreateSchema } from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';
import type { SchemaIssue } from './form-state';

export const GATE_ATTEST_PREFIX = 'attest.';
export const GATE_ATTEST_NOTE_PREFIX = 'attestNote.';
export const GATE_ACK_PREFIX = 'ack.';

export const attestField = (code: string): string => `${GATE_ATTEST_PREFIX}${code}`;
export const attestNoteField = (code: string): string => `${GATE_ATTEST_NOTE_PREFIX}${code}`;
export const ackField = (code: string): string => `${GATE_ACK_PREFIX}${code}`;

export const GATE_DECISION_FIELDS = [
  'decision',
  'releasedVersion',
  'ownerName',
  'reviewOn',
  'reason',
  'residualDefects',
  'allowedCapabilities',
  'approvedBudgetEur',
  'delegationUntil',
  'revocationConditions',
  'resubmitConditions',
  'acknowledgedUnmet',
  `${GATE_ATTEST_PREFIX}*`,
  `${GATE_ATTEST_NOTE_PREFIX}*`,
] as const;

/** Versione letta dalla pagina; un valore malformato diventa -1, che lo schema respinge. */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Codici delle caselle spuntate con quel prefisso, nell'ordine del modulo. */
function checkedCodes(form: FormData, prefix: string): string[] {
  const codes: string[] = [];
  for (const [name, value] of form.entries()) {
    if (name.startsWith(prefix) && value === 'on') codes.push(name.slice(prefix.length));
  }
  return codes;
}

/** Lettura del modulo: con un No-Go nulla da confermare, con un Go nessuna condizione per ripresentarsi. */
export function readGateDecisionForm(form: FormData): GateDecisionCreateInput {
  const decision = text(form, 'decision');
  const noGo = decision === 'no_go';
  return {
    expectedVersion: version(form),
    decision: decision as GateDecisionCreateInput['decision'],
    releasedVersion: text(form, 'releasedVersion'),
    attested: checkedCodes(form, GATE_ATTEST_PREFIX).map((code) => ({ code, note: text(form, attestNoteField(code)) })),
    acknowledgedUnmet: noGo ? [] : checkedCodes(form, GATE_ACK_PREFIX),
    residualDefects: text(form, 'residualDefects'),
    allowedCapabilities: text(form, 'allowedCapabilities'),
    approvedBudgetEur: normalizeAmountInput(text(form, 'approvedBudgetEur')),
    delegationUntil: text(form, 'delegationUntil'),
    revocationConditions: text(form, 'revocationConditions'),
    resubmitConditions: noGo ? text(form, 'resubmitConditions') : '',
    reviewOn: text(form, 'reviewOn'),
    ownerName: text(form, 'ownerName'),
    reason: text(form, 'reason'),
  };
}

/**
 * Campo dell'errore (dello schema o dell'API) ⇒ campo del modulo: `attested.N.code` diventa la casella del codice,
 * `attested.N.note` la sua nota, `acknowledgedUnmet.N` il gruppo delle conferme. Il resto resta com'è.
 */
export function gateFieldName(field: string, attested: ReadonlyArray<{ code: string }>): string {
  const item = /^attested\.(\d+)(?:\.(code|note))?$/.exec(field);
  if (item) {
    const code = attested[Number(item[1])]?.code;
    if (code === undefined) return 'attested';
    return item[2] === 'note' ? attestNoteField(code) : attestField(code);
  }
  if (/^acknowledgedUnmet(\.\d+)?$/.test(field)) return 'acknowledgedUnmet';
  return field;
}

/** Lo schema dei contratti con i percorsi dei problemi portati sui campi del modulo. */
const gateFormSchema: ContractSchema = {
  safeParse(value: unknown) {
    const result = gateDecisionCreateSchema.safeParse(value);
    if (result.success) return { success: true };
    const attested = (value as Partial<GateDecisionCreateInput> | null)?.attested ?? [];
    const issues: SchemaIssue[] = result.error.issues.map((issue) => {
      const field = gateFieldName(issue.path.map(String).join('.'), attested);
      return { ...issue, path: [field] };
    });
    return { success: false, error: { issues } };
  },
};

export const gateDecisionSpec: FormSpec<GateDecisionCreateInput> = {
  fields: GATE_DECISION_FIELDS,
  schema: gateFormSchema,
  read: readGateDecisionForm,
};

export const GATE_FORM_SPECS = { gateDecision: gateDecisionSpec } as const;
