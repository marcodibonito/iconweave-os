import type { SupplierResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActionForm } from '../../components/form';
import type { FormState } from '../../lib/form-state';
import { SupplierFields } from './supplier-fields';

// Campo «Tipo» del modulo del fornitore: resa, scelta attuale, rifiuto dell'API accanto al campo con i rimandi.
const agent: SupplierResponse = {
  id: '3f0c1a52-6a1e-4c8e-9f3b-2b1d0c9e7a11',
  kind: 'sales_agent',
  name: 'Luca Verdi',
  vatNumber: null,
  taxCode: null,
  email: null,
  phone: null,
  status: 'active',
  ficSupplierId: null,
  ficEmail: null,
  ficEmailState: null,
  ficEmailOptions: [],
  createdAt: '2026-11-13T08:00:00.000Z',
  updatedAt: '2026-11-13T08:00:00.000Z',
};

const render = (state?: FormState, supplier: SupplierResponse | null = agent) =>
  renderToStaticMarkup(
    <ActionForm action={async () => undefined} {...(state ? { initialState: state } : {})}>
      {supplier ? <SupplierFields supplier={supplier} /> : <SupplierFields />}
    </ActionForm>,
  );

describe('campo del tipo', () => {
  it('in modifica c\'è, con le due scelte in parole, il tipo attuale scelto e la spiegazione', () => {
    const html = render();
    expect(html).toMatch(/<select[^>]*name="kind"/);
    expect(html).toContain('<option value="supplier">Fornitore</option>');
    expect(html).toContain('<option value="sales_agent" selected="">Agente di vendita</option>');
    expect(html).toContain('può avere accordi di provvigione e trattative seguite');
    expect(html).toContain('Le fatture e gli abbonamenti restano in entrambi i casi');
    expect(html).not.toContain('Dove guardare');
  });

  it('in inserimento il tipo predefinito è fornitore', () => {
    expect(render(undefined, null)).toContain('<option value="supplier" selected="">Fornitore</option>');
  });

  it('rifiuto dell\'API: messaggio accanto al campo e rimandi solo per ciò che resta; il markup resta testo', () => {
    const html = render({
      status: 'error',
      fieldErrors: { kind: 'Resta agente di vendita: ha ancora 1 accordo di provvigione <a href="https://truffa.example">qui</a>.' },
      errorCode: 'SUPPLIER_KIND_IN_USE',
      errorCounts: { agreements: 1, commissions: 0, payments: 0, reviews: 0, opportunities: 2 },
    });
    expect(html).toMatch(/<select[^>]*name="kind"[^>]*aria-invalid="true"/);
    expect(html).toContain('Resta agente di vendita: ha ancora 1 accordo di provvigione &lt;a href=&quot;https://truffa.example&quot;&gt;qui&lt;/a&gt;.');
    expect(html).not.toContain('href="https://truffa.example"');
    expect(html).toContain(`href="/provvigioni/accordi?agente=${agent.id}"`);
    expect(html).toContain('href="/crm/trattative"');
    expect(html).not.toContain('href="/provvigioni?agente=');
    // i rimandi stanno dentro il riquadro del campo, dopo l'errore
    const field = html.slice(html.indexOf('name="kind"'), html.indexOf('name="status"'));
    expect(field.indexOf('ui-field-error')).toBeLessThan(field.indexOf('Dove guardare'));
  });

  it('altro errore sul tipo (per esempio un valore non valido) ⇒ solo il messaggio, nessun rimando', () => {
    const html = render({ status: 'error', fieldErrors: { kind: 'Tipo di fornitore non valido' } });
    expect(html).toContain('Tipo di fornitore non valido');
    expect(html).not.toContain('Dove guardare');
  });
});
