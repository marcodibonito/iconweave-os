import type { AgentReportPreflightResponse, AgentReportScheduleResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_REPORT_PREFLIGHT,
  DEMO_REPORT_PREFLIGHT_BUDGET,
  DEMO_REPORT_PREFLIGHT_PENDING,
  DEMO_SCHEDULE_OFF,
  DEMO_SCHEDULE_ON,
} from '../app/anteprima-stile/reports-preview-data';
import { scheduleAnchor } from '../lib/report-schedule-labels';
import {
  type CardRead,
  hashTargetId,
  readOpenTaskParam,
  REPORT_TASK_CARD_PARAM,
  reportTaskCardHref,
  type TaskCardFacts,
  taskCardOpen,
  taskCardStatus,
} from '../lib/report-task-card';
import { CollapsibleCard } from './collapsible-card';
import { ReportTaskCard } from './report-task-card';

// Schede dei compiti in `/rapporti` (22/11/2026): chiuse per difetto, con il nome e lo stato in breve nella riga chiusa;
// si aprono da sole con un rapporto in corso, con l'anteprima o l'esito della loro pianificazione, con il rimando che le
// nomina e con una lettura non riuscita.
const TASK = 'cto.system_report' as const;
const SCHEDULE_OFF: CardRead<AgentReportScheduleResponse> = { kind: 'ok', data: DEMO_SCHEDULE_OFF };
const SCHEDULE_ON: CardRead<AgentReportScheduleResponse> = { kind: 'ok', data: { ...DEMO_SCHEDULE_ON, taskKey: TASK } };
const READY: CardRead<AgentReportPreflightResponse> = { kind: 'ok', data: DEMO_REPORT_PREFLIGHT };
const PENDING: CardRead<AgentReportPreflightResponse> = { kind: 'ok', data: DEMO_REPORT_PREFLIGHT_PENDING };
const BLOCKED: CardRead<AgentReportPreflightResponse> = { kind: 'ok', data: DEMO_REPORT_PREFLIGHT_BUDGET };
const action = async () => undefined;

const facts = (over: Partial<TaskCardFacts> = {}): TaskCardFacts => ({
  taskKey: TASK,
  preflight: READY,
  schedule: SCHEDULE_OFF,
  previewTaskKey: null,
  openTaskKey: null,
  ...over,
});

const render = (over: Partial<TaskCardFacts> = {}): string => {
  const all = facts(over);
  return renderToStaticMarkup(
    <ReportTaskCard taskKey={all.taskKey} preflight={all.preflight} schedule={all.schedule} open={taskCardOpen(all)} action={action}>
      <section id={scheduleAnchor(all.taskKey)}>Pianificazione</section>
    </ReportTaskCard>,
  );
};

/** La riga chiusa: il contenuto del `summary`. */
const summaryOf = (html: string): string => /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(html)?.[1] ?? '';
const isOpen = (html: string): boolean => /^<details[^>]*\sopen=""/.test(html);

describe('quando la scheda del compito si apre da sola', () => {
  it('chiusa per difetto: nessun rapporto in corso, nessuna anteprima, nessun esito, letture riuscite', () => {
    expect(taskCardOpen(facts())).toBe(false);
    const html = render();
    expect(html.startsWith('<details')).toBe(true);
    expect(isOpen(html)).toBe(false);
  });

  it('aperta con un rapporto in corso', () => {
    expect(taskCardOpen(facts({ preflight: PENDING }))).toBe(true);
    expect(isOpen(render({ preflight: PENDING }))).toBe(true);
  });

  it("aperta con l'anteprima della sua pianificazione, chiusa con quella di un altro compito", () => {
    expect(isOpen(render({ previewTaskKey: TASK }))).toBe(true);
    expect(isOpen(render({ previewTaskKey: 'ceo.briefing' }))).toBe(false);
  });

  it("aperta con l'esito o il rimando che la nomina (?scheda=), chiusa se nomina un altro compito", () => {
    expect(isOpen(render({ openTaskKey: TASK }))).toBe(true);
    expect(isOpen(render({ openTaskKey: 'rnd.weekly_review' }))).toBe(false);
  });

  it('aperta con una lettura non riuscita, della verifica o della pianificazione', () => {
    expect(isOpen(render({ preflight: { kind: 'failed' } }))).toBe(true);
    expect(isOpen(render({ schedule: { kind: 'failed' } }))).toBe(true);
  });
});

describe('riga chiusa della scheda', () => {
  it('il titolo del compito è l’intestazione e la freccia è decorativa, dentro il summary nativo', () => {
    const summary = summaryOf(render());
    expect(summary).toContain('<h2 class="ui-card-title ui-collapsible-title">Rapporto tecnico del CTO</h2>');
    expect(summary).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(summary).not.toContain('<button');
    expect(summary).not.toContain('<a ');
  });

  it('dice se può partire e se la pianificazione è spenta o accesa', () => {
    expect(summaryOf(render())).toContain('Può partire');
    expect(summaryOf(render())).toContain('Pianificazione spenta');
    expect(summaryOf(render({ schedule: SCHEDULE_ON }))).toContain('Pianificazione accesa');
    expect(summaryOf(render({ preflight: BLOCKED }))).toContain('Richiesta spenta');
  });

  it('con un rapporto in corso lo dice al posto della richiesta', () => {
    const summary = summaryOf(render({ preflight: PENDING }));
    expect(summary).toContain('Rapporto in preparazione');
    expect(summary).not.toContain('Può partire');
    expect(summary).not.toContain('Richiesta spenta');
    expect(taskCardStatus({ preflight: { kind: 'ok', data: { ...DEMO_REPORT_PREFLIGHT_PENDING, pending: { ...DEMO_REPORT_PREFLIGHT_PENDING.pending!, status: 'queued' } } }, schedule: SCHEDULE_OFF })[0]).toEqual({
      label: 'Rapporto in coda',
      tone: 'medium',
    });
  });

  it('una lettura non riuscita ha la sua etichetta d’errore', () => {
    expect(summaryOf(render({ preflight: { kind: 'failed' } }))).toContain('Verifica non riuscita');
    expect(summaryOf(render({ schedule: { kind: 'failed' } }))).toContain('Pianificazione non letta');
  });
});

describe('dentro la scheda nulla cambia', () => {
  it('intro, verifica, pulsante e pianificazione stanno nel corpo, anche da chiusa', () => {
    const html = render();
    const body = html.slice(html.indexOf('</summary>'));
    expect(body).toContain('ui-collapsible-body');
    expect(body).toContain('card-note');
    expect(body).toContain('report-request');
    expect(body).toContain(`id="${scheduleAnchor(TASK)}"`);
  });

  it('senza verifica resta l’avviso di prima', () => {
    expect(render({ preflight: { kind: 'failed' } })).toContain('Non riesco a sapere ora chi scriverebbe');
  });

  it('la scheda comprimibile resta una scheda bianca (.ui-card) e accetta le classi della griglia', () => {
    const html = renderToStaticMarkup(
      <CollapsibleCard title="Titolo" className="span-12">
        <p>Contenuto</p>
      </CollapsibleCard>,
    );
    expect(html).toMatch(/^<details class="ui-card ui-collapsible-card span-12">/);
    expect(html).not.toContain('ui-collapsible-status');
  });
});

describe("parametro e rimando della scheda", () => {
  it('legge solo un compito con una scheda in /rapporti', () => {
    expect(REPORT_TASK_CARD_PARAM).toBe('scheda');
    expect(readOpenTaskParam('rnd.weekly_review')).toBe('rnd.weekly_review');
    expect(readOpenTaskParam(['ceo.briefing', 'cto.system_report'])).toBe('ceo.briefing');
    expect(readOpenTaskParam('cmo.lead_qualification')).toBeNull();
    expect(readOpenTaskParam('<script>')).toBeNull();
    expect(readOpenTaskParam(undefined)).toBeNull();
  });

  it('il rimando porta il compito nell’indirizzo e l’ancora della pianificazione', () => {
    expect(reportTaskCardHref('rnd.weekly_review')).toBe('/rapporti?scheda=rnd.weekly_review#pianificazione-rnd-weekly_review');
  });

  it("l'ancora dell'indirizzo si legge senza eccezioni", () => {
    expect(hashTargetId('#pianificazione-ceo-briefing')).toBe('pianificazione-ceo-briefing');
    expect(hashTargetId('')).toBeNull();
    expect(hashTargetId('#')).toBeNull();
    expect(hashTargetId('#%E0%A4%A')).toBeNull();
  });
});
