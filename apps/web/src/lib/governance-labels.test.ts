import { AUDIT_KINDS, DECISION_OUTCOMES, FIC_PAYMENT_PRECONDITION_CODES, LEDGER_STATUSES, RISK_LEVELS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
// Solo nella prova: il catalogo vero delle operazioni, per controllare che la copia dell'interfaccia non si sposti.
// L'interfaccia non dipende da @iconweave/core (l'API non espone il catalogo: limite segnalato).
import { OPERATIONS as CORE_OPERATIONS } from '../../../../packages/core/src/operations.js';
import { APPROVAL_CHECK_CODES } from '../../../../packages/governor/src/approval.js';
import { RULE_CODES } from '../../../../packages/governor/src/evaluate.js';
import { OUTBOUND_SEND_BLOCK_CODES } from '../../../../packages/database/src/outbound-emails.js';
import { RECONFIGURE_SEND_ERRORS, TRANSIENT_SEND_ERRORS } from '../../../../packages/core/src/notification-rules.js';
import {
  ACTION_RESULT_STATUS,
  AUDIT_KIND,
  centsText,
  CHANGE_KIND,
  DENY_RULE_CODES,
  findOperationInfo,
  GRANTABLE_OPERATIONS,
  grantableLevelsFor,
  isRegisteredOperationType,
  LEDGER_STATUS,
  LEVEL,
  levelText,
  NOTIFICATION_ERROR_TEXT,
  notificationErrorText,
  NON_DENY_RULE_CODES,
  OPERATIONS,
  OUTCOME,
  operationLabel,
  policyAuthor,
  policyChangeText,
  RESERVED_OPERATIONS,
  PRECONDITION_TEXT,
  preconditionText,
  RULE_TEXT,
  ruleText,
  UNREGISTERED_OPERATION_LABEL,
  unregisteredOperationTypes,
} from './governance-labels';

const PROVIDER_NAMES: Record<string, string> = {
  'fatture-in-cloud': 'Fatture in Cloud',
  gmail: 'Gmail',
  'google-calendar': 'Google Calendar',
  telegram: 'Telegram',
  bank: 'Banca',
};

describe('catalogo delle operazioni', () => {
  it('coincide con il registro di packages/core: stessi tipi, livelli di base, effetti e fornitori', () => {
    expect(OPERATIONS.map((o) => o.type)).toEqual(CORE_OPERATIONS.map((o) => o.type));
    for (const core of CORE_OPERATIONS) {
      const info = findOperationInfo(core.type);
      expect(info?.baseLevel, core.type).toBe(core.baseLevel);
      expect(info?.effect, core.type).toBe(core.effect);
      expect(info?.provider, core.type).toBe(PROVIDER_NAMES[core.provider]);
      expect(Boolean(info?.resource), core.type).toBe(core.resourceField !== undefined);
      expect(Boolean(info?.recipients), core.type).toBe(core.recipientsField !== undefined);
      expect(Boolean(info?.escalation), core.type).toBe(core.escalations.length > 0);
    }
  });

  it('le operazioni L3 non sono mai tra quelle concedibili', () => {
    expect(GRANTABLE_OPERATIONS.some((o) => o.baseLevel === 'L3')).toBe(false);
    expect(RESERVED_OPERATIONS.map((o) => o.type)).toEqual(['payment.transfer.execute', 'sdi.invoice.issue']);
  });

  it('nome leggibile; un tipo fuori dal catalogo con il codice e «Operazione non più nel registro»', () => {
    expect(operationLabel('fic.issued_invoices.list')).toBe('Lettura delle fatture emesse');
    expect(operationLabel('mail.messages.list')).toBe('Lettura della posta');
    expect(operationLabel('mail.attachment.get')).toBe('Lettura di un allegato della posta');
    expect(operationLabel('ignota.cosa.fai')).toBe('Operazione non più nel registro (ignota.cosa.fai)');
    expect(operationLabel(null)).toBe('—');
  });

  it('fic.payments.list non è più nel catalogo: né concedibile né tra le scelte, mostrata come «non più nel registro»', () => {
    expect(findOperationInfo('fic.payments.list')).toBeUndefined();
    expect(isRegisteredOperationType('fic.payments.list')).toBe(false);
    expect(isRegisteredOperationType('fic.payment_accounts.list')).toBe(true);
    expect(GRANTABLE_OPERATIONS.some((o) => o.type === 'fic.payments.list')).toBe(false);
    expect(grantableLevelsFor('fic.payments.list')).toEqual([]);
    expect(operationLabel('fic.payments.list')).toBe(`${UNREGISTERED_OPERATION_LABEL} (fic.payments.list)`);
    expect(operationLabel('fic.payment_accounts.list')).toBe('Lettura dei conti di pagamento');
  });

  it('righe delle modifiche di una versione: avvertenza solo per le operazioni fuori dal catalogo', () => {
    expect(policyChangeText('cfo fic.payments.list: concessa')).toBe('cfo fic.payments.list: concessa (operazione non più nel registro)');
    expect(policyChangeText('cfo fic.payments.list: revocata')).toBe('cfo fic.payments.list: revocata (operazione non più nel registro)');
    expect(policyChangeText('cfo fic.payment_accounts.list: concessa')).toBe('cfo fic.payment_accounts.list: concessa');
    expect(policyChangeText('tetto delle decisioni giornaliere: 5 → 6')).toBe('tetto delle decisioni giornaliere: 5 → 6');
    expect(policyChangeText('qualcosa di inatteso')).toBe('qualcosa di inatteso');
    expect(
      unregisteredOperationTypes([
        { operationType: 'fic.payments.list' },
        { operationType: 'fic.issued_invoices.list' },
        { operationType: 'fic.payments.list' },
      ]),
    ).toEqual(['fic.payments.list']);
  });
});

describe('livelli concedibili', () => {
  it('dal livello di base fino a L2, mai L3', () => {
    expect(grantableLevelsFor('fic.issued_invoices.list')).toEqual(['L0', 'L1', 'L2']);
    expect(grantableLevelsFor('calendar.event.create')).toEqual(['L1', 'L2']);
    expect(grantableLevelsFor('mail.message.send')).toEqual(['L2']);
    expect(grantableLevelsFor('payment.transfer.execute')).toEqual([]);
    expect(grantableLevelsFor('sconosciuta.op')).toEqual([]);
  });

  it('ogni livello ha nome e spiegazione', () => {
    for (const level of RISK_LEVELS) expect(LEVEL[level].text).not.toBe('');
    expect(levelText('L2')).toBe('L2 · Consenso');
  });
});

describe('regole del Governor in parole', () => {
  it('ogni codice del Governor ha una frase', () => {
    for (const code of RULE_CODES) expect(RULE_TEXT[code], code).toBeTruthy();
  });

  it('ogni motivo per cui un consenso non autorizza l’azione ha una frase, ed è un rifiuto', () => {
    for (const code of APPROVAL_CHECK_CODES) {
      expect(RULE_TEXT[code], code).toBeTruthy();
      expect(DENY_RULE_CODES, code).toContain(code);
    }
    expect(RULE_TEXT.APPROVAL_NOT_APPLICABLE).toMatch(/L2/);
  });

  it('consentita, consentita con il consenso e serve il consenso non sono rifiuti', () => {
    expect([...NON_DENY_RULE_CODES]).toEqual(['ALLOWED', 'ALLOWED_WITH_APPROVAL', 'APPROVAL_REQUIRED', 'DELEGATION_ALLOWED']);
    for (const code of NON_DENY_RULE_CODES) expect(DENY_RULE_CODES).not.toContain(code);
    expect(ruleText('ALLOWED_WITH_APPROVAL')).toMatch(/consenso del proprietario/);
  });

  it('i codici delle modifiche della policy hanno una frase', () => {
    for (const code of ['POLICY_VERSION_CONFLICT', 'POLICY_EVIDENCE_REQUIRED', 'POLICY_LOOSENING_FORBIDDEN', 'L3_NOT_GRANTABLE']) {
      expect(RULE_TEXT[code], code).toBeTruthy();
    }
  });

  it('frase del codice; codice sconosciuto detto per quello che è; nessun codice ⇒ null', () => {
    expect(ruleText('CAPABILITY_MISSING')).toBe("L'agente non ha il permesso per questa operazione.");
    expect(ruleText('NUOVA_REGOLA')).toMatch(/vedi il codice/);
    expect(ruleText(null)).toBeNull();
  });
});

describe('etichette', () => {
  it('ogni tipo di evento, esito e stato del registro ha un nome', () => {
    for (const kind of AUDIT_KINDS) expect(AUDIT_KIND[kind]).toBeTruthy();
    for (const outcome of DECISION_OUTCOMES) expect(OUTCOME[outcome].label).toBeTruthy();
    for (const status of LEDGER_STATUSES) expect(LEDGER_STATUS[status].text).toBeTruthy();
  });

  it('gli eventi del consenso hanno un nome in parole', () => {
    expect(AUDIT_KIND.approval_requested).toBe('Consenso chiesto');
    expect(AUDIT_KIND.approval_consumed).toBe('Consenso usato');
    for (const kind of AUDIT_KINDS.filter((k) => k.startsWith('approval_'))) expect(AUDIT_KIND[kind]).not.toMatch(/_/);
  });

  it('esito incerto e riconciliazione hanno un colore di attenzione, oltre al testo', () => {
    expect(LEDGER_STATUS.UNKNOWN.tone).toBe('danger');
    expect(LEDGER_STATUS.RECONCILING.tone).toBe('orange');
  });

  it('tipo di modifica e autore della policy', () => {
    expect(CHANGE_KIND.loosening.label).toBe('Allentamento');
    expect(CHANGE_KIND.restriction.label).toBe('Restrizione');
    expect(policyAuthor({ actorKind: 'owner', actorAgentKey: null })).toBe('Proprietario');
    expect(policyAuthor({ actorKind: 'agent', actorAgentKey: 'cfo' })).toBe('Agente cfo');
  });

  it('centesimi in euro', () => {
    expect(centsText(0)).toBe('0,00 €');
    expect(centsText(125050)).toBe('1.250,50 €');
  });
});

describe('controlli del dominio prima della prenotazione (invio di email)', () => {
  it('ogni codice del controllo d’invio ha una frase, e nessun altro', () => {
    expect(Object.keys(PRECONDITION_TEXT).sort()).toEqual(
      [...Object.values(OUTBOUND_SEND_BLOCK_CODES), ...Object.values(FIC_PAYMENT_PRECONDITION_CODES)].sort(),
    );
    expect(preconditionText('FIC_PAYMENT_INSTALLMENT_NOT_OPEN')).toMatch(/non si scrive nulla/);
    expect(preconditionText('RECIPIENT_NOT_IN_REGISTRY')).toMatch(/anagrafica/);
    expect(preconditionText('ALTRO')).toMatch(/vedi il codice/);
    expect(preconditionText(null)).toBeNull();
  });

  it('gli esiti registrati nell’audit hanno parole, compresi fornitore mancante e controllo non soddisfatto', () => {
    expect(ACTION_RESULT_STATUS.PROVIDER_NOT_REGISTERED).toMatch(/fornitore non registrato/);
    expect(ACTION_RESULT_STATUS.PRECONDITION_FAILED).toMatch(/controllo/);
    expect(ACTION_RESULT_STATUS.CANCELLED).toBeTruthy();
  });

  it('l’invio di email è un’operazione L2 con destinatari, e si chiama «Invio di una email»', () => {
    expect(operationLabel('mail.message.send')).toBe('Invio di una email');
    expect(findOperationInfo('mail.message.send')?.baseLevel).toBe('L2');
    expect(findOperationInfo('mail.message.send')?.recipients).toBe(true);
  });
});

describe('notifiche Telegram', () => {
  it('l’operazione del notificatore: L0, risorsa la conversazione del proprietario, nessun destinatario', () => {
    expect(operationLabel('telegram.notification.send')).toBe('Notifica Telegram al proprietario');
    expect(findOperationInfo('telegram.notification.send')).toMatchObject({ baseLevel: 'L0', provider: 'Telegram', resource: 'conversazione privata del proprietario' });
    expect(findOperationInfo('telegram.notification.send')?.recipients).toBeUndefined();
  });

  it('ogni errore che chiede di riconfigurare o di riprovare ha una frase', () => {
    for (const code of [...RECONFIGURE_SEND_ERRORS, ...TRANSIENT_SEND_ERRORS]) expect(NOTIFICATION_ERROR_TEXT[code], code).toBeTruthy();
  });

  it('regole del Governor con la loro frase, codici sconosciuti per quello che sono', () => {
    expect(notificationErrorText('BOT_BLOCKED')).toMatch(/bloccato/);
    expect(notificationErrorText('CAPABILITY_MISSING')).toBe(ruleText('CAPABILITY_MISSING'));
    expect(notificationErrorText('ALTRO')).toMatch(/vedi il codice/);
    expect(notificationErrorText(null)).toBeNull();
  });
});
