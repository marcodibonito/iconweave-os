import { MAIL_IGNORE_REASONS } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { ignoredSummary } from './importer.js';

// Avviso riassuntivo degli scarti dei lead per motivo: testo deterministico, solo numeri, nessun dato dei messaggi.

describe('scarti per motivo', () => {
  it('nessuno scartato: nessun avviso', () => {
    expect(ignoredSummary({})).toBeNull();
    expect(ignoredSummary({ KNOWN_SENDER: 0 })).toBeNull();
  });

  it("ordine delle regole, non quello d'arrivo; singolare e plurale; solo i motivi presenti", () => {
    const summary = ignoredSummary({ KNOWN_SENDER: 6, AUTOMATED_HEADER: 30, AUTOMATED_SENDER: 12 });
    expect(summary).toEqual({
      code: 'IGNORED_BY_REASON',
      message: 'Messaggi scartati dalle regole: 48 (30 posta automatica (intestazioni), 12 mittenti automatici, 6 mittenti già noti).',
      messageRef: null,
    });
    expect(ignoredSummary({ AUTOMATED_SENDER: 12, KNOWN_SENDER: 6, AUTOMATED_HEADER: 30 })).toEqual(summary);
    expect(ignoredSummary({ SENDER_INVALID: 1, KNOWN_SENDER: 1 })?.message).toBe(
      'Messaggi scartati dalle regole: 2 (1 mittente non leggibile, 1 mittente già noto).',
    );
  });

  it('ogni motivo delle regole ha un testo, senza indirizzi', () => {
    const all = Object.fromEntries(MAIL_IGNORE_REASONS.map((reason) => [reason, 2]));
    const message = ignoredSummary(all)?.message ?? '';
    expect(message).toMatch(/^Messaggi scartati dalle regole: 12 \(/);
    expect(message.match(/\b2 /g)).toHaveLength(MAIL_IGNORE_REASONS.length);
    expect(message).not.toMatch(/@/);
  });
});
