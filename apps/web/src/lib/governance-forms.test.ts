import { describe, expect, it } from 'vitest';
import { check, prepare } from './crm-forms';
import {
  capabilityGrantSpec,
  capabilityReactivateSpec,
  capabilityRevokeSpec,
  capabilitySuspendSpec,
  centsToEuroInput,
  emergencyStopSpec,
  EVIDENCE_MESSAGE,
  euroToCents,
  GOVERNANCE_CODE_FIELDS,
  MAX_COST_MESSAGE,
  parseList,
  versionConflictMessage,
} from './governance-forms';
import { fromApiError } from './form-state';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const grant = (overrides: Record<string, string> = {}) =>
  form({
    expectedVersion: '0',
    agentKey: 'cfo',
    operationType: 'fic.issued_invoices.list',
    maxLevel: 'L0',
    resources: '',
    recipients: '',
    maxCost: '0,00',
    expiresAt: '',
    reason: 'Lettura delle fatture per il consuntivo',
    evidence: 'Prova in sola lettura sul conto di prova',
    ...overrides,
  });

describe('lettura dei campi', () => {
  it('elenco: una voce per riga o separata da virgole, senza doppioni; vuoto ⇒ nessun vincolo', () => {
    expect(parseList('a@x.it\n @y.it , a@x.it;')).toEqual(['a@x.it', '@y.it']);
    expect(parseList('  \n ')).toBeNull();
  });

  it('euro ⇒ centesimi interi; testo non valido resta testo', () => {
    expect(euroToCents('0,50')).toBe(50);
    expect(euroToCents('1.250,5')).toBe(125050);
    expect(euroToCents('2')).toBe(200);
    expect(euroToCents('1,234')).toBe('1,234');
    expect(euroToCents('')).toBe('');
    expect(centsToEuroInput(125050)).toBe('1250,50');
  });
});

describe('concessione di un permesso', () => {
  it('modulo completo ⇒ corpo della richiesta come lo vuole l\'API', () => {
    const result = prepare(capabilityGrantSpec, grant({ resources: 'azienda-1', maxCost: '0,10' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toEqual({
      expectedVersion: 0,
      command: {
        kind: 'grant',
        capability: {
          agentKey: 'cfo',
          operationType: 'fic.issued_invoices.list',
          maxLevel: 'L0',
          allowedResources: ['azienda-1'],
          allowedRecipients: null,
          maxCostCentsPerAction: 10,
          expiresAt: null,
        },
      },
      reason: 'Lettura delle fatture per il consuntivo',
      evidence: 'Prova in sola lettura sul conto di prova',
    });
  });

  it('senza motivazione ⇒ errore accanto al campo', () => {
    const state = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ reason: '  ' })));
    expect(state?.fieldErrors).toEqual({ reason: 'Campo obbligatorio' });
  });

  it('senza evidenze ⇒ errore accanto al campo (concedere è un allentamento)', () => {
    const state = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ evidence: '' })));
    expect(state?.fieldErrors).toEqual({ evidence: EVIDENCE_MESSAGE });
  });

  it('tetto di costo e destinatari non validi ⇒ errori sui rispettivi campi', () => {
    const state = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ maxCost: 'tanto', recipients: 'non-un-indirizzo' })));
    expect(state?.fieldErrors.maxCost).toBe(MAX_COST_MESSAGE);
    expect(state?.fieldErrors.recipients).toMatch(/Destinatario/);
  });

  it('livello sotto quello di base ⇒ errore sul livello', () => {
    const state = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ operationType: 'mail.message.send', maxLevel: 'L1' })));
    expect(state?.fieldErrors.maxLevel).toBe('Per questa operazione il livello minimo è L2.');
  });

  it('L3 non si concede: né come livello né come operazione', () => {
    const level = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ maxLevel: 'L3' })));
    expect(level?.fieldErrors.maxLevel).toBeTruthy();
    const operation = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ operationType: 'payment.transfer.execute', maxLevel: 'L2' })));
    expect(operation?.fieldErrors.operationType).toMatch(/riservata al proprietario/);
  });

  it('operazione non più nel registro (fic.payments.list) ⇒ errore sull\'operazione, non si concede', () => {
    const state = check(capabilityGrantSpec, capabilityGrantSpec.read(grant({ operationType: 'fic.payments.list', maxLevel: 'L0' })));
    expect(state?.fieldErrors.operationType).toBe("L'operazione non è nel registro delle operazioni: non si può concedere.");
  });

  it('scadenza scritta nel fuso dell\'interfaccia ⇒ istante ISO', () => {
    const result = prepare(capabilityGrantSpec, grant({ expiresAt: '2026-12-31T18:00' }));
    expect(result.ok).toBe(true);
    if (result.ok && result.input.command.kind === 'grant') {
      expect(result.input.command.capability.expiresAt).toBe('2026-12-31T17:00:00.000Z');
    }
  });
});

describe('sospensione, riattivazione, revoca', () => {
  const ref = { expectedVersion: '3', agentKey: 'cfo', operationType: 'fic.issued_invoices.list' };

  it('sospensione: un solo motivo per la sospensione e per la modifica', () => {
    const result = prepare(capabilitySuspendSpec, form({ ...ref, reason: 'Verifica in corso' }));
    expect(result.ok && result.input).toEqual({
      expectedVersion: 3,
      command: { kind: 'suspend', agentKey: 'cfo', operationType: 'fic.issued_invoices.list', reason: 'Verifica in corso' },
      reason: 'Verifica in corso',
    });
    const empty = check(capabilitySuspendSpec, capabilitySuspendSpec.read(form({ ...ref, reason: '' })));
    expect(empty?.fieldErrors).toEqual({ reason: 'Campo obbligatorio' });
    expect(empty?.formError).toBeUndefined();
  });

  it('riattivazione: servono motivazione ed evidenze', () => {
    const state = check(capabilityReactivateSpec, capabilityReactivateSpec.read(form({ ...ref, reason: 'Verifica chiusa', evidence: '' })));
    expect(state?.fieldErrors).toEqual({ evidence: EVIDENCE_MESSAGE });
  });

  it('revoca: basta il motivo', () => {
    expect(prepare(capabilityRevokeSpec, form({ ...ref, reason: 'Non serve più' })).ok).toBe(true);
  });
});

describe('arresto di emergenza', () => {
  it('il motivo è obbligatorio', () => {
    expect(check(emergencyStopSpec, emergencyStopSpec.read(form({ reason: '' })))?.fieldErrors).toEqual({ reason: 'Campo obbligatorio' });
    expect(prepare(emergencyStopSpec, form({ reason: 'Comportamento anomalo' })).ok).toBe(true);
  });
});

describe('errori dell\'API sul governo', () => {
  it('evidenze mancanti (422 senza field) ⇒ errore accanto alle evidenze', () => {
    const body = { statusCode: 422, code: 'POLICY_EVIDENCE_REQUIRED', message: "L'allentamento richiede le evidenze." };
    const state = fromApiError(422, body, { fields: ['reason', 'evidence'], codeFields: GOVERNANCE_CODE_FIELDS });
    expect(state.fieldErrors).toEqual({ evidence: "L'allentamento richiede le evidenze." });
  });

  it('altri rifiuti del Governor ⇒ messaggio in cima al modulo', () => {
    const body = { statusCode: 422, code: 'POLICY_NO_CHANGE', message: 'La modifica non cambia la policy.' };
    const state = fromApiError(422, body, { fields: ['reason'], codeFields: GOVERNANCE_CODE_FIELDS });
    expect(state.formError).toBe('La modifica non cambia la policy.');
  });

  it('conflitto di versione: messaggio con la versione corrente, se nota', () => {
    expect(versionConflictMessage(4)).toMatch(/versione 4/);
    expect(versionConflictMessage(null)).toMatch(/aggiornata/);
  });
});
