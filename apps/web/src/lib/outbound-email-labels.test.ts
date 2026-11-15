import { OUTBOUND_EMAIL_STATE_FILTERS, OUTBOUND_EMAIL_STATES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  addAddressHref,
  changesByItself,
  composeBackHref,
  composeHref,
  counterpartyHref,
  deniedKind,
  needsReconciliation,
  OUTBOUND_STATE,
  OUTBOUND_STATE_FILTER,
  outboundEmailIdOf,
  outboundFilters,
  parseRecipientValue,
  readComposeTarget,
  readReminderPageOutcome,
  readTemplateOutcome,
  recipientValue,
} from './outbound-email-labels';

const ID = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const OTHER = '7d4e2c10-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

describe('stato delle email in uscita: parole per ogni codice dell’API', () => {
  it('ogni stato e ogni filtro hanno un testo, e nessuno in più', () => {
    expect(Object.keys(OUTBOUND_STATE).sort()).toEqual([...OUTBOUND_EMAIL_STATES].sort());
    expect(Object.keys(OUTBOUND_STATE_FILTER).sort()).toEqual([...OUTBOUND_EMAIL_STATE_FILTERS].sort());
    for (const code of OUTBOUND_EMAIL_STATES) expect(OUTBOUND_STATE[code].text.length).toBeGreaterThan(10);
  });

  it('la riconciliazione solo per l’esito incerto; l’aggiornamento automatico solo in coda o in invio', () => {
    expect(OUTBOUND_EMAIL_STATES.filter(needsReconciliation)).toEqual(['uncertain']);
    expect(OUTBOUND_EMAIL_STATES.filter(changesByItself).sort()).toEqual(['approved_queued', 'sending']);
  });
});

describe('da quale record si scrive', () => {
  it('esattamente un record valido', () => {
    expect(readComposeTarget({ cliente: ID })).toEqual({ kind: 'cliente', id: ID });
    expect(readComposeTarget({ lead: [ID, OTHER] })).toEqual({ kind: 'lead', id: ID });
    expect(readComposeTarget({})).toBeNull();
    expect(readComposeTarget({ cliente: ID, lead: OTHER })).toBeNull();
    expect(readComposeTarget({ fornitore: 'non-un-id' })).toBeNull();
    expect(readComposeTarget({ cliente: '../admin' })).toBeNull();
  });

  it('indirizzi interni costruiti dai soli identificativi', () => {
    expect(composeHref('cliente', ID)).toBe(`/posta/scrivi?cliente=${ID}`);
    expect(composeBackHref({ kind: 'lead', id: ID })).toBe(`/crm/lead/${ID}`);
    expect(composeBackHref({ kind: 'fornitore', id: ID })).toBe(`/fornitori/${ID}`);
    expect(counterpartyHref({ kind: 'client_contact', id: ID, clientId: OTHER })).toBe(`/clienti/${OTHER}`);
    expect(counterpartyHref({ kind: 'supplier', id: ID, clientId: null })).toBe(`/fornitori/${ID}`);
    expect(counterpartyHref({ kind: 'client', id: 'javascript:alert(1)', clientId: null })).toBeNull();
    expect(addAddressHref({ counterpartyKind: 'client', counterpartyId: ID } as Parameters<typeof addAddressHref>[0], null)).toBe(`/clienti/${ID}/modifica`);
    expect(addAddressHref({ counterpartyKind: 'client_contact', counterpartyId: ID } as Parameters<typeof addAddressHref>[0], OTHER)).toBe(`/clienti/${OTHER}`);
    expect(addAddressHref({ counterpartyKind: 'client_contact', counterpartyId: ID } as Parameters<typeof addAddressHref>[0], null)).toBeNull();
  });
});

describe('scelta del destinatario', () => {
  it('andata e ritorno; valori malformati ⇒ null', () => {
    const value = recipientValue({ counterpartyKind: 'client', counterpartyId: ID, address: 'amministrazione@rossi.example' });
    expect(parseRecipientValue(value)).toEqual({ counterpartyKind: 'client', counterpartyId: ID, to: 'amministrazione@rossi.example' });
    for (const bad of ['', 'client', 'client|id', '|id|a@b.it', 'client||a@b.it', `client|${ID}|`]) expect(parseRecipientValue(bad)).toBeNull();
  });
});

describe('rifiuto del Governor al momento di scrivere', () => {
  it('permesso mancante, arresto di emergenza, altro', () => {
    expect(deniedKind('CAPABILITY_MISSING')).toBe('capability');
    expect(deniedKind('CAPABILITY_SUSPENDED')).toBe('capability');
    expect(deniedKind('EMERGENCY_STOP')).toBe('emergency-stop');
    expect(deniedKind('MISSING_REQUIRED_FIELD')).toBe('other');
    expect(deniedKind(undefined)).toBe('other');
  });
});

describe('filtri, esiti nell’indirizzo e azione logica', () => {
  it('filtro per controparte solo con un identificativo valido', () => {
    expect(outboundFilters({ cliente: ID }).some((filter) => filter.param === 'cliente')).toBe(true);
    expect(outboundFilters({ cliente: 'x' }).some((filter) => filter.param === 'cliente')).toBe(false);
  });

  it('solo esiti noti', () => {
    expect(readReminderPageOutcome('modello-non-confermato')).toBe('modello-non-confermato');
    expect(readReminderPageOutcome('<script>')).toBeNull();
    expect(readTemplateOutcome('conflitto')).toBe('conflitto');
    expect(readTemplateOutcome(['salvato'])).toBe('salvato');
    expect(readTemplateOutcome('altro')).toBeNull();
  });

  it('email dall’azione logica mail:send:<id>', () => {
    expect(outboundEmailIdOf(`mail:send:${ID}`)).toBe(ID);
    expect(outboundEmailIdOf(`calendar:create:${ID}:1`)).toBeNull();
    expect(outboundEmailIdOf('mail:send:../x')).toBeNull();
  });
});
