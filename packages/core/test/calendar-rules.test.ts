import { describe, expect, it } from 'vitest';
import {
  ABSENT_FINGERPRINT,
  CALENDAR_DEADLINE_PROPERTY,
  calendarEventId,
  calendarListWindow,
  calendarReminderMinutes,
  calendarWritePayload,
  type CalendarObservedEvent,
  contentFromWritePayload,
  desiredCalendarEvent,
  eventFingerprint,
  isCalendarEventId,
  observedEventFingerprint,
  planCalendarEvent,
} from '../src/index.js';

// Regole pure del calendario delle scadenze: identificativo dell'evento, evento desiderato, impronta, piano di
// scrittura e confronto con ciò che si legge dal calendario. Nessuna rete, nessun database.

const DEADLINE = {
  id: '0f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5f',
  kind: 'f24' as const,
  title: 'F24 · IVA di novembre',
  dueOn: '2026-11-16',
  noticeDays: 7,
  status: 'open' as const,
};

/** L'evento come lo leggerebbe il fornitore, uguale a quello desiderato. */
function observedOf(fields: Partial<CalendarObservedEvent> = {}): CalendarObservedEvent {
  const desired = desiredCalendarEvent(DEADLINE);
  if (!desired) throw new Error('evento atteso');
  return {
    eventId: desired.eventId,
    status: 'confirmed',
    title: desired.title,
    description: desired.description,
    start: desired.start,
    end: desired.end,
    transparency: 'transparent',
    reminderMinutes: desired.reminderMinutes,
    attendeeCount: 0,
    deadlineRef: DEADLINE.id,
    ...fields,
  };
}

describe('identificativo dell\'evento', () => {
  it('deterministico, in base32hex (a–v, 0–9), tra 5 e 1024 caratteri', () => {
    const id = calendarEventId(DEADLINE.id);
    expect(id).toBe(calendarEventId(DEADLINE.id.toUpperCase()));
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(id.startsWith('scad')).toBe(true);
    expect(id).toHaveLength(30);
    expect(isCalendarEventId(id)).toBe(true);
  });

  it('scadenze diverse ⇒ identificativi diversi; tutti i bit contano', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 16; i++) {
      ids.add(calendarEventId(`${i.toString(16)}f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5f`));
      ids.add(calendarEventId(`0f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5${i.toString(16)}`));
    }
    expect(ids.size).toBe(31);
  });

  it('rifiuta ciò che non è un identificativo di scadenza', () => {
    for (const bad of ['', 'abc', '0f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5', '0f8e2b1c3d4a4b5c8d9e0a1b2c3d4e5f']) {
      expect(() => calendarEventId(bad)).toThrow();
    }
    for (const bad of ['scaw0000', 'SCAD0000', 'a1b2', 'scad-0000', 'x'.repeat(1025)]) {
      expect(isCalendarEventId(bad)).toBe(false);
    }
  });
});

describe('evento desiderato', () => {
  it('scadenza aperta ⇒ giornata intera nel giorno della scadenza, fine esclusa, disponibile, solo il riferimento', () => {
    const desired = desiredCalendarEvent(DEADLINE);
    expect(desired).toEqual({
      eventId: calendarEventId(DEADLINE.id),
      deadlineRef: DEADLINE.id,
      title: 'F24 · IVA di novembre',
      description: 'Scadenza di Iconweave OS (lo scadenzario fa fede).\nTipo: F24\nStato: aperta\nApri: /scadenze?dal=2026-11-16&al=2026-11-16',
      start: '2026-11-16',
      end: '2026-11-17',
      transparency: 'transparent',
      reminderMinutes: 7 * 1440 - 540,
    });
  });

  it('fine mese e fine anno: la fine esclusa è il giorno dopo', () => {
    expect(desiredCalendarEvent({ ...DEADLINE, dueOn: '2026-12-31' })).toMatchObject({ start: '2026-12-31', end: '2027-01-01' });
    expect(desiredCalendarEvent({ ...DEADLINE, dueOn: '2028-02-28' })).toMatchObject({ end: '2028-02-29' });
  });

  it('chiusa o annullata ⇒ nessun evento', () => {
    expect(desiredCalendarEvent({ ...DEADLINE, status: 'closed' })).toBeNull();
    expect(desiredCalendarEvent({ ...DEADLINE, status: 'cancelled' })).toBeNull();
  });

  it('titolo vuoto o troppo lungo: ripiego leggibile e troncamento', () => {
    expect(desiredCalendarEvent({ ...DEADLINE, title: '   ' })?.title).toBe('Scadenza: F24');
    expect(desiredCalendarEvent({ ...DEADLINE, title: 'x'.repeat(400) })?.title).toHaveLength(250);
  });

  it('promemoria alle 9 del primo giorno di preavviso, solo se rientra nei limiti (0–40320 minuti)', () => {
    expect(calendarReminderMinutes(1)).toBe(900);
    expect(calendarReminderMinutes(7)).toBe(9540);
    expect(calendarReminderMinutes(28)).toBe(39780);
    expect(calendarReminderMinutes(29)).toBeNull();
    expect(calendarReminderMinutes(30)).toBeNull();
    expect(calendarReminderMinutes(0)).toBeNull();
    expect(calendarReminderMinutes(-1)).toBeNull();
  });
});

describe('impronta', () => {
  it('stessa scadenza ⇒ stessa impronta; cambia con titolo, data o preavviso, non con lo stato calcolato', () => {
    const base = desiredCalendarEvent(DEADLINE)!;
    expect(eventFingerprint(base)).toBe(eventFingerprint(desiredCalendarEvent({ ...DEADLINE })!));
    expect(eventFingerprint(base)).toMatch(/^[0-9a-f]{64}$/);
    for (const changed of [
      { ...DEADLINE, title: 'F24 · altro' },
      { ...DEADLINE, dueOn: '2026-11-17' },
      { ...DEADLINE, noticeDays: 3 },
    ]) {
      expect(eventFingerprint(desiredCalendarEvent(changed)!)).not.toBe(eventFingerprint(base));
    }
    expect(ABSENT_FINGERPRINT).toMatch(/^[0-9a-f]{64}$/);
    expect(ABSENT_FINGERPRINT).not.toBe(eventFingerprint(base));
  });

  it('l\'evento letto uguale a quello desiderato ha la stessa impronta; un annullato non ne ha', () => {
    const desired = desiredCalendarEvent(DEADLINE)!;
    expect(observedEventFingerprint(observedOf())).toBe(eventFingerprint(desired));
    expect(observedEventFingerprint(observedOf({ description: `${desired.description}\r\n` }))).toBe(eventFingerprint(desired));
    expect(observedEventFingerprint(observedOf({ status: 'cancelled' }))).toBeNull();
    expect(observedEventFingerprint(observedOf({ attendeeCount: 1 }))).not.toBe(eventFingerprint(desired));
    expect(observedEventFingerprint(observedOf({ reminderMinutes: 'default' }))).not.toBe(eventFingerprint(desired));
    expect(observedEventFingerprint(observedOf({ transparency: 'opaque' }))).not.toBe(eventFingerprint(desired));
    expect(observedEventFingerprint(observedOf({ status: 'tentative' }))).not.toBe(eventFingerprint(desired));
  });
});

describe('payload delle scritture', () => {
  it('creazione e aggiornamento: contenuto completo, senza invitati; dal payload si ricava lo stesso contenuto', () => {
    const desired = desiredCalendarEvent(DEADLINE)!;
    const payload = calendarWritePayload('create', 'calendar:scadenze', desired);
    expect(payload).toEqual({
      calendarId: 'calendar:scadenze',
      eventId: desired.eventId,
      deadlineRef: DEADLINE.id,
      title: desired.title,
      description: desired.description,
      start: '2026-11-16',
      end: '2026-11-17',
      transparency: 'transparent',
      reminderMinutes: 9540,
      attendees: [],
    });
    expect(calendarWritePayload('update', 'calendar:scadenze', desired)).toEqual(payload);
    const content = contentFromWritePayload(payload);
    expect(content && eventFingerprint(content)).toBe(eventFingerprint(desired));
  });

  it('annullamento: solo calendario, evento, riferimento e nessun invitato', () => {
    const desired = desiredCalendarEvent(DEADLINE)!;
    expect(calendarWritePayload('cancel', 'calendar:scadenze', desired)).toEqual({
      calendarId: 'calendar:scadenze',
      eventId: desired.eventId,
      deadlineRef: DEADLINE.id,
      attendees: [],
    });
  });

  it('payload non valido ⇒ nessun contenuto', () => {
    const payload = calendarWritePayload('create', 'calendar:scadenze', desiredCalendarEvent(DEADLINE)!);
    expect(contentFromWritePayload({ ...payload, start: '2026-11-31' })).toBeNull();
    expect(contentFromWritePayload({ ...payload, end: '2026-11-16' })).toBeNull();
    expect(contentFromWritePayload({ ...payload, transparency: 'opaque' })).toBeNull();
    expect(contentFromWritePayload({ ...payload, reminderMinutes: 50_000 })).toBeNull();
    expect(contentFromWritePayload({ ...payload, attendees: ['a@b.example'] })).toBeNull();
    expect(contentFromWritePayload({ ...payload, title: '' })).toBeNull();
    expect(contentFromWritePayload({ calendarId: 'calendar:scadenze', eventId: payload.eventId })).toBeNull();
  });
});

describe('piano', () => {
  const desired = desiredCalendarEvent(DEADLINE)!;
  const fp = eventFingerprint(desired);
  const written = { eventState: 'present' as const, writtenFingerprint: fp };

  it('mai scritto e assente ⇒ creazione', () => {
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: null, observed: 'missing' })).toEqual({
      action: 'create',
      manualChange: null,
    });
  });

  it('già com\'è ⇒ nessuna scrittura', () => {
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: written, observed: observedOf() })).toEqual({
      action: 'none',
      manualChange: null,
    });
    // anche senza collegamento (evento creato da un\'azione chiarita in seguito)
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: null, observed: observedOf() }).action).toBe('none');
  });

  it('titolo o data cambiati nello scadenzario ⇒ aggiornamento, nessuna modifica manuale', () => {
    const changed = desiredCalendarEvent({ ...DEADLINE, dueOn: '2026-11-20', title: 'F24 · nuovo' })!;
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: changed, link: written, observed: observedOf() })).toEqual({
      action: 'update',
      manualChange: null,
    });
  });

  it('spostato a mano ⇒ ripristino segnalato come spostamento', () => {
    expect(
      planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: written, observed: observedOf({ start: '2026-11-18', end: '2026-11-19' }) }),
    ).toEqual({ action: 'update', manualChange: 'moved' });
  });

  it('modificato a mano (titolo, invitati, promemoria) ⇒ ripristino segnalato come modifica', () => {
    for (const fields of [{ title: 'Altro' }, { attendeeCount: 2 }, { reminderMinutes: 'other' as const }, { transparency: 'opaque' as const }]) {
      expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: written, observed: observedOf(fields) })).toEqual({
        action: 'update',
        manualChange: 'modified',
      });
    }
  });

  it('cancellato a mano ⇒ ripristino: aggiornamento se resta annullato, creazione se non c\'è più', () => {
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: written, observed: observedOf({ status: 'cancelled' }) })).toEqual({
      action: 'update',
      manualChange: 'deleted',
    });
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: written, observed: 'missing' })).toEqual({
      action: 'create',
      manualChange: 'deleted',
    });
  });

  it('scadenza riaperta dopo l\'annullamento dell\'evento ⇒ aggiornamento senza segnalazione', () => {
    const absent = { eventState: 'absent' as const, writtenFingerprint: ABSENT_FINGERPRINT };
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: absent, observed: observedOf({ status: 'cancelled' }) })).toEqual({
      action: 'update',
      manualChange: null,
    });
  });

  it('scadenza chiusa o annullata ⇒ annullamento; già annullato o assente ⇒ nulla', () => {
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: null, link: written, observed: observedOf() })).toEqual({
      action: 'cancel',
      manualChange: null,
    });
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: null, link: written, observed: observedOf({ status: 'cancelled' }) }).action).toBe('none');
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: null, link: null, observed: 'missing' }).action).toBe('none');
  });

  it('evento annullato dal sistema e ripristinato a mano ⇒ si annulla di nuovo e si segnala', () => {
    const absent = { eventState: 'absent' as const, writtenFingerprint: ABSENT_FINGERPRINT };
    expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: null, link: absent, observed: observedOf() })).toEqual({
      action: 'cancel',
      manualChange: 'reappeared',
    });
  });

  it('evento con lo stesso identificativo ma di un\'altra scadenza (o senza riferimento) ⇒ conflitto, nessuna scrittura', () => {
    for (const deadlineRef of ['11111111-2222-4333-8444-555555555555', null]) {
      expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired, link: null, observed: observedOf({ deadlineRef }) })).toEqual({
        action: 'conflict',
        manualChange: null,
      });
      expect(planCalendarEvent({ deadlineRef: DEADLINE.id, desired: null, link: written, observed: observedOf({ deadlineRef }) }).action).toBe(
        'conflict',
      );
    }
  });
});

describe('finestra della lettura', () => {
  it('dal giorno prima della prima scadenza a due giorni dopo l\'ultima', () => {
    expect(calendarListWindow(['2026-11-20', '2026-01-05', '2027-03-01'], '2026-11-14')).toEqual({ from: '2026-01-04', to: '2027-03-03' });
  });

  it('senza scadenze ⇒ oggi e domani', () => {
    expect(calendarListWindow([], '2026-11-14')).toEqual({ from: '2026-11-13', to: '2026-11-16' });
  });
});

it('il riferimento nelle proprietà private ha un nome fisso', () => {
  expect(CALENDAR_DEADLINE_PROPERTY).toBe('iconweaveDeadline');
});
