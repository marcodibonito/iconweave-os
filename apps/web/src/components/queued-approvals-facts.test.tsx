import {
  briefingFactsSchema,
  briefingStoredFactsSchema,
  eveningReportFactsSchema,
  systemReportFactsSchema,
  systemReportStoredFactsSchema,
  taskPlanningFactsSchema,
  taskPlanningStoredFactsSchema,
} from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BRIEFING_FACTS,
  DEMO_EVENING_FACTS,
  DEMO_REPORT_FACTS,
  DEMO_REPORT_FACTS_V1,
} from '../app/anteprima-stile/reports-preview-data';
import { DEMO_PLANNING_FACTS, DEMO_PLANNING_FACTS_V1 } from '../app/anteprima-stile/tasks-preview-data';
import {
  BRIEFING_FACT_FIELD_TEXT,
  FACT_FIELD_TEXT,
  PLANNING_FIELD_TEXT,
  PLANNING_QUEUE_NOT_DISTINGUISHED_NOTE,
  QUEUE_NOT_DISTINGUISHED_NOTE,
  queueNoteFor,
} from '../lib/agent-report-labels';
import { EVENING_FACT_FIELD_TEXT } from '../lib/evening-report-labels';
import { ReportFacts } from './agent-reports';

// Puntata 68: i dati inviati di briefing, sera e CTO dicono «in attesa della tua decisione» (solo le presentate) e «in
// coda per il tetto giornaliero» con il giorno previsto; i rapporti salvati con la versione 1 si mostrano come prima,
// con la nota che allora le richieste in coda non erano distinte.

const asRecord = (value: unknown) => value as Record<string, unknown>;

describe('dati inviati: richieste presentate e in coda', () => {
  it('le etichette dicono «in attesa della tua decisione» e «in coda per il tetto giornaliero», con il giorno previsto', () => {
    for (const labels of [FACT_FIELD_TEXT, BRIEFING_FACT_FIELD_TEXT, EVENING_FACT_FIELD_TEXT]) {
      expect(labels['approvals.pending']).toMatch(/^In attesa della tua decisione/);
      expect(labels['approvals.queued']).toBe('In coda per il tetto giornaliero');
      expect(labels['approvals.oldestQueuedHours']).toBe('Ore dalla più vecchia in coda');
      expect(labels['approvals.lastQueuedExpectedDay']).toBe('Giorno previsto per l’ultima in coda');
    }
  });

  it('i dati dimostrativi sono alla versione 2; quello vecchio alla versione 1 si rilegge', () => {
    expect(briefingFactsSchema.safeParse(DEMO_BRIEFING_FACTS).success).toBe(true);
    expect(eveningReportFactsSchema.safeParse(DEMO_EVENING_FACTS).success).toBe(true);
    expect(systemReportFactsSchema.safeParse(DEMO_REPORT_FACTS).success).toBe(true);
    expect(systemReportFactsSchema.safeParse(DEMO_REPORT_FACTS_V1).success).toBe(false);
    expect(systemReportStoredFactsSchema.safeParse(DEMO_REPORT_FACTS_V1).success).toBe(true);
    expect(briefingStoredFactsSchema.safeParse(DEMO_BRIEFING_FACTS).success).toBe(true);
  });

  it('la nota compare solo per i tre compiti e solo con la versione 1', () => {
    expect(queueNoteFor('cto.system_report', asRecord(DEMO_REPORT_FACTS_V1))).toBe(QUEUE_NOT_DISTINGUISHED_NOTE);
    expect(queueNoteFor('ceo.briefing', { schemaVersion: 1 })).toBe(QUEUE_NOT_DISTINGUISHED_NOTE);
    expect(queueNoteFor('ceo.evening_report', { schemaVersion: 1 })).toBe(QUEUE_NOT_DISTINGUISHED_NOTE);
    expect(queueNoteFor('cto.system_report', asRecord(DEMO_REPORT_FACTS))).toBeNull();
    expect(queueNoteFor('ceo.briefing', asRecord(DEMO_BRIEFING_FACTS))).toBeNull();
    expect(queueNoteFor('cmo.lead_qualification', { schemaVersion: 1 })).toBeNull();
    expect(queueNoteFor('ceo.task_planning', { schemaVersion: 1 })).toBe(PLANNING_QUEUE_NOT_DISTINGUISHED_NOTE);
    expect(queueNoteFor('ceo.task_planning', asRecord(DEMO_PLANNING_FACTS))).toBeNull();
    expect(queueNoteFor('ceo.briefing', {})).toBeNull();
    expect(queueNoteFor('ceo.briefing', null)).toBeNull();
    expect(QUEUE_NOT_DISTINGUISHED_NOTE).toContain('Allora le richieste in coda non erano distinte');
    expect(PLANNING_QUEUE_NOT_DISTINGUISHED_NOTE).toContain('Allora le richieste in coda non erano distinte');
  });

  it('la scheda dei dati mostra la coda col giorno previsto (versione 2) o la nota (versione 1)', () => {
    const v2 = renderToStaticMarkup(<ReportFacts input={asRecord(DEMO_EVENING_FACTS)} inputHash={null} taskKey="ceo.evening_report" />);
    expect(v2).toContain('In coda per il tetto giornaliero');
    expect(v2).toContain('Giorno previsto per l’ultima in coda');
    expect(v2).toContain('Giorno previsto per l’ultima in coda</dt><dd><span class="approval-scalar">21 nov 2026<');
    expect(v2).not.toContain('non erano distinte');

    const brief = renderToStaticMarkup(<ReportFacts input={asRecord(DEMO_BRIEFING_FACTS)} inputHash={null} taskKey="ceo.briefing" />);
    expect(brief).toContain('In attesa della tua decisione');
    expect(brief).toContain('In coda per il tetto giornaliero');

    const v1 = renderToStaticMarkup(<ReportFacts input={asRecord(DEMO_REPORT_FACTS_V1)} inputHash={null} taskKey="cto.system_report" />);
    expect(v1).toContain('Allora le richieste in coda non erano distinte');
    expect(v1).toContain('In attesa della tua decisione');
    expect(v1).not.toContain('In coda per il tetto giornaliero');
  });

  it('proposte di compito del CEO (puntata 73): stesse parole del briefing, giorno previsto, nota per la versione 1', () => {
    expect(taskPlanningFactsSchema.safeParse(DEMO_PLANNING_FACTS).success).toBe(true);
    expect(taskPlanningFactsSchema.safeParse(DEMO_PLANNING_FACTS_V1).success).toBe(false);
    expect(taskPlanningStoredFactsSchema.safeParse(DEMO_PLANNING_FACTS_V1).success).toBe(true);
    expect(PLANNING_FIELD_TEXT['company.approvals.pending']).toBe(BRIEFING_FACT_FIELD_TEXT['approvals.pending']);
    expect(PLANNING_FIELD_TEXT['company.approvals.queued']).toBe('In coda per il tetto giornaliero');
    expect(PLANNING_FIELD_TEXT['company.approvals.lastQueuedExpectedDay']).toBe('Giorno previsto per l’ultima in coda');

    const v2 = renderToStaticMarkup(<ReportFacts input={asRecord(DEMO_PLANNING_FACTS)} inputHash={null} taskKey="ceo.task_planning" />);
    expect(v2).toContain('In attesa della tua decisione');
    expect(v2).toContain('In coda per il tetto giornaliero');
    expect(v2).toContain('Ore dalla più vecchia in coda');
    expect(v2).toContain('Giorno previsto per l’ultima in coda</dt><dd><span class="approval-scalar">19 nov 2026<');
    expect(v2).not.toContain('non erano distinte');

    const v1 = renderToStaticMarkup(<ReportFacts input={asRecord(DEMO_PLANNING_FACTS_V1)} inputHash={null} taskKey="ceo.task_planning" />);
    expect(v1).toContain('Allora le richieste in coda non erano distinte');
    expect(v1).toContain('In attesa della tua decisione');
    expect(v1).not.toContain('In coda per il tetto giornaliero');
  });
});
