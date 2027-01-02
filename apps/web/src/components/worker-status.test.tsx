import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_WORKER_STATUSES } from '../app/anteprima-stile/worker-status-preview-data';
import { WorkerQueueNoteText, WorkerStatusBanner } from './worker-status';

// Worker fermo (puntata 113): fascia nei quattro stati, nota accanto ai pulsanti, posti in cui compaiono.

const { running, stopped, silent, never } = DEMO_WORKER_STATUSES;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('fascia del worker', () => {
  it('in funzione: niente', () => {
    expect(renderToStaticMarkup(<WorkerStatusBanner status={running} />)).toBe('');
  });

  it('fermo, silenzioso, mai avviato: titolo, da quando, effetti, attesa, comando, Telegram; niente pulsanti', () => {
    for (const status of [stopped, silent, never]) {
      const html = renderToStaticMarkup(<WorkerStatusBanner status={status} />);
      expect(html).toContain('class="worker-banner"');
      expect(html).toContain(`data-state="${status.state}"`);
      expect(html).toContain('<code class="gov-code">pnpm dev:worker</code>');
      expect(html).toContain('Nessun avviso Telegram può dirtelo');
      expect(html).toContain('i consensi approvati non partono');
      expect(html).not.toMatch(/<(form|button|input)/);
    }
    expect(renderToStaticMarkup(<WorkerStatusBanner status={stopped} />)).toContain('Aspettano il worker: 1 importazione');
    expect(renderToStaticMarkup(<WorkerStatusBanner status={silent} />)).toContain('riprende da solo al risveglio');
    expect(renderToStaticMarkup(<WorkerStatusBanner status={stopped} />)).not.toContain('al risveglio');
    expect(renderToStaticMarkup(<WorkerStatusBanner status={never} />)).toContain('Il worker non è mai partito');
  });

  it('nota dei pulsanti: solo se non è in funzione, col rimando', () => {
    expect(renderToStaticMarkup(<WorkerQueueNoteText status={running} />)).toBe('');
    const html = renderToStaticMarkup(<WorkerQueueNoteText status={stopped} className="span-12" />);
    expect(html).toContain('class="worker-queue-note span-12"');
    expect(html).toContain('resterà in coda finché non riparte');
    expect(html).toContain('href="/impostazioni#worker"');
  });

  it('la fascia è nella struttura riservata, la nota accanto ai pulsanti che accodano, la riga in Home e in Impostazioni', () => {
    const shell = read('./shell.tsx');
    expect(shell).toContain('{stopNotice && <WorkerStatusNotice />}');
    for (const path of ['fatture/importazioni', 'posta/letture', 'calendario/sincronizzazioni', 'impostazioni/backup', 'impostazioni/conservazione', 'rapporti']) {
      expect(read(`../app/${path}/page.tsx`), path).toMatch(/<WorkerQueueNote( className="span-12")? \/>/);
    }
    expect(read('../app/home-cards.tsx')).toContain('workerWatch(worker)');
    const settings = read('../app/impostazioni/page.tsx');
    expect(settings).toContain('id={WORKER_STATUS_ANCHOR}');
    expect(settings).toContain('workerSummaryText(worker)');
  });
});
