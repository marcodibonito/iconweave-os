import { performance } from 'node:perf_hooks';
import {
  awakeEnough,
  awakeSinceMs,
  observePresence,
  type PresenceMark,
  presenceMark,
  type PresenceSample,
  sleptAfterInstant,
  sleptSince,
  SYSTEM_PRESENCE_TICK_SECONDS,
  type SystemPresenceState,
} from '@iconweave/core';

// Presenza del computer (puntata 107): un solo oggetto per tutto il worker. Un giro ogni 15 s prende un campione
// (orologio e monotono); le regole sono `system-presence-rules` di core. Lo usano:
// - i giri dei lavori pianificati (letture, backup, conservazione, battito, rapporti): partono solo col computer sveglio
//   da almeno `SYSTEM_AWAKE_MIN_MINUTES` (`PresenceGate`);
// - le esecuzioni (importazioni, posta, calendario, backup): un segno all'inizio e, se finiscono con un errore passeggero,
//   la domanda «ha dormito?» (`SleepWitness`);
// - il Notifier, per la tolleranza della copia di backup dovuta (da quando è sveglio).
// Tutto in memoria: al riavvio del worker il conto riparte.

/** Il giro di un lavoro pianificato chiede solo questo. */
export interface PresenceGate {
  awakeEnough(): boolean;
}

/** Un'esecuzione chiede solo questo. */
export interface SleepWitness {
  mark(): PresenceMark;
  sleptSince(mark: PresenceMark): boolean;
  /**
   * Il computer ha dormito dopo questo istante (puntata 109)? Solo per un'ora scritta da questo stesso processo (l'ultimo
   * segno di vita di un'esecuzione della propria istanza): i sonni li conosce solo il processo che li ha visti.
   */
  sleptAfter(instant: Date): boolean;
}

/**
 * Esecuzioni della propria istanza rimaste senza segni di vita perché il computer dormiva (puntata 109): quelle con un
 * sonno visto dopo l'ultimo segno di vita. Un'esecuzione di un'altra istanza, o senza istanza, non c'è mai: di un altro
 * processo non si conoscono i sonni, e senza prova si resta al codice di prima.
 */
export function sleptOwnRuns<Row extends { id: string; workerInstanceId: string | null; lastSignAt: Date | null }>(
  rows: readonly Row[],
  input: { instanceId: string | null | undefined; presence: SleepWitness | undefined },
): Row[] {
  const { instanceId, presence } = input;
  if (!instanceId || !presence) return [];
  return rows.filter((row) => row.workerInstanceId === instanceId && row.lastSignAt !== null && presence.sleptAfter(row.lastSignAt));
}

export interface SystemPresenceOptions {
  /** Orologio (predefinito l'ora di sistema). */
  clock?: { now(): Date };
  /**
   * Orologio monotono in millisecondi. Predefinito `performance.now()`; con un orologio iniettato e senza monotono, il
   * monotono non si usa (vale solo il buco tra i campioni), così un orario finto non sembra uno scarto tra gli orologi.
   */
  monotonic?: () => number;
  /** Solo per le prove del worker intero: minuti di veglia richiesti (predefinito `SYSTEM_AWAKE_MIN_MINUTES`). */
  awakeMinMinutes?: number;
}

export class SystemPresence implements PresenceGate, SleepWitness {
  private readonly clock: { now(): Date };
  private readonly monotonic: (() => number) | null;
  private state: SystemPresenceState | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly awakeMinMs: number | null;

  constructor(options: SystemPresenceOptions = {}) {
    this.clock = options.clock ?? { now: () => new Date() };
    this.monotonic = options.monotonic ?? (options.clock ? null : () => performance.now());
    this.awakeMinMs = options.awakeMinMinutes === undefined ? null : options.awakeMinMinutes * 60_000;
  }

  private sample(at?: Date): PresenceSample {
    // un orario passato da chi chiama non ha un monotono che gli corrisponda
    if (at) return { wallMs: at.getTime(), monoMs: null };
    return { wallMs: this.clock.now().getTime(), monoMs: this.monotonic ? this.monotonic() : null };
  }

  /** Un campione: dal giro periodico, oppure con l'orario di chi chiama (il Notifier, a ogni suo giro). */
  observe(at?: Date): void {
    this.state = observePresence(this.state, this.sample(at));
  }

  /** Da quando il computer è sveglio senza interruzioni, visto adesso (o all'orario indicato). */
  awakeSince(at?: Date): Date | null {
    const since = awakeSinceMs(this.state, this.sample(at));
    return since === null ? null : new Date(since);
  }

  awakeEnough(): boolean {
    const now = this.sample();
    if (this.awakeMinMs === null) return awakeEnough(this.state, now);
    const since = awakeSinceMs(this.state, now);
    return since !== null && now.wallMs - since >= this.awakeMinMs;
  }

  mark(): PresenceMark {
    return presenceMark(this.state, this.sample());
  }

  sleptSince(mark: PresenceMark): boolean {
    return sleptSince(mark, this.state, this.sample());
  }

  sleptAfter(instant: Date): boolean {
    return sleptAfterInstant(this.state, instant.getTime(), this.sample());
  }

  /** Giro ogni `SYSTEM_PRESENCE_TICK_SECONDS` (timer che non tiene vivo il processo). */
  start(): void {
    if (this.timer) return;
    this.observe();
    this.timer = setInterval(() => this.observe(), SYSTEM_PRESENCE_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
