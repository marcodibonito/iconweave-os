import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';
import { mailCandidateAcceptSpec, mailCandidateDiscardSpec } from './mail-forms';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('candidati lead dalla posta', () => {
  it('accettazione: campi facoltativi, vuoti ⇒ quelli del messaggio e la base predefinita (li sceglie l’API)', () => {
    const result = prepare(mailCandidateAcceptSpec, form({ contactName: '', companyName: '', legalBasis: '' }));
    expect(result.ok).toBe(true);
    expect(result.ok && result.input).toEqual({ contactName: '', companyName: '', legalBasis: '' });
    const filled = prepare(mailCandidateAcceptSpec, form({ contactName: 'Anna Rossi', companyName: 'Rossi Srl', legalBasis: 'Richiesta di preventivo' }));
    expect(filled.ok && filled.input).toMatchObject({ contactName: 'Anna Rossi', companyName: 'Rossi Srl' });
  });

  it('accettazione: testo troppo lungo ⇒ errore accanto al campo', () => {
    const result = prepare(mailCandidateAcceptSpec, form({ contactName: 'x'.repeat(201), companyName: '', legalBasis: '' }));
    expect(!result.ok && result.state.fieldErrors.contactName).toBeTruthy();
  });

  it('scarto: motivo facoltativo, al massimo 500 caratteri', () => {
    expect(prepare(mailCandidateDiscardSpec, form({ reason: '' })).ok).toBe(true);
    const long = prepare(mailCandidateDiscardSpec, form({ reason: 'x'.repeat(501) }));
    expect(!long.ok && long.state.fieldErrors.reason).toBeTruthy();
  });

  it('i moduli sono disponibili per nome al modulo nel browser', () => {
    expect(FORM_SPECS.mailCandidateAccept).toBeDefined();
    expect(FORM_SPECS.mailCandidateDiscard).toBeDefined();
  });
});
