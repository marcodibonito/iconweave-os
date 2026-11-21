import { BadRequestException } from '@nestjs/common';
import { OUTCOME_REASON_CODE_VALUES } from '@iconweave/contracts';
import { OUTCOME_REASON_CODES } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { parseOutcomeSummaryQuery } from './opportunity-outcome.service.js';

// Copia dei motivi del consuntivo tra core e contratti, e richiesta degli indicatori dell'anno.

describe('consuntivo', () => {
  it('i motivi dei contratti sono quelli di core', () => {
    expect([...OUTCOME_REASON_CODE_VALUES]).toEqual([...OUTCOME_REASON_CODES]);
  });

  it('anno e pagine: valori validi passano, gli altri ⇒ 400 con il campo', () => {
    expect(parseOutcomeSummaryQuery({})).toEqual({ limit: 50, offset: 0 });
    expect(parseOutcomeSummaryQuery({ year: '2025', limit: '1000' })).toEqual({ year: 2025, limit: 1000, offset: 0 });
    for (const [query, field] of [
      [{ year: '1999' }, 'year'],
      [{ year: 'oggi' }, 'year'],
      [{ limit: '1001' }, 'limit'],
    ] as const) {
      try {
        parseOutcomeSummaryQuery(query);
        throw new Error('atteso un rifiuto');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({ statusCode: 400, code: 'REQUEST_INVALID', field });
      }
    }
  });
});
