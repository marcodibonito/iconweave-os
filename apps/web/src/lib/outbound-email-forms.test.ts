import { OUTBOUND_EMAIL_LIMITS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { counterText } from '../components/form';
import { prepare } from './crm-forms';
import { BODY_COUNTER, outboundEmailCreateSpec, outboundEmailField, paymentReminderPrepareSpec, reminderTemplateConfirmSpec, SUBJECT_COUNTER } from './outbound-email-forms';
import { recipientValue } from './outbound-email-labels';

const ID = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) for (const item of Array.isArray(value) ? value : [value]) data.append(name, item);
  return data;
};

describe('modulo «Scrivi una email»', () => {
  it('destinatario scelto dall’elenco: corpo con tipo, record e indirizzo', () => {
    const result = prepare(
      outboundEmailCreateSpec,
      form({ recipient: recipientValue({ counterpartyKind: 'client', counterpartyId: ID, address: 'a@rossi.example' }), subject: 'Ciao', body: 'Testo' }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toMatchObject({ counterpartyKind: 'client', counterpartyId: ID, to: 'a@rossi.example', subject: 'Ciao', body: 'Testo' });
  });

  it('nessun destinatario ⇒ un solo errore chiaro sulla scelta', () => {
    const result = prepare(outboundEmailCreateSpec, form({ subject: 'Ciao', body: 'Testo' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.recipient).toBe('Scegli a quale indirizzo scrivere.');
  });

  it('oggetto lunghissimo ⇒ errore accanto all’oggetto (il limite esatto lo applica l’API, 422 con field)', () => {
    const result = prepare(
      outboundEmailCreateSpec,
      form({
        recipient: recipientValue({ counterpartyKind: 'lead', counterpartyId: ID, address: 'x@y.example' }),
        subject: 'a'.repeat(OUTBOUND_EMAIL_LIMITS.subjectChars * 4 + 1),
        body: 'Testo',
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.subject).toBeTruthy();
  });

  it('gli errori dell’API sul destinatario vanno sulla scelta', () => {
    expect(outboundEmailField('to')).toBe('recipient');
    expect(outboundEmailField('counterpartyId')).toBe('recipient');
    expect(outboundEmailField('subject')).toBe('subject');
  });
});

describe('contatori di oggetto e testo', () => {
  it('caratteri contati come punti di codice, righe del testo', () => {
    expect(counterText('Ciao', SUBJECT_COUNTER)).toEqual({ text: `4 di ${OUTBOUND_EMAIL_LIMITS.subjectChars} caratteri`, over: false });
    expect(counterText('😀', SUBJECT_COUNTER).text.startsWith('1 di')).toBe(true);
    const body = counterText('uno\ndue\ntre', BODY_COUNTER);
    expect(body.text).toContain(`3 di ${OUTBOUND_EMAIL_LIMITS.bodyLines} righe`);
    expect(counterText('a'.repeat(OUTBOUND_EMAIL_LIMITS.subjectChars + 1), SUBJECT_COUNTER).over).toBe(true);
  });
});

describe('solleciti e modello', () => {
  it('clienti scelti: solo le caselle spuntate', () => {
    const result = prepare(paymentReminderPrepareSpec, form({ clientIds: [ID] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.clientIds).toEqual([ID]);
    expect(prepare(paymentReminderPrepareSpec, form({})).ok).toBe(false);
  });

  it('conferma del modello: versione letta dalla pagina, malformata respinta', () => {
    const ok = prepare(reminderTemplateConfirmSpec, form({ expectedVersion: '0' }));
    expect(ok.ok).toBe(true);
    expect(prepare(reminderTemplateConfirmSpec, form({ expectedVersion: '1e3' })).ok).toBe(false);
  });
});
