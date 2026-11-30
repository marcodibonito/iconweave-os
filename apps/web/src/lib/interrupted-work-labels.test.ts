import { INTERRUPTED_WORK_CODE_VALUES, INTERRUPTED_WORK_EFFECT_VALUES, INTERRUPTED_WORK_KIND_VALUES, INTERRUPTED_WORK_PICKER_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_INTERRUPTED_ITEMS } from '../app/anteprima-stile/interrupted-work-preview-data';
import {
  INTERRUPTED_CODE,
  INTERRUPTED_EFFECT,
  INTERRUPTED_KIND,
  INTERRUPTED_PICKER,
  interruptedItemHref,
  interruptedKindHref,
  interruptedSubjectText,
  interruptedSummaryText,
  interruptedWatch,
  isInterruptedReport,
  preflightTimingText,
  resumeAvailability,
  resumeConfirm,
  resumeConflictOutcome,
  secondsText,
} from './interrupted-work-labels';

// T05, T12 · Ripresa del lavoro interrotto: parole per ogni tipo, codice, chi riprende ed effetto; rimandi; «Chiedi di
// nuovo» solo per un rapporto riprendibile; righe di Impostazioni e Home; tempi della verifica preventiva.

describe('T05, T12 · parole e rimandi del lavoro interrotto', () => {
  it('ogni valore dei contratti ha le sue parole', () => {
    for (const kind of INTERRUPTED_WORK_KIND_VALUES) expect(INTERRUPTED_KIND[kind]).toBeTruthy();
    for (const code of INTERRUPTED_WORK_CODE_VALUES) expect(INTERRUPTED_CODE[code].text).toBeTruthy();
    for (const picker of INTERRUPTED_WORK_PICKER_VALUES) expect(INTERRUPTED_PICKER[picker]).toBeTruthy();
    for (const effect of INTERRUPTED_WORK_EFFECT_VALUES) expect(INTERRUPTED_EFFECT[effect].text).toBeTruthy();
  });

  it('soggetto in parole dai dati del sistema; rimandi per tipo (il confronto alla sua scheda)', () => {
    expect(interruptedSubjectText({ kind: 'agent_report', subject: { key: 'ceo.briefing', subjectKind: null, subjectId: null } })).toBe('Briefing del mattino del CEO');
    expect(interruptedSubjectText({ kind: 'backup', subject: { key: 'restore_test', subjectKind: null, subjectId: null } })).toBe('Prova di ripristino');
    expect(interruptedSubjectText({ kind: 'import', subject: { key: 'fatture_in_cloud', subjectKind: null, subjectId: null } })).toBe('Fatture in Cloud');
    expect(interruptedKindHref('ledger', 'x/y')).toBe('/impostazioni/registro/x%2Fy');
    expect(interruptedKindHref('mail', 'a')).toBe('/posta/letture/a');
    expect(interruptedItemHref({ kind: 'model_comparison', id: 'riga', subject: { key: 'mail_triage', subjectKind: null, subjectId: 'confronto' } })).toBe(
      '/impostazioni/modelli/confronto/confronto',
    );
  });

  it('«Chiedi di nuovo»: solo un rapporto riprendibile; già ripreso ⇒ rimando; in corso ⇒ spento col motivo; il resto altrove', () => {
    const [ledger, stopped, calendar, resumed] = DEMO_INTERRUPTED_ITEMS;
    expect(resumeAvailability(stopped!)).toEqual({ kind: 'resume' });
    expect(resumeAvailability({ ...stopped!, resumable: false })).toMatchObject({ kind: 'blocked' });
    expect(resumeAvailability(resumed!)).toEqual({ kind: 'resumed', href: '/rapporti/00000000-0000-4000-8000-00000000f106' });
    expect(resumeAvailability(ledger!)).toMatchObject({ kind: 'elsewhere', href: `/impostazioni/registro/${ledger!.id}` });
    expect(resumeAvailability(ledger!)).toMatchObject({ text: expect.stringContaining('Mai un nuovo invio') });
    expect(resumeAvailability(calendar!)).toMatchObject({ kind: 'elsewhere', href: '/calendario/sincronizzazioni' });
  });

  it('la conferma dice che parte una chiamata nuova con il suo costo', () => {
    const confirm = resumeConfirm('cto.system_report');
    expect(confirm.message).toContain('chiamata nuova');
    expect(confirm.message).toContain('tetto di spesa');
    expect(confirm.confirmLabel).toBe('Chiedi di nuovo');
  });

  it('esiti dei rifiuti dell\'API; solo i rapporti interrotti si riprendono', () => {
    expect(resumeConflictOutcome('AGENT_REPORT_ALREADY_RESUMED')).toBe('gia-ripreso');
    expect(resumeConflictOutcome('AGENT_REPORT_PENDING')).toBe('in-corso');
    expect(resumeConflictOutcome('AGENT_REPORT_NOT_INTERRUPTED')).toBe('non-interrotto');
    expect(resumeConflictOutcome('REQUEST_INVALID')).toBeNull();
    expect(isInterruptedReport({ status: 'failed', outcomeCode: 'WORKER_STOPPED' })).toBe(true);
    expect(isInterruptedReport({ status: 'failed', outcomeCode: 'LEASE_EXPIRED' })).toBe(true);
    expect(isInterruptedReport({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' })).toBe(false);
    expect(isInterruptedReport({ status: 'denied', outcomeCode: 'WORKER_LOST' })).toBe(false);
  });

  it('riepilogo e Home: niente da riprendere ⇒ nessuna riga in Home; aperte da oltre 24 ore ⇒ rossa', () => {
    const empty = { windowDays: 30, total: 0, open: 0, resumed: 0, staleOpen: 0 };
    expect(interruptedSummaryText(empty)).toBe('Nessun lavoro interrotto negli ultimi 30 giorni');
    expect(interruptedWatch(empty)).toBeNull();
    const some = { windowDays: 30, total: 4, open: 3, resumed: 1, staleOpen: 1 };
    expect(interruptedSummaryText(some)).toBe('3 da riprendere, 1 ripreso negli ultimi 30 giorni, 1 aperto da oltre 24 ore');
    expect(interruptedWatch(some)).toMatchObject({ tone: 'danger', title: 'Lavoro interrotto da riprendere' });
    expect(interruptedWatch({ open: 1, staleOpen: 0 })?.tone).toBe('warning');
  });

  it('tempi della verifica preventiva in parole', () => {
    expect(secondsText(120)).toBe('2 minuti');
    expect(secondsText(1320)).toBe('22 minuti');
    expect(secondsText(45)).toBe('45 secondi');
    expect(preflightTimingText({ timeoutSeconds: 600, leaseSeconds: 1320 })).toContain('al più 10 minuti; la presa in carico al più 22 minuti');
  });
});
