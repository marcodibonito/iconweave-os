import { FIC_EMAIL_ERROR_CODES, FIC_EMAIL_STATES, type FicConnectionResponse, type FicEmailState, type ImportRunResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FicEmailPreview } from '../app/anteprima-stile/fic-email-preview';
import { ClientsWithoutAddressCard, contactEmailCell, contactEmailWithReason, FicEmailChoice, FicEmailChoiceCard, MissingAddressNotice, MissingEmailDetail } from '../components/fic-email';
import { ficEmailChoiceSpec } from './crm-forms';
import {
  contactEmailNote,
  contactReads,
  FIC_EMAIL_OUTCOMES,
  FIC_EMAIL_REFUSALS,
  ficEmailOutcome,
  isMissingEmailWarning,
  MISSING_EMAIL_FILTER,
  MISSING_EMAIL_HREF,
  missingAddressTitle,
  missingEmailReason,
} from './fic-email-labels';
import { apiListQuery, listHref, readListParams } from './list-params';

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
    expect(renderToStaticMarkup(<MissingAddressNotice withoutAddress={{ count: 0, clientEmailsReadAt: null, clients: [] }} />)).toBe('');
  });

  it('demo: mai letti ⇒ permesso, scope e importazione; già letti ⇒ manca anche in Fatture in Cloud', () => {
    const html = renderToStaticMarkup(<FicEmailPreview />);
    expect(html).toContain('non sono ancora stati letti da Fatture in Cloud');
    expect(html).toContain('entity.clients:r');
    expect(html).toContain('/fatture/importazioni');
    expect(html).toContain('href="#senza-indirizzo"');
  });
});

describe('perché manca e quale scegliere (puntata 103)', () => {
  const action = async () => undefined;
  const contact = (ficEmailState: FicEmailState | null, ficEmailOptions: string[] = [], email: string | null = null, ficEmail: string | null = null) => ({
    name: 'Rossi',
    email,
    ficEmail,
    ficEmailState,
    ficEmailOptions,
  });
  const two = ['uno@x.example', 'due@x.example'];

  it('un motivo diverso per ogni stato', () => {
    const labels = FIC_EMAIL_STATES.map((ficEmailState) => missingEmailReason({ ficEmail: ficEmailState === 'valid' ? 'a@x.example' : null, ficEmailState }).label);
    labels.push(missingEmailReason({ ficEmail: null, ficEmailState: null }).label, missingEmailReason({ ficEmail: null, ficEmailState: null }, false).label);
    expect(labels).toEqual(['Tolta da te', 'Più indirizzi', 'Testo non valido', 'Solo la PEC', 'Vuota anche lì', 'Non ancora letta', 'Non collegato']);
    // Riempita dalla puntata 102 e poi tolta, prima che lo stato esistesse.
    expect(missingEmailReason({ ficEmail: 'a@x.example', ficEmailState: null }).label).toBe('Tolta da te');
  });

  it('un pulsante per indirizzo, nessuno consigliato né scelto; ogni modulo manda solo il suo indirizzo', () => {
    const html = renderToStaticMarkup(<FicEmailChoice name="Rossi" options={two} action={action} />);
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html.match(/name="address"/g)).toHaveLength(2);
    expect(html).toContain('non ne consiglia nessuno');
    expect(html).not.toMatch(/checked|type="radio"/);
    expect(renderToStaticMarkup(<FicEmailChoice name="Rossi" options={['uno@x.example']} action={action} />)).toContain('usalo solo se è quello giusto');
  });

  it('la scelta si offre solo se l’email manca e ci sono opzioni', () => {
    const card = (value: ReturnType<typeof contact>) => renderToStaticMarkup(<FicEmailChoiceCard contact={value} action={action} />);
    expect(card(contact('multiple', two))).toContain('id="email"');
    expect(card(contact('multiple', two, 'mia@x.example'))).toBe('');
    expect(card(contact('invalid'))).toBe('');
    expect(renderToStaticMarkup(contactEmailWithReason(contact('multiple', two), true))).toContain('href="#email"');
    expect(renderToStaticMarkup(contactEmailWithReason(contact('invalid'), true))).toContain('non è un indirizzo');
    expect(contactEmailWithReason(contact(null), false)).toBeNull();
    expect(renderToStaticMarkup(contactEmailWithReason(contact('multiple', two, 'mia@x.example'), true))).toContain('mailto:mia@x.example');
  });

  it('testo ostile: gli indirizzi restano testo, mai markup né collegamenti', () => {
    const hostile = '"><script>x</script>@x.example';
    const html = renderToStaticMarkup(<FicEmailChoice name={'<img src=x>'} options={[hostile]} action={action} />);
    expect(html).not.toMatch(/<script|<img|mailto:/);
  });

  it('nei solleciti: importo, motivo e scelta, oppure il rimando alla modifica; mai un indirizzo in un collegamento', () => {
    const base = { currency: 'EUR', ficEmail: null };
    const html = renderToStaticMarkup(
      <ClientsWithoutAddressCard
        clients={[
          { ...base, clientId: 'c1', clientName: 'Rossi', overdueTotal: '9760.00', ficEmailState: 'multiple', ficEmailOptions: two },
          { ...base, clientId: 'c2', clientName: 'Bianchi', overdueTotal: '10.00', ficEmailState: 'only_certified', ficEmailOptions: [] },
        ]}
        action={() => action}
      />,
    );
    expect(html).toContain('9.760,00');
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).toContain('/clienti/c2/modifica');
    expect(html).toContain('Solo la PEC');
    expect(html).not.toMatch(/href="[^"]*(@|%40)/);
    expect(renderToStaticMarkup(<ClientsWithoutAddressCard clients={[]} action={() => action} />)).toBe('');
  });

  it('negli elenchi filtrati: il motivo e dove scegliere o scrivere', () => {
    expect(renderToStaticMarkup(<MissingEmailDetail contact={contact('multiple', two)} linked href="/clienti/1" />)).toContain('href="/clienti/1#email"');
    expect(renderToStaticMarkup(<MissingEmailDetail contact={contact('none')} linked href="/fornitori/1" />)).toContain('href="/fornitori/1/modifica"');
  });

  it('filtro «senza email» con la regola comune; valore sconosciuto ignorato', () => {
    const params = readListParams({ email: 'mancante', perPagina: '25' }, [MISSING_EMAIL_FILTER]);
    expect(apiListQuery(params, [MISSING_EMAIL_FILTER])).toContain('email=missing');
    expect(listHref('/clienti', params, { page: 2 })).toContain('email=mancante');
    expect(readListParams({ email: 'missing' }, [MISSING_EMAIL_FILTER]).filters.email).toBeUndefined();
    expect(Object.values(MISSING_EMAIL_HREF)).toEqual(['/clienti?email=mancante', '/fornitori?email=mancante']);
    expect((['CONTACT_EMAIL_INVALID', 'CONTACT_EMAIL_MULTIPLE', 'CONTACT_EMAIL_ONLY_CERTIFIED'] as const).every(isMissingEmailWarning)).toBe(true);
    expect(isMissingEmailWarning('DOCUMENT_SKIPPED')).toBe(false);
  });

  it('esiti noti soltanto, e ogni rifiuto dell’API ha il suo', () => {
    for (const code of FIC_EMAIL_ERROR_CODES) expect(FIC_EMAIL_OUTCOMES[FIC_EMAIL_REFUSALS[code]!].tone).toBe('error');
    expect(ficEmailOutcome('indirizzo-scelto')?.tone).toBe('success');
    for (const value of [undefined, 'altro', '__proto__', 'constructor']) expect(ficEmailOutcome(value)).toBeNull();
  });

  it('il modulo legge solo l’indirizzo', () => {
    const form = new FormData();
    form.set('address', 'uno@x.example');
    form.set('email', 'altra@x.example');
    expect(ficEmailChoiceSpec.read(form)).toEqual({ address: 'uno@x.example' });
  });
});
