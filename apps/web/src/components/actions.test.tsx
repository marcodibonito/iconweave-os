import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_ACTION_DENIED, DEMO_ACTION_UNCERTAIN, DEMO_ACTIONS } from '../app/anteprima-stile/actions-preview-data';
import { ActionDetailView, ActionsTable, actionHref } from './actions';

// Le azioni logiche nell'interfaccia (puntata 61): incerte evidenziate, payload come testo semplice, verifica solo
// quando l'API la ammette e altrimenti il motivo, rimandi ai record.
const render = (node: ReactElement): string => renderToStaticMarkup(node);

describe('elenco', () => {
  it('incerte evidenziate (in rosso oltre 24 ore), stato in parole, operazione tolta con l’etichetta di sempre', () => {
    const html = render(<ActionsTable items={DEMO_ACTIONS} caption="Azioni" />);
    expect(html).toContain('gov-row-overdue');
    expect(html).toContain('gov-row-uncertain');
    expect(html).toContain('Esito incerto');
    expect(html).toContain('In attesa del consenso');
    expect(html).toContain('Negata');
    expect(html).toContain('Operazione non più nel registro');
    expect(html).toContain(`href="${actionHref(DEMO_ACTIONS[0]?.logicalActionId ?? '')}"`);
  });

  it('l’indirizzo della scheda codifica l’azione logica', () => {
    expect(actionHref('calendar:create:x:1')).toBe('/impostazioni/azioni/calendar%3Acreate%3Ax%3A1');
  });
});

describe('scheda', () => {
  it('incerta: comando di verifica presente, payload come testo, impronta copiabile, rimandi', () => {
    const html = render(<ActionDetailView action={DEMO_ACTION_UNCERTAIN} verification={<button type="button">VERIFICA</button>} />);
    expect(html).toContain('VERIFICA');
    expect(html).not.toContain('<b>da pagare</b>');
    expect(html).toContain('&lt;b&gt;da pagare&lt;/b&gt;');
    expect(html).not.toContain('href="https://example.test');
    expect(html).toContain(DEMO_ACTION_UNCERTAIN.payloadHash ?? '');
    expect(html).toContain('Copia l');
    expect(html).toContain('/calendario/scadenze/');
    expect(html).toContain(`/impostazioni/registro/${DEMO_ACTION_UNCERTAIN.ledgerId}`);
    expect(html).toContain('Decisione del Governor');
  });

  it('negata: nessun comando, il motivo, la regola, nessun payload', () => {
    const html = render(<ActionDetailView action={DEMO_ACTION_DENIED} verification={<button type="button">VERIFICA</button>} />);
    expect(html).not.toContain('VERIFICA');
    expect(html).toContain('non è mai arrivata al registro');
    expect(html).toContain('CAPABILITY_MISSING');
    expect(html).toContain('Il payload non c’è');
  });
});
