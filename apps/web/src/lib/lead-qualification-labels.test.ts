import {
  AGENT_REPORT_TASK_KEYS,
  LEAD_FITS,
  LEAD_NEXT_STEPS,
  LEAD_QUALIFICATION_CHECK_KINDS,
  LEAD_QUALIFICATION_DATA_GROUPS,
  LEAD_QUALIFICATION_GRAVE_ERRORS,
  leadQualificationFactsSchema,
  leadQualificationOutputSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_LEAD_BAD,
  DEMO_LEAD_DONE,
  DEMO_LEAD_FACTS,
  DEMO_LEAD_ID,
  DEMO_LEAD_OUTPUT,
  DEMO_LEAD_PREFLIGHT,
  DEMO_REPORT_DONE,
} from '../app/anteprima-stile/reports-preview-data';
import { blockerFix, factTree, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, reportTask, requestConfirmMessage, shortOutcome } from './agent-report-labels';
import {
  CHECK_TEXT,
  checksSummary,
  CMO_MODEL_HREF,
  draftComposeHref,
  draftUse,
  FIT_TEXT,
  GRAVE_ERROR_TEXT,
  LEAD_DATA_GROUP_TEXT,
  LEAD_FACT_FIELD_TEXT,
  leadFactsSentence,
  NEXT_STEP_TEXT,
  readDraftParam,
  usableDraft,
} from './lead-qualification-labels';

// Qualificazione di un lead del CMO nell'interfaccia: parole, dati inviati in parole (mai l'indirizzo intero né il
// telefono), conferma con costo massimo, e la regola che decide se la bozza si può usare.

interface Def {
  type: string;
  shape?: Record<string, { _zod: { def: Def } }>;
  innerType?: { _zod: { def: Def } };
}
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def;
function schemaPaths(def: Def, path: string, out: string[]): void {
  if (def.type === 'nullable' || def.type === 'optional') return schemaPaths(defOf(def.innerType), path, out);
  if (path) out.push(path);
  if (def.type === 'object') for (const [key, child] of Object.entries(def.shape ?? {})) schemaPaths(defOf(child), path ? `${path}.${key}` : key, out);
}

describe('parole della qualificazione', () => {
  it('ogni adeguatezza, passo, controllo ed errore grave ha le sue parole; ogni campo dei dati la sua etichetta', () => {
    expect(Object.keys(FIT_TEXT).sort()).toEqual([...LEAD_FITS].sort());
    expect(Object.keys(NEXT_STEP_TEXT).sort()).toEqual([...LEAD_NEXT_STEPS].sort());
    expect(Object.keys(CHECK_TEXT).sort()).toEqual([...LEAD_QUALIFICATION_CHECK_KINDS].sort());
    expect(Object.keys(GRAVE_ERROR_TEXT).sort()).toEqual([...LEAD_QUALIFICATION_GRAVE_ERRORS].sort());
    expect(Object.keys(LEAD_DATA_GROUP_TEXT).sort()).toEqual([...LEAD_QUALIFICATION_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(leadQualificationFactsSchema), '', paths);
    expect(paths.filter((path) => !Object.hasOwn(LEAD_FACT_FIELD_TEXT, path))).toEqual([]);
  });

  it('compito nel registro dell’interfaccia: nel filtro sì, tra le schede pianificabili no; il CMO e la sua pagina', () => {
    expect([...REPORT_FILTER_ORDER].sort()).toEqual([...AGENT_REPORT_TASK_KEYS].sort());
    expect(REPORT_TASK_ORDER).not.toContain('cmo.lead_qualification');
    expect(reportTask('cmo.lead_qualification')).toMatchObject({ title: 'Qualificazione di un lead del CMO', agent: { name: 'CMO', modelHref: CMO_MODEL_HREF } });
    expect(blockerFix('MODEL_NOT_ASSIGNED', DEMO_LEAD_PREFLIGHT)).toMatchObject({ href: '/impostazioni/modelli/cmo' });
    expect(blockerFix('BUDGET_NOT_SET', DEMO_LEAD_PREFLIGHT)).toMatchObject({ href: '/impostazioni/modelli/spesa' });
    expect(shortOutcome(DEMO_LEAD_DONE)).toBe('Qualificazione da leggere');
  });

  it('la conferma dice modello, regione, dati in parole e costo massimo; mai l’indirizzo intero né il telefono', () => {
    const message = requestConfirmMessage(DEMO_LEAD_PREFLIGHT);
    expect(message).toContain('Fable su Bedrock UE (demo)');
    expect(message).toContain("nell'Unione europea");
    expect(message).toContain('solo il dominio logistica-esempio.example');
    expect(message).toContain('che c’è un telefono (non il numero)');
    expect(message).toContain('Costo massimo: 0,1100 €');
    expect(message).toContain('Mai l’indirizzo intero');
    expect(message).not.toMatch(/@/);
    expect(leadFactsSentence(null)).toContain('solo il dominio');
  });

  it('dati inviati campo per campo, con i confronti non possibili in parole', () => {
    expect(leadQualificationFactsSchema.safeParse(DEMO_LEAD_FACTS).success).toBe(true);
    expect(leadQualificationOutputSchema.safeParse(DEMO_LEAD_OUTPUT).success).toBe(true);
    const tree = factTree({ ...DEMO_LEAD_FACTS, mail: null } as unknown as Record<string, unknown>, 'cmo.lead_qualification');
    expect(tree.map((node) => node.path)).toEqual([...LEAD_QUALIFICATION_DATA_GROUPS]);
    expect(tree.find((node) => node.path === 'mail')).toMatchObject({ kind: 'value', text: 'il lead non viene dalla posta' });
  });
});

describe('bozza', () => {
  it('si usa solo da una qualificazione completata dello stesso lead, con la bozza e i controlli superati', () => {
    expect(draftUse(DEMO_LEAD_DONE, DEMO_LEAD_ID)).toEqual({ usable: true });
    expect(usableDraft(DEMO_LEAD_DONE, DEMO_LEAD_ID)).toEqual(DEMO_LEAD_OUTPUT.draft);
    const reasons = [
      draftUse(null, DEMO_LEAD_ID),
      draftUse(DEMO_REPORT_DONE, DEMO_LEAD_ID),
      draftUse(DEMO_LEAD_DONE, '00000000-0000-4000-8000-0000000000ff'),
      draftUse({ ...DEMO_LEAD_DONE, status: 'running', output: null }, DEMO_LEAD_ID),
      draftUse({ ...DEMO_LEAD_DONE, output: { ...DEMO_LEAD_OUTPUT, nextStep: 'attendere', draft: null } }, DEMO_LEAD_ID),
      draftUse({ ...DEMO_LEAD_DONE, checks: null }, DEMO_LEAD_ID),
      draftUse(DEMO_LEAD_BAD, DEMO_LEAD_ID),
    ];
    expect(reasons.every((use) => !use.usable)).toBe(true);
    expect(reasons.at(-1)).toMatchObject({ reason: expect.stringContaining('numeri inventati, azioni affermate, condizioni commerciali nella bozza') });
    expect(usableDraft(DEMO_LEAD_BAD, DEMO_LEAD_ID)).toBeNull();
    expect(checksSummary(DEMO_LEAD_DONE.checks)).toEqual({ label: 'Controlli superati', tone: 'success' });
    expect(checksSummary(DEMO_LEAD_BAD.checks).tone).toBe('danger');
  });

  it('indirizzo della pagina di scrittura e parametro della bozza: solo un identificativo valido', () => {
    expect(draftComposeHref(DEMO_LEAD_ID, DEMO_LEAD_DONE.id)).toBe(`/posta/scrivi?lead=${DEMO_LEAD_ID}&bozza=${DEMO_LEAD_DONE.id}`);
    expect(readDraftParam({ bozza: DEMO_LEAD_DONE.id.toUpperCase() })).toBe(DEMO_LEAD_DONE.id);
    expect(readDraftParam({ bozza: 'x' })).toBeNull();
    expect(readDraftParam({ bozza: ['<script>'] })).toBeNull();
    expect(readDraftParam({})).toBeNull();
  });
});
