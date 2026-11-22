import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/initiative-rules.js';
import * as caps from '../../governor/src/initiative-caps.js';
import {
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  EVIDENCE_CERTAINTIES,
  INITIATIVE_BLOCKER_CODES,
  INITIATIVE_DECISIONS,
  INITIATIVE_KINDS,
  INITIATIVE_ORIGINS,
  INITIATIVE_OUTCOMES,
  INITIATIVE_STATUSES,
  INITIATIVE_TEXT_LIMITS,
  initiativeCreateSchema,
  initiativeListQuerySchema,
  initiativeTransitionSchema,
  initiativeUpdateSchema,
  policyChangeSchema,
  PROPOSED_CONCURRENT_RESEARCH_CAP,
  PROPOSED_DAILY_INITIATIVE_CAP,
} from '../src/index.js';

// Schemi delle iniziative (migrazione 0043): forma delle richieste, nessuna origine dichiarabile, copie delle liste
// chiuse di core e dei tetti del Governor.

const minimal = {
  kind: 'research',
  title: 'Assistente per le offerte',
  objective: 'Ridurre del 30% il tempo di preparazione di un\'offerta',
  responsibleAgentKey: 'rnd',
};

describe('copie controllate', () => {
  it('liste chiuse uguali a quelle di core', () => {
    expect(INITIATIVE_ORIGINS).toEqual(core.INITIATIVE_ORIGINS);
    expect(INITIATIVE_KINDS).toEqual(core.INITIATIVE_KINDS);
    expect(INITIATIVE_STATUSES).toEqual(core.INITIATIVE_STATUSES);
    expect(EVIDENCE_CERTAINTIES).toEqual(core.EVIDENCE_CERTAINTIES);
    expect(INITIATIVE_OUTCOMES).toEqual(core.INITIATIVE_OUTCOMES);
    expect(INITIATIVE_DECISIONS).toEqual(core.INITIATIVE_DECISIONS);
    expect(INITIATIVE_BLOCKER_CODES).toEqual(core.INITIATIVE_BLOCKER_CODES);
    expect(INITIATIVE_TEXT_LIMITS).toEqual(core.INITIATIVE_LIMITS);
  });

  it('tetti uguali a quelli del Governor', () => {
    expect([
      PROPOSED_DAILY_INITIATIVE_CAP,
      DAILY_INITIATIVE_CAP_MIN,
      DAILY_INITIATIVE_CAP_MAX,
      PROPOSED_CONCURRENT_RESEARCH_CAP,
      CONCURRENT_RESEARCH_CAP_MIN,
      CONCURRENT_RESEARCH_CAP_MAX,
    ]).toEqual([
      caps.PROPOSED_DAILY_INITIATIVE_CAP,
      caps.DAILY_INITIATIVE_CAP_MIN,
      caps.DAILY_INITIATIVE_CAP_MAX,
      caps.PROPOSED_CONCURRENT_RESEARCH_CAP,
      caps.CONCURRENT_RESEARCH_CAP_MIN,
      caps.CONCURRENT_RESEARCH_CAP_MAX,
    ]);
  });
});

describe('creazione', () => {
  it('il minimo: tipo, titolo, obiettivo e responsabile; elenchi vuoti per difetto', () => {
    const parsed = initiativeCreateSchema.parse(minimal);
    expect(parsed).toMatchObject({ ...minimal, evidence: [], risks: [], alternatives: [] });
  });

  it("l'origine non si dichiara: il campo è rifiutato", () => {
    expect(initiativeCreateSchema.safeParse({ ...minimal, origin: 'ceo' }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, origin: 'owner' }).success).toBe(false);
  });

  it('evidenze con fonte e certezza; nota vuota ⇒ null; certezza sconosciuta rifiutata', () => {
    const parsed = initiativeCreateSchema.parse({
      ...minimal,
      evidence: [{ source: ' Colloqui con 3 clienti ', certainty: 'fact', note: '  ' }, { source: 'Stima', certainty: 'hypothesis' }],
    });
    expect(parsed.evidence).toEqual([
      { source: 'Colloqui con 3 clienti', certainty: 'fact', note: null },
      { source: 'Stima', certainty: 'hypothesis', note: null },
    ]);
    expect(initiativeCreateSchema.safeParse({ ...minimal, evidence: [{ source: 'x', certainty: 'sure' }] }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, evidence: [{ source: '', certainty: 'fact' }] }).success).toBe(false);
    expect(
      initiativeCreateSchema.safeParse({ ...minimal, evidence: Array.from({ length: 21 }, () => ({ source: 'x', certainty: 'fact' })) }).success,
    ).toBe(false);
  });

  it('tetti di rischi e alternative, costo massimo maggiore di zero, data valida', () => {
    expect(initiativeCreateSchema.safeParse({ ...minimal, alternatives: Array.from({ length: 11 }, (_, i) => `A${i}`) }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, risks: ['x'.repeat(501)] }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, maxCostEur: '0.00' }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, maxCostEur: '1.234' }).success).toBe(false);
    expect(initiativeCreateSchema.parse({ ...minimal, maxCostEur: '1500' }).maxCostEur).toBe('1500');
    expect(initiativeCreateSchema.parse({ ...minimal, maxCostEur: '' }).maxCostEur).toBeNull();
    expect(initiativeCreateSchema.safeParse({ ...minimal, deadline: '31/12/2026' }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, title: 'x'.repeat(201) }).success).toBe(false);
    expect(initiativeCreateSchema.safeParse({ ...minimal, kind: 'altro' }).success).toBe(false);
  });
});

describe('modifica e transizioni', () => {
  it('la modifica chiede la versione letta; il tipo non si cambia', () => {
    expect(initiativeUpdateSchema.safeParse({ title: 'Nuovo' }).success).toBe(false);
    expect(initiativeUpdateSchema.parse({ expectedVersion: 2, title: 'Nuovo' })).toEqual({ expectedVersion: 2, title: 'Nuovo' });
    expect(initiativeUpdateSchema.safeParse({ expectedVersion: 2, kind: 'strategic' }).success).toBe(false);
    expect(initiativeUpdateSchema.parse({ expectedVersion: 2, stopRule: '' }).stopRule).toBeNull();
  });

  it('transizione: stato noto, versione, motivo e consuntivo facoltativi nella forma', () => {
    expect(initiativeTransitionSchema.parse({ to: 'PROPOSED', expectedVersion: 1 })).toEqual({ to: 'PROPOSED', expectedVersion: 1 });
    expect(initiativeTransitionSchema.safeParse({ to: 'DONE', expectedVersion: 1 }).success).toBe(false);
    expect(initiativeTransitionSchema.safeParse({ to: 'CANCELLED', expectedVersion: 1, reason: 'x'.repeat(501) }).success).toBe(false);
    expect(
      initiativeTransitionSchema.parse({
        to: 'COMPLETED',
        expectedVersion: 6,
        report: { outcome: 'stopped', actualCostEur: '0', decision: 'stop', report: 'Nessun interesse' },
      }).report,
    ).toEqual({ outcome: 'stopped', actualCostEur: '0', decision: 'stop', report: 'Nessun interesse' });
    expect(initiativeTransitionSchema.safeParse({ to: 'COMPLETED', expectedVersion: 6, report: { outcome: 'boh' } }).success).toBe(false);
  });

  it('filtri dell\'elenco', () => {
    expect(initiativeListQuerySchema.parse({ status: 'IN_PROGRESS', kind: 'research', origin: 'owner' })).toMatchObject({
      status: 'IN_PROGRESS',
      kind: 'research',
      origin: 'owner',
      limit: 50,
      offset: 0,
    });
    expect(initiativeListQuerySchema.safeParse({ status: 'in_progress' }).success).toBe(false);
  });
});

describe('policy', () => {
  it('i due comandi dei tetti con i loro limiti', () => {
    const change = (command: unknown) => policyChangeSchema.safeParse({ expectedVersion: 0, command, reason: 'Motivo' }).success;
    expect(change({ kind: 'set_daily_initiative_cap', cap: 3 })).toBe(true);
    expect(change({ kind: 'set_daily_initiative_cap', cap: 21 })).toBe(false);
    expect(change({ kind: 'set_concurrent_research_cap', cap: 10 })).toBe(true);
    expect(change({ kind: 'set_concurrent_research_cap', cap: 0 })).toBe(false);
    expect(change({ kind: 'set_concurrent_research_cap', cap: 1.5 })).toBe(false);
  });
});
