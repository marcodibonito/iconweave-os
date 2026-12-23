import { describe, expect, it } from 'vitest';
import {
  awakeEnough,
  awakeSinceMs,
  observePresence,
  presenceMark,
  type PresenceSample,
  SYSTEM_AWAKE_MIN_MINUTES,
  SYSTEM_PRESENCE_TICK_SECONDS,
  SYSTEM_SLEEP_GAP_SECONDS,
  sleptBetween,
  sleptSince,
  type SystemPresenceState,
} from '../src/index.js';

// Presenza del computer (puntata 107): orologio e monotono iniettati come numeri, nessun sonno vero.

const T0 = Date.parse('2026-12-23T06:00:00.000Z');
/** Campione con il monotono che avanza come l'orologio (il caso del Mac di oggi). */
const both = (seconds: number, mono = seconds): PresenceSample => ({ wallMs: T0 + seconds * 1000, monoMs: mono * 1000 });
const wallOnly = (seconds: number): PresenceSample => ({ wallMs: T0 + seconds * 1000, monoMs: null });

/** Giri regolari ogni 15 s da `from` a `to` (compresi), con monotono uguale all'orologio salvo uno scarto fisso. */
function ticks(state: SystemPresenceState | null, from: number, to: number, monoOffset = 0): SystemPresenceState | null {
  let current = state;
  for (let s = from; s <= to; s += SYSTEM_PRESENCE_TICK_SECONDS) current = observePresence(current, both(s, s - monoOffset));
  return current;
}

describe('presenza del computer', () => {
  it('valori proposti: la soglia di veglia è molto più lunga di un risveglio del sistema, il buco più lungo del giro', () => {
    expect(SYSTEM_AWAKE_MIN_MINUTES * 60).toBeGreaterThan(13 * 10);
    expect(SYSTEM_SLEEP_GAP_SECONDS).toBeGreaterThan(SYSTEM_PRESENCE_TICK_SECONDS * 3);
  });

  it('senza campioni non è sveglio abbastanza; dopo tre minuti di giri regolari sì', () => {
    expect(awakeEnough(null, both(0))).toBe(false);
    const state = ticks(null, 0, 165);
    expect(awakeEnough(state, both(170))).toBe(false);
    expect(awakeEnough(ticks(state, 180, 180), both(180))).toBe(true);
    expect(awakeSinceMs(state, both(170))).toBe(T0);
  });

  it('risveglio breve (DarkWake): un buco di 17 minuti fa ripartire il conto, tre secondi non bastano', () => {
    const awake = ticks(null, 0, 600)!;
    expect(awakeEnough(awake, both(600))).toBe(true);
    // il computer dorme 17 minuti; al risveglio il primo giro vede il buco (orologio e monotono avanzano entrambi)
    const woke = observePresence(awake, both(600 + 17 * 60));
    expect(woke.sleeps).toBe(1);
    expect(woke.awakeSinceMs).toBe(T0 + (600 + 17 * 60) * 1000);
    expect(awakeEnough(woke, both(600 + 17 * 60 + 3))).toBe(false);
  });

  it('un sonno non ancora campionato vale come risveglio adesso (il giro pianificato può arrivare prima del campione)', () => {
    const awake = ticks(null, 0, 600);
    expect(awakeSinceMs(awake, both(600 + 1020))).toBe(T0 + 1620 * 1000);
    expect(awakeEnough(awake, both(600 + 1020))).toBe(false);
  });

  it('monotono fermo durante il sonno: lo scarto tra gli orologi basta anche senza buco tra i giri', () => {
    // giri ogni 15 s di orologio, ma il monotono resta indietro di 5 minuti (un sonno fra due campioni ravvicinati)
    const before = both(0, 0);
    expect(sleptBetween(before, { wallMs: T0 + 15_000, monoMs: 15_000 })).toBe(false);
    expect(sleptBetween(before, { wallMs: T0 + 45_000, monoMs: 45_000 - 61_000 })).toBe(true);
    // scarto sotto la soglia: niente
    expect(sleptBetween(before, { wallMs: T0 + 45_000, monoMs: 45_000 - 59_000 })).toBe(false);
  });

  it('senza monotono vale solo il buco', () => {
    expect(sleptBetween(wallOnly(0), wallOnly(60))).toBe(false);
    expect(sleptBetween(wallOnly(0), wallOnly(61))).toBe(true);
    expect(sleptBetween(both(0), wallOnly(45))).toBe(false);
  });

  it('orologio indietro: poco è un campione in ritardo e non cambia nulla, molto è un conto da capo', () => {
    const state = ticks(null, 0, 300)!;
    expect(observePresence(state, wallOnly(290))).toBe(state);
    const back = observePresence(state, wallOnly(100));
    expect(back.sleeps).toBe(1);
    expect(back.awakeSinceMs).toBe(T0 + 100_000);
  });

  it('sonno durante un lavoro: visto da un campione, da un buco non ancora campionato o dallo scarto tra gli orologi', () => {
    const awake = ticks(null, 0, 600)!;
    const mark = presenceMark(awake, both(600));
    // lavoro lungo da sveglio: nessun sonno
    expect(sleptSince(mark, ticks(awake, 615, 1500), both(1500))).toBe(false);
    // un campione ha visto il sonno
    const slept = observePresence(awake, both(1800));
    expect(sleptSince(mark, slept, both(1801))).toBe(true);
    // il lavoro finisce al risveglio, prima del campione
    expect(sleptSince(mark, awake, both(1800))).toBe(true);
    // monotono fermo: scarto di 10 minuti dal segno, con i giri regolari dopo il risveglio
    const resumed = ticks(awake, 615, 1200, 600);
    expect(sleptSince(mark, resumed, both(1200, 600))).toBe(true);
  });

  it('un sonno prima del segno non conta', () => {
    const woke = ticks(observePresence(ticks(null, 0, 60), both(2000)), 2015, 2300)!;
    const mark = presenceMark(woke, both(2300));
    expect(sleptSince(mark, ticks(woke, 2315, 2400), both(2400))).toBe(false);
  });
});
