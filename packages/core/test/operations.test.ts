import { describe, expect, it } from 'vitest';
import { compareLevels, findOperation, maxLevel, OPERATIONS, RISK_LEVELS } from '../src/index.js';

describe('livelli di rischio', () => {
  it('sono ordinati da L0 a L3', () => {
    expect(RISK_LEVELS).toEqual(['L0', 'L1', 'L2', 'L3']);
    expect(compareLevels('L0', 'L1')).toBeLessThan(0);
    expect(compareLevels('L3', 'L2')).toBeGreaterThan(0);
    expect(compareLevels('L2', 'L2')).toBe(0);
    expect(maxLevel('L1', 'L2')).toBe('L2');
    expect(maxLevel('L3', 'L0')).toBe('L3');
  });
});

describe('registro delle operazioni', () => {
  it('ogni tipo è dichiarato una volta sola', () => {
    const types = OPERATIONS.map((operation) => operation.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it('un tipo non dichiarato non esiste', () => {
    expect(findOperation('shell.execute_any_command')).toBeUndefined();
    expect(findOperation('toString')).toBeUndefined();
    expect(findOperation('__proto__')).toBeUndefined();
  });

  it('risorsa e destinatari sono campi obbligatori o dichiarati del payload', () => {
    for (const operation of OPERATIONS) {
      if (operation.resourceField) expect(operation.requiredFields).toContain(operation.resourceField);
      for (const escalation of operation.escalations) {
        if (escalation.when === 'recipients_present') expect(operation.recipientsField).toBeDefined();
        // il livello può solo salire
        expect(compareLevels(escalation.level, operation.baseLevel)).toBeGreaterThan(0);
      }
    }
  });

  it('fic.payments.list non è più nel registro (nessun fornitore la eseguiva: le rate arrivano con i documenti)', () => {
    expect(findOperation('fic.payments.list')).toBeUndefined();
    expect(OPERATIONS.some((operation) => operation.type === 'fic.payments.list')).toBe(false);
  });

  it('contiene le operazioni dei prossimi passi con livello ed effetto', () => {
    const summary = Object.fromEntries(OPERATIONS.map((o) => [o.type, `${o.baseLevel} ${o.effect}`]));
    expect(summary).toEqual({
      'fic.issued_invoices.list': 'L0 read',
      'fic.received_invoices.list': 'L0 read',
      'fic.payment_accounts.list': 'L0 read',
      'fic.received_document_categories.list': 'L0 read',
      'fic.clients.list': 'L0 read',
      'fic.suppliers.list': 'L0 read',
      'fic.document.get': 'L0 read',
      'fic.issued_invoice.payment.update': 'L2 effect',
      'fic.received_invoice.payment.update': 'L2 effect',
      'mail.messages.list': 'L0 read',
      'mail.attachment.get': 'L0 read',
      'calendar.events.list': 'L0 read',
      'calendar.event.get': 'L0 read',
      'calendar.event.create': 'L1 effect',
      'calendar.event.update': 'L1 effect',
      'calendar.event.cancel': 'L1 effect',
      'mail.message.send': 'L2 effect',
      'telegram.notification.send': 'L0 effect',
      'payment.transfer.execute': 'L3 effect',
      'sdi.invoice.issue': 'L3 effect',
    });
  });

  it('Fatture in Cloud: letture L0 e la sola scrittura di una rata, L2 sulla risorsa companyId; nessuna emissione', () => {
    const fic = OPERATIONS.filter((o) => o.provider === 'fatture-in-cloud' && o.effect === 'effect');
    expect(fic.map((o) => [o.type, o.baseLevel, o.resourceField])).toEqual([
      ['fic.issued_invoice.payment.update', 'L2', 'companyId'],
      ['fic.received_invoice.payment.update', 'L2', 'companyId'],
      ['sdi.invoice.issue', 'L3', undefined],
    ]);
    for (const type of ['fic.issued_invoice.payment.update', 'fic.received_invoice.payment.update']) {
      expect(findOperation(type)).toMatchObject({
        requiredFields: ['companyId', 'documentId', 'paymentId', 'action', 'amount'],
        escalations: [],
      });
      expect(findOperation(type)?.recipientsField).toBeUndefined();
    }
    expect(findOperation('fic.document.get')).toMatchObject({ baseLevel: 'L0', effect: 'read', requiredFields: ['companyId', 'direction', 'documentId'] });
    expect(findOperation('fic.payment_accounts.list')).toMatchObject({ baseLevel: 'L0', effect: 'read', resourceField: 'companyId' });
    expect(findOperation('fic.received_document_categories.list')).toMatchObject({
      baseLevel: 'L0',
      effect: 'read',
      requiredFields: ['companyId'],
      resourceField: 'companyId',
      escalations: [],
    });
  });

  it('la posta si legge e basta: invio solo L2, nessun comando generico', () => {
    const mail = OPERATIONS.filter((o) => o.provider === 'gmail');
    expect(mail.map((o) => [o.type, o.baseLevel, o.effect])).toEqual([
      ['mail.messages.list', 'L0', 'read'],
      ['mail.attachment.get', 'L0', 'read'],
      ['mail.message.send', 'L2', 'effect'],
    ]);
    expect(findOperation('mail.attachment.get')).toMatchObject({
      requiredFields: ['mailbox', 'messageId', 'attachmentId'],
      resourceField: 'mailbox',
      escalations: [],
    });
  });

  it('il calendario: letture L0, scritture L1 sulla risorsa calendarId, L2 con invitati; nessuna operazione generica', () => {
    const calendar = OPERATIONS.filter((o) => o.provider === 'google-calendar');
    expect(calendar.map((o) => [o.type, o.baseLevel, o.effect, o.resourceField])).toEqual([
      ['calendar.events.list', 'L0', 'read', 'calendarId'],
      ['calendar.event.get', 'L0', 'read', 'calendarId'],
      ['calendar.event.create', 'L1', 'effect', 'calendarId'],
      ['calendar.event.update', 'L1', 'effect', 'calendarId'],
      ['calendar.event.cancel', 'L1', 'effect', 'calendarId'],
    ]);
    for (const operation of calendar.filter((o) => o.effect === 'effect')) {
      expect(operation.recipientsField).toBe('attendees');
      expect(operation.escalations).toEqual([
        { when: 'recipients_present', level: 'L2', reason: 'Evento con invitati: comunicazione in uscita' },
      ]);
    }
    expect(findOperation('calendar.event.update')?.requiredFields).toEqual(['calendarId', 'eventId', 'title', 'start', 'end']);
    expect(findOperation('calendar.event.cancel')?.requiredFields).toEqual(['calendarId', 'eventId']);
    expect(findOperation('calendar.event.get')?.requiredFields).toEqual(['calendarId', 'eventId']);
    expect(findOperation('calendar.calendars.list')).toBeUndefined();
    expect(findOperation('calendar.event.delete_any')).toBeUndefined();
  });

  it("solo la notifica Telegram è ammessa durante l'arresto di emergenza", () => {
    expect(OPERATIONS.filter((o) => o.allowedDuringEmergencyStop).map((o) => o.type)).toEqual([
      'telegram.notification.send',
    ]);
  });

  it('il registro non si modifica a runtime', () => {
    const operation = findOperation('mail.message.send');
    expect(Object.isFrozen(OPERATIONS)).toBe(true);
    expect(Object.isFrozen(operation)).toBe(true);
    expect(Object.isFrozen(operation?.requiredFields)).toBe(true);
  });
});
