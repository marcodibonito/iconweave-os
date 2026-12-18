import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_REPORT_PREFLIGHT_BUDGET, DEMO_SCHEDULE_OFF, DEMO_SCHEDULE_ON, DEMO_SCHEDULE_PREVIEW, DEMO_SCHEDULE_SKIPPED_OTHER, DEMO_SCHEDULE_SKIPPED_OWNER, DEMO_SKIPPED_HOME_NOW } from '../app/anteprima-stile/reports-preview-data';
import { skippedTurnToday } from '../lib/report-schedule-labels';
import { NoReportToday, ReportOriginPill, ReportSchedulePanel } from './report-schedules';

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

  it('turno saltato per la spesa: motivo, che cosa fare e rimandi; chi si scioglie da solo lo dice', () => {
    const owner = renderToStaticMarkup(
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_SKIPPED_OWNER} preflight={DEMO_REPORT_PREFLIGHT_BUDGET} preview={null} previewError={null} action={noop} />,
    );
    expect(owner).toContain('saltato, un solo rapporto potrebbe costare più del tetto per chiamata');
    expect(owner).toContain('Aspettare non basta');
    expect(owner).toContain('href="/impostazioni/modelli"');
    expect(owner).toContain('il turno salterebbe');
    const other = renderToStaticMarkup(<ReportSchedulePanel schedule={DEMO_SCHEDULE_SKIPPED_OTHER} preflight={null} preview={null} previewError={null} action={noop} />);
    expect(other).toContain('ripartono da soli');
    // Spenta: nessuna promessa di ripartire.
    const off = renderToStaticMarkup(<ReportSchedulePanel schedule={{ ...DEMO_SCHEDULE_SKIPPED_OTHER, enabled: false }} preflight={null} preview={null} previewError={null} action={noop} />);
    expect(off).not.toContain('ripartono da soli');
  });

  it('Home: il turno di oggi saltato col motivo e il rimando alla sua scheda; altrimenti il rimando per chiederlo', () => {
    const render = (now: Date) =>
      renderToStaticMarkup(
        <NoReportToday title="Nessun briefing di oggi" text="Lo scrive il CEO." askLabel="Chiedi il briefing" skipped={skippedTurnToday([DEMO_SCHEDULE_SKIPPED_OWNER], 'ceo.briefing', now)} />,
      );
    const today = render(DEMO_SKIPPED_HOME_NOW);
    expect(today).toContain('Il turno pianificato di oggi è saltato: un solo rapporto potrebbe costare più del tetto per chiamata.');
    expect(today).toContain('href="/rapporti?scheda=ceo.briefing#');
    expect(today).not.toContain('Chiedi il briefing');
    const tomorrow = render(new Date(DEMO_SKIPPED_HOME_NOW.getTime() + 86_400_000));
    expect(tomorrow).toContain('Chiedi il briefing');
    expect(tomorrow).not.toContain('saltato');
  });

  it('origine con la parola', () => {
    expect(renderToStaticMarkup(<ReportOriginPill origin="scheduled" />)).toContain('Pianificato');
    expect(renderToStaticMarkup(<ReportOriginPill origin="manual" />)).toContain('Chiesto a mano');
  });
});
