import type { PresenceMark } from '@iconweave/core';
import type { PresenceGate, SleepWitness } from '../system-presence.js';

/** Presenza delle prove: sempre sveglia, mai un sonno, a meno che la prova non lo dica. */
export class FakePresence implements PresenceGate, SleepWitness {
  awake = true;
  /** Il prossimo `sleptSince` risponde sì (un sonno durante l'esecuzione). */
  slept = false;
  marks = 0;

  awakeEnough(): boolean {
    return this.awake;
  }

  mark(): PresenceMark {
    this.marks += 1;
    return { at: { wallMs: 0, monoMs: null }, sleeps: 0 };
  }

  sleptSince(): boolean {
    return this.slept;
  }
}
