// Moduli del confronto tra modelli: lettura dei campi e schemi dei contratti. Logica pura, provata in
// model-comparison-forms.test.ts. I valori arrivano dal browser e si ricontrollano qui e nell'API.
import {
  BENCHMARK_CASE_KEYS,
  benchmarkCriteria,
  type BenchmarkCaseKey,
  type ModelComparisonCreateInput,
  modelComparisonCreateSchema,
  modelComparisonRevealSchema,
  modelComparisonVoteSchema,
} from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';
import type { SearchParams } from './list-params';
import { normalizeCapInput } from './model-comparison-labels';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value);

/** Valori ripetuti di un campo (caselle di spunta con lo stesso nome). */
const all = (form: FormData, name: string): string[] => form.getAll(name).filter((value): value is string => typeof value === 'string');

export const COMPARISON_CREATE_FIELDS = ['entryIds', 'caseKeys', 'capEur', 'expectedMaxCostEur', 'acceptCapBelowMax'] as const;

export const comparisonCreateSpec: FormSpec<ModelComparisonCreateInput> = {
  fields: COMPARISON_CREATE_FIELDS,
  read: (form) => ({
    entryIds: all(form, 'entryIds'),
    caseKeys: all(form, 'caseKeys') as BenchmarkCaseKey[],
    capEur: normalizeCapInput(text(form, 'capEur')),
    expectedMaxCostEur: text(form, 'expectedMaxCostEur'),
    acceptCapBelowMax: checked(form, 'acceptCapBelowMax'),
  }),
  schema: modelComparisonCreateSchema,
};

/** Campi del voto di una risposta: un voto per criterio (`scores.<criterio>`), nota, versione. */
export function voteFields(caseKey: BenchmarkCaseKey): string[] {
  return [...benchmarkCriteria(caseKey).map((criterion) => `scores.${criterion.key}`), 'note', 'expectedVersion'];
}

export interface VoteInput {
  scores: Record<string, number>;
  note: string;
  expectedVersion: number;
}

/** Voto di una risposta: i criteri sono quelli del caso, scritti qui, non letti dal browser. */
export function voteSpec(caseKey: BenchmarkCaseKey): FormSpec<VoteInput> {
  return {
    fields: voteFields(caseKey),
    read: (form) => {
      const scores: Record<string, number> = {};
      for (const criterion of benchmarkCriteria(caseKey)) {
        const value = text(form, `scores.${criterion.key}`).trim();
        scores[criterion.key] = value === '' ? Number.NaN : Number(value);
      }
      return { scores, note: text(form, 'note'), expectedVersion: Number(text(form, 'expectedVersion')) };
    },
    schema: modelComparisonVoteSchema,
  };
}

export const revealSpec: FormSpec<{ confirmEarly: boolean }> = {
  fields: ['confirmEarly'],
  read: (form) => ({ confirmEarly: text(form, 'confirmEarly') === 'true' }),
  schema: modelComparisonRevealSchema,
};

/** Scelta di voci e casi dall'indirizzo della pagina «Nuovo» (`?voce=…&caso=…`, ripetuti): solo valori ben formati. */
export function readComparisonChoice(search: SearchParams): { entryIds: string[]; caseKeys: BenchmarkCaseKey[] } {
  const list = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
  const entryIds = [...new Set(list(search.voce).filter(isUuid))].slice(0, 4);
  const wanted = new Set(list(search.caso));
  const caseKeys = BENCHMARK_CASE_KEYS.filter((key) => wanted.has(key));
  return { entryIds, caseKeys };
}

/** Esiti noti nell'indirizzo della scheda (`?esito=`): solo questi valori si mostrano. */
export const COMPARISON_OUTCOMES = {
  avviato: { tone: 'success', text: 'Confronto avviato: il worker fa le chiamate una alla volta. La pagina si aggiorna da sola.' },
  'voto-salvato': { tone: 'success', text: 'Voto salvato.' },
  'voto-in-conflitto': {
    tone: 'error',
    text: 'Il voto è stato cambiato altrove mentre scrivevi: la scheda è stata ricaricata con il voto attuale. Ricontrolla e salva di nuovo.',
  },
  'nomi-scoperti': { tone: 'success', text: 'Nomi scoperti: ora vedi quale voce sta dietro ogni etichetta.' },
  'gia-scoperti': { tone: 'info', text: 'I nomi erano già stati scoperti: la scheda è stata ricaricata.' },
  annullato: { tone: 'success', text: 'Chiamate non ancora partite annullate. Quella in corso, se c’era, finisce da sola.' },
  'non-annullabile': { tone: 'info', text: 'Non c’era più nulla da annullare: la scheda è stata ricaricata.' },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export type ComparisonOutcome = keyof typeof COMPARISON_OUTCOMES;

export function readComparisonOutcome(value: string | string[] | undefined): ComparisonOutcome | null {
  return typeof value === 'string' && Object.hasOwn(COMPARISON_OUTCOMES, value) ? (value as ComparisonOutcome) : null;
}
