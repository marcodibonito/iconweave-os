import { describe, expect, it } from 'vitest';
import { check, prepare } from './crm-forms';
import { ackField, attestField, attestNoteField, gateDecisionSpec, gateFieldName, readGateDecisionForm } from './gate-forms';

// Modulo del verbale: caselle e note lette per codice, conferme solo senza No-Go, condizioni solo con No-Go, errori
// degli elenchi riportati accanto alla casella del codice.

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.append(name, value);
  return data;
}

const base = { expectedVersion: '2', releasedVersion: 'v1', ownerName: 'Proprietario', reviewOn: '2026-12-15', reason: 'Perché sì' };

describe('modulo del verbale di un gate', () => {
  it('Go: attestate con la nota, confermate, nessuna condizione per ripresentarsi', () => {
    const input = readGateDecisionForm(
      form({
        ...base,
        decision: 'go',
        [attestField('T01')]: 'on',
        [attestNoteField('T01')]: ' nota ',
        [attestNoteField('T02')]: 'ignorata: casella non spuntata',
        [ackField('L2_CONSENT_CONSUMED')]: 'on',
        resubmitConditions: 'non vale con un Go',
        approvedBudgetEur: '1.250,50',
      }),
    );
    expect(input).toMatchObject({
      expectedVersion: 2,
      decision: 'go',
      attested: [{ code: 'T01', note: ' nota ' }],
      acknowledgedUnmet: ['L2_CONSENT_CONSUMED'],
      resubmitConditions: '',
      approvedBudgetEur: '1250.50',
    });
    expect(prepare(gateDecisionSpec, form({ ...base, decision: 'go', [attestField('T01')]: 'on' })).ok).toBe(true);
  });

  it('No-Go: nessuna conferma anche se spuntata, condizioni lette', () => {
    const input = readGateDecisionForm(form({ ...base, decision: 'no_go', [ackField('X_Y')]: 'on', resubmitConditions: 'Restore provato' }));
    expect(input.acknowledgedUnmet).toEqual([]);
    expect(input.resubmitConditions).toBe('Restore provato');
  });

  it('errori dello schema accanto al campo, anche sugli elenchi', () => {
    const state = check(gateDecisionSpec, readGateDecisionForm(form({ ...base, decision: 'forse', reviewOn: '15/12', [attestField('T01')]: 'on', [attestNoteField('T01')]: 'x'.repeat(501) })));
    expect(state?.fieldErrors).toHaveProperty('decision');
    expect(state?.fieldErrors).toHaveProperty('reviewOn');
    expect(state?.fieldErrors).toHaveProperty(attestNoteField('T01'));
    const version = check(gateDecisionSpec, readGateDecisionForm(form({ ...base, expectedVersion: 'x', decision: 'go' })));
    expect(version?.formError).toBeDefined();
  });

  it('campi dell\'API ⇒ campi del modulo', () => {
    const attested = [{ code: 'T01' }, { code: 'T05' }];
    expect(gateFieldName('attested.1.code', attested)).toBe('attest.T05');
    expect(gateFieldName('attested.0.note', attested)).toBe('attestNote.T01');
    expect(gateFieldName('attested.7.code', attested)).toBe('attested');
    expect(gateFieldName('acknowledgedUnmet', attested)).toBe('acknowledgedUnmet');
    expect(gateFieldName('acknowledgedUnmet.2', attested)).toBe('acknowledgedUnmet');
    expect(gateFieldName('reviewOn', attested)).toBe('reviewOn');
  });
});
