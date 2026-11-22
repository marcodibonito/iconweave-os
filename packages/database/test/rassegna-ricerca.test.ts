import { type WeeklyReviewFacts, type WeeklyReviewInitiative, weeklyReviewFactsSchema } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { fitWeeklyReviewFacts, redactNames, WEEKLY_REVIEW_FACTS_MAX_BYTES, weeklyReviewFactsBytes } from '../src/weekly-review-facts.js';

// Rassegna della ricerca, regole pure del lettore: nomi tolti dai testi e dati ridotti alla dimensione della richiesta.

const initiative = (index: number, entries: number): WeeklyReviewInitiative => ({
  ref: `I${index + 1}`,
  initiativeId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  kind: 'research',
  status: 'IN_PROGRESS',
  origin: 'owner',
  title: 'T'.repeat(200),
  objective: 'O'.repeat(600),
  completionCriterion: 'C'.repeat(400),
  stopRule: 'S'.repeat(400),
  redacted: false,
  deadline: '2026-12-31',
  daysToDeadline: 38,
  overdue: false,
  closedOn: null,
  lastActivityOn: '2026-11-23',
  spending: { maxCostEur: '100.00', spentEur: '0.00', remainingEur: '100.00', overMaxCost: false },
  journal: {
    entries: Array.from({ length: entries }, (_, i) => ({
      kind: 'finding' as const,
      createdOn: '2026-11-23',
      text: `${i}`.padEnd(400, 'x'),
      source: 'F'.repeat(200),
      certainty: 'fact' as const,
      amountEur: null,
      spentOn: null,
    })),
    omitted: 0,
  },
});

const facts = (count: number, entries: number): WeeklyReviewFacts => ({
  schemaVersion: 1,
  generatedAt: '2026-11-23T08:00:00.000Z',
  week: { from: '2026-11-17', to: '2026-11-23', timeZone: 'Europe/Rome' },
  currency: 'EUR',
  initiatives: Array.from({ length: count }, (_, i) => initiative(i, entries)),
  omittedInitiatives: 0,
  otherInitiatives: { total: 0, byStatus: [] },
  caps: { dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 }, concurrentResearchCap: { limit: 2, proposed: true, active: 1 } },
});

describe('dimensione dei dati', () => {
  it('sotto il tetto restano uguali', () => {
    const small = facts(2, 2);
    expect(fitWeeklyReviewFacts(small)).toEqual(small);
  });

  it('il caso peggiore (20 iniziative, 10 voci ciascuna) scende sotto il tetto togliendo prima le voci più vecchie', () => {
    const big = facts(20, 10);
    expect(weeklyReviewFactsBytes(big)).toBeGreaterThan(WEEKLY_REVIEW_FACTS_MAX_BYTES);
    const fitted = fitWeeklyReviewFacts(big);
    expect(weeklyReviewFactsBytes(fitted)).toBeLessThanOrEqual(WEEKLY_REVIEW_FACTS_MAX_BYTES);
    expect(weeklyReviewFactsSchema.parse(fitted)).toEqual(fitted);
    const kept = fitted.initiatives.reduce((n, item) => n + item.journal.entries.length, 0);
    const omitted = fitted.initiatives.reduce((n, item) => n + item.journal.omitted, 0);
    expect(kept + omitted + fitted.omittedInitiatives * 10).toBe(200);
    // Le voci tolte sono le più vecchie (in coda): la prima di ogni elenco rimasto è ancora la «0».
    for (const item of fitted.initiatives) if (item.journal.entries.length > 0) expect(item.journal.entries[0]?.text.startsWith('0')).toBe(true);
    // L'originale non cambia.
    expect(big.initiatives[0]?.journal.entries).toHaveLength(10);
  });

  it('finite le voci si tolgono le iniziative meno recenti, mai la prima; i riferimenti restano in fila', () => {
    const fitted = fitWeeklyReviewFacts(facts(20, 0), 6_000);
    expect(fitted.initiatives.length).toBeGreaterThanOrEqual(1);
    expect(fitted.initiatives.length + fitted.omittedInitiatives).toBe(20);
    expect(fitted.initiatives.map((item) => item.ref)).toEqual(fitted.initiatives.map((_, i) => `I${i + 1}`));
    expect(fitWeeklyReviewFacts(facts(3, 0), 10).initiatives).toHaveLength(1);
  });
});

describe('nomi tolti dai testi', () => {
  it('nome intero e parti di almeno quattro lettere, come parole a sé e senza maiuscole', () => {
    expect(redactNames('Ne parla Marco Di Bonito con marco', ['Marco Di Bonito'])).toEqual({
      text: 'Ne parla [nome omesso] con [nome omesso]',
      redacted: true,
    });
    expect(redactNames('Bonitoni e Di', ['Marco Di Bonito'])).toEqual({ text: 'Bonitoni e Di', redacted: false });
    // I caratteri speciali del nome valgono alla lettera (nessuna espressione regolare dal nome).
    expect(redactNames('Testo (a+b) aab', ['a+b'])).toEqual({ text: 'Testo ([nome omesso]) aab', redacted: true });
    expect(redactNames('niente', [])).toEqual({ text: 'niente', redacted: false });
  });
});
