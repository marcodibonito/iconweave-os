// Classificazione di un gruppo (puntata 99): fino a 200 uscite scelte insieme, mandate all'API in blocchi da 50
// consecutivi (la rotta in blocco resta quella di sempre). Un blocco che non risponde ferma il giro: si dice quali sono
// andate, quali non si sa e quali non sono partite; da sola la pagina non ritenta mai. Pura, provata in
// expense-group.test.ts.
import { EXPENSE_BATCH_MAX, type ExpenseClassificationBatchResponse } from '@iconweave/contracts';
import type { ApiWrite } from './api-data';
import { batchClassificationState } from './expense-labels';
import type { FormResultRow, FormState } from './form-state';

type Item = ExpenseClassificationBatchResponse['results'][number];
type Failure = Extract<ApiWrite<ExpenseClassificationBatchResponse>, { ok: false }>;

export interface BlocksOutcome {
  results: Item[];
  /** Blocco che non ha risposto come atteso: di queste uscite l'esito non è noto. */
  unknown: string[];
  /** Blocchi non partiti dopo quello fallito. */
  notSent: string[];
  failure: Failure | null;
}

export async function classifyInBlocks(
  ids: readonly string[],
  send: (block: readonly string[]) => Promise<ApiWrite<ExpenseClassificationBatchResponse>>,
  size: number = EXPENSE_BATCH_MAX,
): Promise<BlocksOutcome> {
  const results: Item[] = [];
  for (let start = 0; start < ids.length; start += size) {
    const block = ids.slice(start, start + size);
    const reply = await send(block);
    if (!reply.ok) return { results, unknown: [...block], notSent: ids.slice(start + size), failure: reply };
    results.push(...reply.data.results.map((item) => ({ ...item, index: item.index + start })));
  }
  return { results, unknown: [], notSent: [], failure: null };
}

const uscite = (value: number) => (value === 1 ? '1 uscita' : `${value} uscite`);

/** Esito del giro come stato del modulo: riga per riga, con in cima il conto di tutto. */
export function blocksState(outcome: 'expense' | 'not_expense', blocks: BlocksOutcome, labels: Readonly<Record<string, string>>): FormState {
  const succeeded = blocks.results.filter((item) => item.ok).length;
  const state = batchClassificationState(outcome, { results: blocks.results, succeeded, failed: blocks.results.length - succeeded }, labels);
  const { failure } = blocks;
  if (failure === null) return state;
  // richiesta rifiutata prima di fare qualunque cosa (400 o 422): l'errore di sempre, accanto al campo se c'è
  const rejected = failure.status === 400 || failure.status === 422;
  if (rejected && blocks.results.length === 0) return failure.state;
  const label = (id: string) => (Object.hasOwn(labels, id) ? (labels[id] as string) : 'Uscita');
  const row = (id: string, text: string): FormResultRow => ({
    key: id,
    tone: 'error',
    title: label(id),
    text,
    href: `/banca/movimenti/${encodeURIComponent(id)}`,
    hrefLabel: 'Apri il movimento',
  });
  const unsent = rejected ? [...blocks.unknown, ...blocks.notSent] : blocks.notSent;
  const unknown = rejected ? [] : blocks.unknown;
  const head = [
    `Interrotto: ${uscite(succeeded)} ${succeeded === 1 ? 'classificata' : 'classificate'}, ${blocks.results.length - succeeded} non riuscite`,
    ...(unknown.length > 0 ? [`${uscite(unknown.length)} dall’esito non noto`] : []),
    ...(unsent.length > 0 ? [`${uscite(unsent.length)} non inviate`] : []),
  ].join(', ');
  return {
    status: 'error',
    fieldErrors: {},
    formError: `${head}.`,
    formErrorDetails: [
      ...(failure.state.formError ? [failure.state.formError] : []),
      'Nulla riparte da solo: le uscite ancora nell’elenco qui sotto sono quelle senza un esito, riprova con quelle.',
    ],
    results: [
      ...(state.results ?? []),
      ...unknown.map((id) => row(id, 'Esito non noto: il servizio non ha risposto. Se è ancora nell’elenco non è stata classificata.')),
      ...unsent.map((id) => row(id, 'Non inviata.')),
    ],
  };
}
