import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { comparisonCreateSpec, readComparisonChoice, readComparisonOutcome, revealSpec, voteSpec } from './model-comparison-forms';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

const form = (entries: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe('partenza', () => {
  it('voci e casi ripetuti, tetto in forma italiana, conferma del tetto basso', () => {
    const prepared = prepare(
      comparisonCreateSpec,
      form([
        ['entryIds', A],
        ['entryIds', B],
        ['caseKeys', 'mail_triage'],
        ['capEur', '100,50'],
        ['expectedMaxCostEur', '0.0800'],
        ['acceptCapBelowMax', 'on'],
      ]),
    );
    expect(prepared).toEqual({
      ok: true,
      input: { entryIds: [A, B], caseKeys: ['mail_triage'], capEur: '100.50', expectedMaxCostEur: '0.0800', acceptCapBelowMax: true },
    });
  });

  it('tetto mancante o a zero: errore accanto al campo', () => {
    for (const cap of ['', '0']) {
      const prepared = prepare(comparisonCreateSpec, form([['entryIds', A], ['entryIds', B], ['caseKeys', 'mail_triage'], ['capEur', cap], ['expectedMaxCostEur', '0.0800']]));
      expect(prepared.ok).toBe(false);
      if (!prepared.ok) expect(prepared.state.fieldErrors.capEur).toBeDefined();
    }
  });
});

describe('voto', () => {
  it('tutti i criteri del caso, interi da 1 a 5; uno mancante ⇒ errore accanto al suo campo', () => {
    const spec = voteSpec('mail_triage');
    expect(spec.fields).toEqual(['scores.motivazione', 'scores.prudenza', 'note', 'expectedVersion']);
    const ok = prepare(spec, form([['scores.motivazione', '4'], ['scores.prudenza', '5'], ['note', ''], ['expectedVersion', '0']]));
    expect(ok).toMatchObject({ ok: true, input: { scores: { motivazione: 4, prudenza: 5 }, expectedVersion: 0 } });
    const missing = prepare(spec, form([['scores.motivazione', '4'], ['expectedVersion', '0']]));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.state.fieldErrors)).toContain('scores.prudenza');
    // Un criterio in più dal browser non entra: i criteri li scrive il codice
    const extra = prepare(spec, form([['scores.motivazione', '4'], ['scores.prudenza', '5'], ['scores.tono', '1'], ['expectedVersion', '0']]));
    expect(extra.ok && Object.keys(extra.input.scores)).toEqual(['motivazione', 'prudenza']);
  });

  it('scoperta: confirmEarly solo con «true»', () => {
    expect(prepare(revealSpec, form([['confirmEarly', 'true']]))).toEqual({ ok: true, input: { confirmEarly: true } });
    expect(prepare(revealSpec, form([['confirmEarly', 'sì']]))).toEqual({ ok: true, input: { confirmEarly: false } });
  });
});

describe('indirizzo', () => {
  it('scelta dall’indirizzo: solo identificativi validi, al più quattro, casi noti nell’ordine del registro', () => {
    expect(readComparisonChoice({ voce: [A, 'x', A, B], caso: ['offer_draft', 'lead_qualification', 'issue_with_tests'] })).toEqual({
      entryIds: [A, B],
      caseKeys: ['lead_qualification', 'offer_draft'],
    });
    expect(readComparisonChoice({})).toEqual({ entryIds: [], caseKeys: [] });
  });

  it('esiti: solo i valori noti', () => {
    expect(readComparisonOutcome('voto-salvato')).toBe('voto-salvato');
    expect(readComparisonOutcome('<script>')).toBeNull();
    expect(readComparisonOutcome(['voto-salvato'])).toBeNull();
  });
});
