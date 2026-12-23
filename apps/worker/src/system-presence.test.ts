import { describe, expect, it } from 'vitest';
import { SystemPresence, sleptOwnRuns } from './system-presence.js';
import { FakePresence } from './testing/fake-presence.js';

// Presenza del computer nel worker (puntata 107), con orologio e monotono iniettati: nessuna attesa vera.

function presence(startIso = '2026-12-22T06:00:00.000Z') {
  let wall = Date.parse(startIso);
  let mono = 1_000_000;
  const p = new SystemPresence({ clock: { now: () => new Date(wall) }, monotonic: () => mono });
  const awake = (seconds: number) => {
    for (let s = 0; s < seconds; s += 15) {
      wall += 15_000;
      mono += 15_000;
      p.observe();
    }
  };
  /** Sonno: l'orologio avanza; il monotono avanza (macOS, `mach_continuous_time`) o si ferma. */
  const sleep = (minutes: number, monotonicStops = false) => {
    wall += minutes * 60_000;
    if (!monotonicStops) mono += minutes * 60_000;
  };
  return { p, awake, sleep };
}

describe('SystemPresence', () => {
  it('appena avviato non è sveglio abbastanza; dopo 3 minuti sì', () => {
    const { p, awake } = presence();
    expect(p.awakeEnough()).toBe(false);
    p.observe();
    awake(165);
    expect(p.awakeEnough()).toBe(false);
    awake(15);
    expect(p.awakeEnough()).toBe(true);
  });

  it('DarkWake: risvegli di 3 secondi ogni 17 minuti non bastano mai', () => {
    const { p, awake, sleep } = presence();
    p.observe();
    awake(600);
    expect(p.awakeEnough()).toBe(true);
    for (let i = 0; i < 10; i++) {
      sleep(17);
      // il giro pianificato può arrivare prima del campione: il buco ancora pendente vale come risveglio adesso
      expect(p.awakeEnough()).toBe(false);
      p.observe();
      expect(p.awakeEnough()).toBe(false);
    }
  });

  it('un sonno durante un lavoro si vede, col monotono che avanza o che si ferma', () => {
    for (const stops of [false, true]) {
      const { p, awake, sleep } = presence();
      p.observe();
      awake(300);
      const mark = p.mark();
      awake(30);
      expect(p.sleptSince(mark)).toBe(false);
      sleep(20, stops);
      expect(p.sleptSince(mark)).toBe(true);
      p.observe();
      expect(p.sleptSince(mark)).toBe(true);
      // un segno preso dopo il risveglio non vede il sonno di prima
      awake(30);
      expect(p.sleptSince(p.mark())).toBe(false);
    }
  });

  it('awakeSince dice da quando è sveglio senza interruzioni', () => {
    const { p, awake, sleep } = presence();
    p.observe();
    awake(120);
    sleep(30);
    p.observe();
    const since = p.awakeSince();
    awake(60);
    expect(p.awakeSince()?.getTime()).toBe(since?.getTime());
    expect(since).not.toBeNull();
  });

  it('minuti di veglia indicati (solo per le prove del worker intero): con 0 basta il primo campione', () => {
    const p = new SystemPresence({ awakeMinMinutes: 0 });
    expect(p.awakeEnough()).toBe(false);
    p.observe();
    expect(p.awakeEnough()).toBe(true);
  });

  it('start e stop: un campione subito, nessun timer lasciato acceso', () => {
    const p = new SystemPresence();
    expect(p.awakeSince()).toBeNull();
    p.start();
    expect(p.awakeSince()).not.toBeNull();
    p.start();
    p.stop();
    p.stop();
  });
});

describe('sonno dopo un istante (puntata 109)', () => {
  it('un sonno di 20 minuti dopo l\'ultimo segno di vita si vede, anche prima del campione; uno prima no', () => {
    const { p, awake, sleep } = presence();
    p.observe();
    awake(300);
    const lastSign = new Date(Date.parse('2026-12-22T06:05:00.000Z'));
    awake(30);
    expect(p.sleptAfter(lastSign)).toBe(false);
    sleep(20);
    expect(p.sleptAfter(lastSign)).toBe(true);
    p.observe();
    awake(600);
    expect(p.sleptAfter(lastSign)).toBe(true);
    // un segno di vita scritto dopo il risveglio non ha sonni dopo di sé
    expect(p.sleptAfter(new Date(Date.parse('2026-12-22T06:30:00.000Z')))).toBe(false);
  });

  it('sleptOwnRuns: solo le esecuzioni della propria istanza con un sonno dopo l\'ultimo segno di vita', () => {
    const fake = new FakePresence();
    fake.sleeps = [{ from: new Date('2026-12-22T06:10:00Z'), to: new Date('2026-12-22T06:30:00Z') }];
    const rows = [
      { id: 'a', workerInstanceId: 'mia', lastSignAt: new Date('2026-12-22T06:09:00Z') },
      { id: 'b', workerInstanceId: 'altra', lastSignAt: new Date('2026-12-22T06:09:00Z') },
      { id: 'c', workerInstanceId: null, lastSignAt: new Date('2026-12-22T06:09:00Z') },
      { id: 'd', workerInstanceId: 'mia', lastSignAt: new Date('2026-12-22T06:31:00Z') },
      { id: 'e', workerInstanceId: 'mia', lastSignAt: null },
    ];
    expect(sleptOwnRuns(rows, { instanceId: 'mia', presence: fake }).map((row) => row.id)).toEqual(['a']);
    expect(sleptOwnRuns(rows, { instanceId: null, presence: fake })).toEqual([]);
    expect(sleptOwnRuns(rows, { instanceId: 'mia', presence: undefined })).toEqual([]);
  });
});
