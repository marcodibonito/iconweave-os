import { WORKER_STATE_VALUES, workerWaitingTotal } from '@iconweave/contracts';
import { WORKER_STATES } from '../../../../packages/core/src/worker-status-rules.js';
import { describe, expect, it } from 'vitest';
import { DEMO_WORKER_STATUSES } from '../app/anteprima-stile/worker-status-preview-data';
import { SHELL_TOPICS } from './live-updates';
import {
  WORKER_COMMAND,
  WORKER_STATE_LABEL,
  WORKER_STATUS_HREF,
  workerQueueNote,
  workerSinceText,
  workerSummaryText,
  workerTitle,
  workerWaitingParts,
  workerWaitingText,
  workerWatch,
} from './worker-status-labels';

// Stato del worker in parole (puntata 113): titolo, da quando, lavori in attesa, riga della Home, nota dei pulsanti.

const { running, stopped, silent, never } = DEMO_WORKER_STATUSES;

describe('parole del worker', () => {
  it('gli stati dei contratti sono quelli di core, ognuno con la sua etichetta', () => {
    expect([...WORKER_STATE_VALUES]).toEqual([...WORKER_STATES]);
    for (const state of WORKER_STATE_VALUES) expect(WORKER_STATE_LABEL[state]).not.toBe('');
  });

  it('la fascia si aggiorna da sola all\'avvio e all\'arresto del worker (argomento `worker`)', () => {
    expect(SHELL_TOPICS).toContain('worker');
  });

  it('titolo solo quando non è in funzione', () => {
    expect(workerTitle(running)).toBeNull();
    expect(workerTitle(stopped)).toBe('Il worker è fermo');
    expect(workerTitle(silent)).toBe('Il worker non dà segni di vita');
    expect(workerTitle(never)).toBe('Il worker non è mai partito');
  });

  it('da quando, nel fuso di Roma; silenzioso non indovina la causa', () => {
    expect(workerSinceText(stopped)).toBe('Si è fermato in modo ordinato il 1 gen 2027, 01:46.');
    expect(workerSinceText(silent)).toContain('dai dati non si distingue');
    expect(workerSinceText(silent)).toContain('60 secondi');
    expect(workerSinceText(never)).toBe('Nessun avvio del worker è registrato.');
    expect(workerSinceText(running)).toContain('In funzione dal');
  });

  it('lavori in attesa: in coda e in corso, per tipo', () => {
    expect(workerWaitingParts(stopped)).toEqual([
      '1 importazione da Fatture in Cloud',
      '2 letture della posta',
      '1 copia o prova di ripristino',
      '1 consenso approvato non ancora partito',
    ]);
    expect(workerWaitingTotal(stopped.waiting)).toBe(5);
    expect(workerWaitingText(never)).toBe('Nessun lavoro in attesa per ora.');
    expect(workerWaitingText(silent)).toBe('Aspettano il worker: 1 rapporto degli agenti.');
  });

  it('riga di «Da guardare» solo se non è in funzione, col comando', () => {
    expect(workerWatch(running)).toBeNull();
    expect(workerWatch(stopped)).toEqual({
      title: 'Il worker è fermo',
      detail: `5 lavori aspettano; lancia ${WORKER_COMMAND} nel tuo terminale`,
      meta: 'Fermo dal 1 gen 2027, 01:46',
    });
    expect(workerWatch(never)?.meta).toBe('Nessun avvio registrato');
    expect(workerWatch(silent)?.meta).toContain('Ultimo segno di vita');
    expect(WORKER_STATUS_HREF).toBe('/impostazioni#worker');
  });

  it('riepilogo di Impostazioni e nota dei pulsanti', () => {
    expect(workerSummaryText(null)).toBe('Non disponibile');
    expect(workerSummaryText(running)).toMatch(/^In funzione: In funzione dal .*\. 1 avvio nelle ultime 24 ore\.$/);
    expect(workerSummaryText(stopped)).toContain('Aspettano il worker');
    expect(workerQueueNote(running)).toBeNull();
    expect(workerQueueNote(stopped)).toBe('Il worker è fermo: la richiesta resterà in coda finché non riparte.');
    expect(workerQueueNote(silent)).toContain('non dà segni di vita');
    expect(workerQueueNote(never)).toContain('non è mai partito');
  });
});
