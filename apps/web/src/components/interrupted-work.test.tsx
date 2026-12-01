import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_INTERRUPTED_ITEMS, DEMO_INTERRUPTED_REPORT, DEMO_INTERRUPTED_SUMMARY } from '../app/anteprima-stile/interrupted-work-preview-data';
import { InterruptedReportSection, InterruptedWorkCounts, InterruptedWorkTable } from './interrupted-work';

// T05, T12 · Componenti della ripresa: tabella a schede con le etichette, chi riprende ed effetto in parole, comando solo
// sul rapporto riprendibile, rimandi a registro e riconciliazione, sezione della scheda di un rapporto interrotto.

const noop = async () => undefined;
const render = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/ /g, ' ');

describe('T05, T12 · componenti della ripresa', () => {
  it('tabella: forma a schede, quattro casi in parole, un solo «Chiedi di nuovo», rimandi al registro', () => {
    const html = render(<InterruptedWorkTable items={DEMO_INTERRUPTED_ITEMS} resumeAction={() => noop} caption="Prova" />);
    expect(html).toContain('ui-card-table interrupted-table');
    expect(html).toContain('Chi lo riprende: Tu: niente riparte da solo');
    expect(html).toContain('Effetto possibile: ');
    for (const label of ['data-label="Quando"', 'data-label="Che cosa"', 'data-label="Perché"', 'data-label="Stato e comandi"']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('Worker fermato');
    expect(html).toContain('Worker perso');
    expect(html).toContain('Esito incerto');
    expect(html).toContain('Possibile effetto esterno');
    expect(html).toContain('Possibile costo del modello');
    expect(html).toContain('da oltre 24 ore');
    // un solo modulo: il rapporto riprendibile (il pulsante e la conferma dicono «Chiedi di nuovo»)
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html).toContain('/impostazioni/registro/00000000-0000-4000-8000-00000000f104');
    expect(html).toContain('/impostazioni/registro/00000000-0000-4000-8000-00000000f105');
    expect(html).toContain('Apri l’esecuzione che l’ha ripreso');
  });

  it('senza azione (anteprima) il comando non compare', () => {
    expect(render(<InterruptedWorkTable items={DEMO_INTERRUPTED_ITEMS} resumeAction={null} caption="Prova" />)).not.toContain('<form');
  });

  it('riepilogo con le aperte da oltre 24 ore', () => {
    const html = render(<InterruptedWorkCounts summary={DEMO_INTERRUPTED_SUMMARY} />);
    expect(html).toContain('Aperte da oltre 24 ore');
    expect(html).toContain('Interruzioni negli ultimi 30 giorni');
  });

  it('scheda del rapporto: interrotto ⇒ spiegazione e «Chiedi di nuovo»; già ripreso ⇒ rimando; ripresa ⇒ rimando al vecchio', () => {
    const open = render(<InterruptedReportSection report={DEMO_INTERRUPTED_REPORT} action={noop} />);
    expect(open).toContain('non lo ha riprovato da solo');
    expect(open).toContain('Chiedi di nuovo');
    const done = render(<InterruptedReportSection report={{ ...DEMO_INTERRUPTED_REPORT, resumedByReportId: 'nuovo' }} action={noop} />);
    expect(done).toContain('/rapporti/nuovo');
    expect(done).not.toContain('<form');
    const fresh = render(
      <InterruptedReportSection report={{ ...DEMO_INTERRUPTED_REPORT, status: 'queued', outcomeCode: null, resumesReportId: 'vecchio' } as never} action={noop} />,
    );
    expect(fresh).toContain('/rapporti/vecchio');
    expect(render(<InterruptedReportSection report={{ ...DEMO_INTERRUPTED_REPORT, outcomeCode: 'OUTPUT_INVALID' }} action={noop} />)).toBe('');
  });
});
