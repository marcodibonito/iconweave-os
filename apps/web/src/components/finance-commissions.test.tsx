import type { FinanceCommissionAgent, FinanceCommissions } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommissionsBlock, CommissionsKeyFigure } from './finance-commissions';

// Blocco delle provvigioni nel cruscotto e numero principale, resi come testo: vuoto, un agente, più agenti con gli
// altri contati, residuo negativo in rosso con il meno, esami aperti, rimandi; numero principale solo se c'è da pagare.

const render = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/[\u00a0\u202f]|&nbsp;/g, ' ');

const agent = (name: string, fields: Partial<FinanceCommissionAgent> = {}): FinanceCommissionAgent => ({
  supplierId: `id-${name}`,
  name,
  accrued: '0.00',
  reversed: '0.00',
  paid: '0.00',
  payable: '0.00',
  pending: '0.00',
  residual: '0.00',
  toPay: '0.00',
  toRecover: '0.00',
  rows: 1,
  payableRows: 0,
  pendingRows: 0,
  anomalies: 0,
  link: { list: 'commissions', query: { supplierId: `id-${name}` } },
  ...fields,
});

const block = (fields: Partial<FinanceCommissions> = {}): FinanceCommissions => ({
  toPay: { amount: '0.00', rows: 0, agents: 0, link: { list: 'commissions', query: { status: 'payable' } } },
  pending: { amount: '0.00', rows: 0, agents: 0, link: { list: 'commissions', query: { status: 'accrued' } } },
  toRecover: { amount: '0.00', agents: 0 },
  agents: [],
  otherAgents: { count: 0, toPay: '0.00', pending: '0.00', toRecover: '0.00' },
  openReviews: { count: 0, link: { list: 'commission_reviews', query: { status: 'open' } } },
  anomalies: 0,
  links: { commissions: { list: 'commissions', query: {} }, payments: { list: 'commission_payments', query: {} } },
  basis: { codes: ['COMMISSIONS_SAME_AS_SUMMARY'], text: 'Stessi numeri del riepilogo per agente.', counted: 0, missingDocuments: 0, excluded: [] },
  ...fields,
});

describe('blocco delle provvigioni', () => {
  it('vuoto: frase senza numeri inventati, rimandi e «Registra un pagamento già eseguito», nessun avviso', () => {
    const html = render(<CommissionsBlock commissions={block()} />);
    expect(html).toContain('id="provvigioni"');
    expect(html).toContain('Provvigioni agli agenti');
    expect(html).toContain('Nessuna provvigione maturata');
    expect(html).not.toContain('Per agente');
    expect(html).toContain('href="/provvigioni/pagamenti/nuovo"');
    expect(html).toContain('Registra un pagamento già eseguito');
    expect(html).toContain('href="/provvigioni/pagamenti"');
    expect(html).toContain('href="/provvigioni"');
    expect(html).not.toContain('da esaminare');
    expect(html).toContain('Cosa conta');
  });

  it('un agente: da pagare, non ancora pagabile, da restituire a zero, rimando alla sua scheda filtrata', () => {
    const html = render(
      <CommissionsBlock
        commissions={block({
          toPay: { amount: '80.00', rows: 2, agents: 1, link: { list: 'commissions', query: { status: 'payable' } } },
          pending: { amount: '50.00', rows: 1, agents: 1, link: { list: 'commissions', query: { status: 'accrued' } } },
          agents: [agent('Agente Alfa', { toPay: '80.00', payable: '80.00', pending: '50.00', residual: '130.00', payableRows: 2, pendingRows: 1, rows: 3 })],
        })}
      />,
    );
    expect(html).toContain('Da pagare adesso');
    expect(html).toContain('80,00 €');
    expect(html).toContain('2 righe liquidabili · 1 agente');
    expect(html).toContain('Maturato, non ancora pagabile');
    expect(html).toContain('non è ancora un debito');
    expect(html).toContain('Nessuna somma da restituire');
    expect(html).toContain('href="/provvigioni?agente=id-Agente+Alfa"');
    expect(html).toContain('href="/provvigioni?stato=payable"');
    expect(html).toContain('href="/provvigioni?stato=accrued"');
  });

  it('residuo negativo: da restituire a parte (in evidenza) e residuo in rosso con il meno; più agenti e gli altri contati', () => {
    const html = render(
      <CommissionsBlock
        commissions={block({
          toPay: { amount: '80.00', rows: 2, agents: 1, link: { list: 'commissions', query: { status: 'payable' } } },
          toRecover: { amount: '30.00', agents: 1 },
          agents: [
            agent('Agente Alfa', { toPay: '80.00', payable: '80.00', residual: '80.00', anomalies: 2 }),
            agent('Agente Beta', { toRecover: '30.00', residual: '-30.00' }),
          ],
          otherAgents: { count: 3, toPay: '12.00', pending: '4.00', toRecover: '0.00' },
          openReviews: { count: 1, link: { list: 'commission_reviews', query: { status: 'open' } } },
          anomalies: 2,
        })}
      />,
    );
    expect(html).toContain('Da farsi restituire');
    expect(html).toContain('<span class="cm-owed">30,00 €</span>');
    expect(html).toContain('non sottratte dal da pagare');
    // residuo negativo: meno tipografico e rosso, mai compensato con gli altri
    expect(html).toContain('<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>30,00 €</span>');
    expect(html).toContain('Altri 3 agenti: da pagare 12,00 €');
    expect(html).toContain('1 nota di credito da esaminare');
    expect(html).toContain('href="/provvigioni/da-esaminare"');
    expect(html).toContain('2 anomalie');
    expect(html.indexOf('Agente Alfa')).toBeLessThan(html.indexOf('Agente Beta'));
  });
});

describe('numero principale «Provvigioni da pagare»', () => {
  it('compare con il da pagare e il rimando al blocco', () => {
    const html = render(
      <CommissionsKeyFigure commissions={block({ toPay: { amount: '80.00', rows: 2, agents: 1, link: { list: 'commissions', query: { status: 'payable' } } } })} />,
    );
    expect(html).toContain('Provvigioni da pagare');
    expect(html).toContain('80,00 €');
    expect(html).toContain('1 agente · 2 righe liquidabili');
    expect(html).toContain('href="#provvigioni"');
  });

  it('non occupa spazio se il da pagare è zero', () => {
    expect(render(<CommissionsKeyFigure commissions={block()} />)).toBe('');
    expect(render(<CommissionsKeyFigure commissions={block({ toRecover: { amount: '30.00', agents: 1 } })} />)).toBe('');
  });
});
