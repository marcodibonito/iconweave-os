import { INTERNAL_TRANSFER_BATCH_MAX } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_TRANSFER_BATCH_RESPONSE, DEMO_TRANSFER_PROPOSALS } from '../app/anteprima-stile/bank-preview-data';
import { prepare } from '../lib/crm-forms';
import type { FormState } from '../lib/form-state';
import { internalTransferBatchSpec } from '../lib/internal-transfer-forms';
import { batchPairs, batchTransferState, proposalPairValue } from '../lib/internal-transfer-labels';
import { PairCheckbox, TransferSelection, transferConfirmText } from './internal-transfer-batch';
import { proposalColumns } from './internal-transfers';
import { DataTable } from './ui';

// Giroconti confermati in blocco (puntata 99), con i dati dell'anteprima (inventati).

const action = async (): Promise<FormState> => ({ status: 'idle', fieldErrors: {} });
const proposals = DEMO_TRANSFER_PROPOSALS.items;
const pairs = batchPairs(proposals);
const table = <DataTable caption="Proposte" rows={proposals} columns={proposalColumns(false)} rowKey={(row) => proposalPairValue(row)} />;

describe('giroconti in blocco', () => {
  it('casella solo sulle coppie non ambigue, nessuna spuntata, nessun campo nascosto', () => {
    const html = renderToStaticMarkup(
      <TransferSelection items={pairs} shown={proposals.length} confirmAction={action}>
        {table}
      </TransferSelection>,
    );
    expect(pairs).toHaveLength(1);
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).not.toMatch(/checked/);
    expect(html).not.toContain('name="coppia"');
    expect(html).toContain('Seleziona tutte quelle mostrate (1)');
    expect(html).toContain('Una proposta da scegliere non ha la casella');
  });

  it('fuori dalla selezione nessuna casella; senza coppie nessun modulo', () => {
    expect(renderToStaticMarkup(<PairCheckbox value="a|b" label="x" />)).toBe('');
    expect(renderToStaticMarkup(table)).not.toContain('checkbox');
    const html = renderToStaticMarkup(
      <TransferSelection items={[]} shown={0} confirmAction={action}>
        vuoto
      </TransferSelection>,
    );
    expect(html).toBe('vuoto');
  });

  it('la conferma ripete il numero e la somma esatta', () => {
    const picked = [
      { value: 'a', amount: '0.10', currency: 'EUR', label: 'a' },
      { value: 'b', amount: '0.20', currency: 'EUR', label: 'b' },
    ];
    const text = transferConfirmText(picked);
    expect(text.title).toContain('2 giroconti');
    expect(text.message).toContain('2 coppie per 0,30');
  });

  it('modulo: coppie lette, valori rotti e oltre il tetto rifiutati', () => {
    const data = new FormData();
    data.append('coppia', pairs[0]?.value ?? '');
    const good = prepare(internalTransferBatchSpec, data);
    expect(good.ok && good.input.pairs[0]?.outgoingTransactionId).toBe(proposals[0]?.outgoing.transactionId);
    data.append('coppia', 'senza-barra');
    expect(prepare(internalTransferBatchSpec, data).ok).toBe(false);
    expect(prepare(internalTransferBatchSpec, new FormData()).ok).toBe(false);
    const many = new FormData();
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    for (let n = 0; n <= INTERNAL_TRANSFER_BATCH_MAX; n += 1) many.append('coppia', `${id(n * 2)}|${id(n * 2 + 1)}`);
    expect(prepare(internalTransferBatchSpec, many).ok).toBe(false);
  });

  it('esito riga per riga, col motivo; tutte fallite ⇒ errore', () => {
    const state = batchTransferState(DEMO_TRANSFER_BATCH_RESPONSE, { [pairs[0]?.value ?? '']: 'Coppia scelta' });
    expect(state.status).toBe('success');
    expect(state.message).toBe('1 giroconto confermato, 1 coppia non riuscita.');
    expect(state.results?.map((row) => row.tone)).toEqual(['success', 'error']);
    expect(state.results?.[0]?.title).toBe('Coppia scelta');
    expect(state.results?.[1]?.text).toContain('altro giroconto');
    const failed = batchTransferState({ results: [{ ...DEMO_TRANSFER_BATCH_RESPONSE.results[1]!, code: 'INTERNAL_TRANSFER_INVALID', reasons: ['AMOUNT_MISMATCH'] }], succeeded: 0, failed: 1 }, {});
    expect(failed.status).toBe('error');
    expect(failed.results?.[0]?.text).toContain('gli importi non sono uguali');
  });
});
