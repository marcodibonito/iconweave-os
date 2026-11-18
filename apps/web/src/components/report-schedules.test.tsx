import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_SCHEDULE_OFF, DEMO_SCHEDULE_ON, DEMO_SCHEDULE_PREVIEW } from '../app/anteprima-stile/reports-preview-data';
import { ReportOriginPill, ReportSchedulePanel } from './report-schedules';

// Pannello della pianificazione: stato in parole, numeri dell'API così come arrivano, anteprima prima del salvataggio.

const noop = async () => undefined;

describe('pannello della pianificazione', () => {
  it('accesa: ora, giorni, prossima esecuzione, stima, ultimo turno con il rimando, spegnimento', () => {
    const html = renderToStaticMarkup(<ReportSchedulePanel schedule={DEMO_SCHEDULE_ON} preflight={null} preview={null} previewError={null} action={noop} />);
    expect(html).toContain('Accesa');
    expect(html).toContain('07:30 (ora di Roma), dal lunedì al venerdì');
    expect(html).toContain('giovedì 19 novembre alle 07:30');
    expect(html).toContain('Fino a 2,00 € per 8 esecuzioni');
    expect(html).toContain(`href="/rapporti/${DEMO_SCHEDULE_ON.lastTurn?.report?.id}"`);
    expect(html).toContain('Spegni la pianificazione');
    expect(html).toContain('name="pianifica" value="ceo.briefing"');
    expect(html).toContain('Nessun recupero');
  });

  it('mai pianificata: valori proposti nel modulo, blocchi con i rimandi, turno saltato con il motivo', () => {
    const html = renderToStaticMarkup(<ReportSchedulePanel schedule={DEMO_SCHEDULE_OFF} preflight={null} preview={null} previewError={null} action={noop} />);
    expect(html).toContain('Spenta');
    expect(html).toContain('proposti');
    expect(html).toContain('value="08:00"');
    expect(html).toContain('Manca il tetto di spesa');
    expect(html).toContain('href="/impostazioni/modelli/spesa"');
    expect(html).toContain('non c’era un tetto di spesa');
    expect(html).not.toContain('Spegni la pianificazione');
  });

  it('anteprima: i numeri dell’API e il salvataggio con i valori nascosti', () => {
    const html = renderToStaticMarkup(
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_ON} preflight={null} preview={DEMO_SCHEDULE_PREVIEW} previewError={null} action={noop} />,
    );
    expect(html).toContain('Controlla prima di accendere');
    expect(html).toContain('sabato 21 novembre alle 08:00');
    expect(html).toContain('Fino a 0,50 € per 2 esecuzioni');
    expect(html).toContain('name="time" value="08:00"');
    expect(html).toContain('name="weekdays" value="6"');
    expect(html).toContain('name="expectedVersion" value="2"');
    expect(html).not.toContain('name="pianifica"');
  });

  it('origine con la parola', () => {
    expect(renderToStaticMarkup(<ReportOriginPill origin="scheduled" />)).toContain('Pianificato');
    expect(renderToStaticMarkup(<ReportOriginPill origin="manual" />)).toContain('Chiesto a mano');
  });
});
