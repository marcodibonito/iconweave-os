import type { FicConnectionResponse, ImportRunResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FicEmailPreview } from '../app/anteprima-stile/fic-email-preview';
import { contactEmailCell, MissingAddressNotice } from '../components/fic-email';
import { contactEmailNote, contactReads, missingAddressTitle } from './fic-email-labels';

// Indirizzi da Fatture in Cloud (puntata 102): parole, stato delle letture facoltative e resa come testo semplice.

describe('email della scheda', () => {
  it('da dove viene, o che cosa c’è in Fatture in Cloud', () => {
    expect(contactEmailNote(null, null)).toBeNull();
    expect(contactEmailNote('a@b.example', null)).toBeNull();
    expect(contactEmailNote('A@b.example', 'a@b.example')).toBe('da Fatture in Cloud');
    expect(contactEmailNote('mia@b.example', 'a@b.example')).toBe('In Fatture in Cloud: a@b.example');
    expect(contactEmailNote(null, 'a@b.example')).toBe('In Fatture in Cloud: a@b.example');
  });

  it('l’indirizzo di Fatture in Cloud è testo, mai un collegamento né markup', () => {
    const html = renderToStaticMarkup(contactEmailCell(null, '"><script>x</script>@b.example'));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href');
    expect(contactEmailCell(null, null)).toBeNull();
  });
});

describe('letture facoltative', () => {
  const check = (operationType: string, allowed: boolean, ruleCode = allowed ? 'ALLOWED' : 'CAPABILITY_MISSING') => ({ operationType, allowed, ruleCode, reason: 'r' });
  const run = (warnings: ImportRunResponse['warnings'], status: ImportRunResponse['status'] = 'completed') =>
    ({ status, warnings }) as unknown as FicConnectionResponse['lastRun'];

  it('da concedere, concessa, concessa ma non letta l’ultima volta, negata per un altro motivo', () => {
    const missed = { code: 'CLIENT_EMAILS_NOT_READ' as const, message: 'Manca entity.clients:r', documentRef: null };
    const clients = 'fic.clients.list';
    expect(contactReads({ optionalChecks: [check(clients, false), check('fic.suppliers.list', true)], lastRun: run([missed]) })).toMatchObject([
      { state: { label: 'Da concedere' }, toGrant: true, warning: null, scope: 'entity.clients:r', label: 'Lettura delle email dei clienti' },
      { state: { label: 'Concessa' }, toGrant: false, warning: null, scope: 'entity.suppliers:r' },
    ]);
    expect(contactReads({ optionalChecks: [check(clients, true)], lastRun: run([missed]) })[0]).toMatchObject({ state: { tone: 'warning' }, warning: missed.message });
    expect(contactReads({ optionalChecks: [check(clients, true)], lastRun: run([missed], 'failed') })[0]).toMatchObject({ state: { label: 'Concessa' } });
    expect(contactReads({ optionalChecks: [check(clients, false, 'EMERGENCY_STOP')], lastRun: null })[0]).toMatchObject({ state: { label: 'Negata adesso' }, toGrant: false });
  });
});

describe('solleciti senza indirizzo', () => {
  it('singolare e plurale; nulla da dire con zero', () => {
    expect(missingAddressTitle(1)).toContain('1 cliente con rate scadute non ha');
    expect(missingAddressTitle(5)).toContain('5 clienti con rate scadute non hanno');
    expect(renderToStaticMarkup(<MissingAddressNotice withoutAddress={{ count: 0, clientEmailsReadAt: null }} />)).toBe('');
  });

  it('demo: mai letti ⇒ permesso, scope e importazione; già letti ⇒ manca anche in Fatture in Cloud', () => {
    const html = renderToStaticMarkup(<FicEmailPreview />);
    expect(html).toContain('non sono ancora stati letti da Fatture in Cloud');
    expect(html).toContain('entity.clients:r');
    expect(html).toContain('/fatture/importazioni');
    expect(html).toContain('manca anche lì');
  });
});
