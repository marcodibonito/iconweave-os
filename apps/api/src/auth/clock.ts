/** Orologio dell'accesso: nelle prove si sostituisce solo questo. */
export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('CLOCK');

export const systemClock: Clock = { now: () => new Date() };
