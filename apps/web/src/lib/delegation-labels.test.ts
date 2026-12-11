import {
  AGENT_REPORT_OUTCOME_CODES,
  DELEGATION_HOLD_CODE_VALUES,
  DELEGATION_INVALID_CODE_VALUES,
  DELEGATION_POLICY_ERROR_CODES,
  DELEGATION_USE_CODE_VALUES,
  type DelegationGateResponse,
  HEARTBEAT_SKIP_CODE_VALUES,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_DELEGATIONS_ACTIVE, DEMO_DELEGATIONS_ALMOST, DEMO_DELEGATIONS_NONE, DEMO_DELEGATIONS_READY, DEMO_DELEGATIONS_STOPPED, DEMO_DELEGATIONS_SUSPENDED, DEMO_TASK_HELD, DEMO_TASK_NOT_OPENED, DEMO_TASK_TAKEN } from '../app/anteprima-stile/delegations-preview-data';
import { DEMO_PROPOSED_TASK } from '../app/anteprima-stile/tasks-preview-data';
import { outcomeTexts } from './agent-report-labels';
import { agentTaskOriginText, HEARTBEAT_SKIP_TEXT, notOpenedText } from './agent-task-labels';
import { DELEGATION_HOLD_TEXT, DELEGATION_INVALID_TEXT, DELEGATION_POLICY_ERROR_TEXT, DELEGATION_USE_TEXT, delegationUseText } from './delegation-codes';
import {
  DELEGATION_NEVER,
  DELEGATION_OUTCOMES,
  DELEGATION_SIGNING_NOTE,
  delegationChangeDirection,
  delegationConflictOutcome,
  delegationsSummaryText,
  delegationState,
  delegationsWatch,
  delegationTermsText,
  directionText,
  endOfRomeDay,
  gateStateLabel,
  GRADE_TEXT,
  grantBlockedText,
  lastExpiryDay,
  policyDelegationsText,
  reactivateBlockedText,
  readDelegationOutcome,
  selfStopText,
} from './delegation-labels';
import { GATE_DOCUMENT_NOTE } from './gate-labels';
import { DENY_RULE_CODES, NON_DENY_RULE_CODES, policyChangeText, RULE_TEXT } from './governance-labels';

const gate = (patch: Partial<DelegationGateResponse>): DelegationGateResponse => ({ gateKey: 'G2', state: 'ok', decision: 'go', version: 1, reviewOn: '2027-01-31', delegationUntil: null, ...patch });
const active = DEMO_DELEGATIONS_ACTIVE.delegations[0]!;
const activity = DEMO_DELEGATIONS_ACTIVE.activities[0]!;

describe('codici delle deleghe in parole', () => {
  it('ogni codice ha un testo, senza voci in più', () => {
    expect(Object.keys(DELEGATION_USE_TEXT).sort()).toEqual([...DELEGATION_USE_CODE_VALUES].sort());
    expect(Object.keys(DELEGATION_INVALID_TEXT).sort()).toEqual([...DELEGATION_INVALID_CODE_VALUES].sort());
    expect(Object.keys(DELEGATION_HOLD_TEXT).sort()).toEqual([...DELEGATION_HOLD_CODE_VALUES].sort());
    expect(Object.keys(DELEGATION_POLICY_ERROR_TEXT).sort()).toEqual([...DELEGATION_POLICY_ERROR_CODES].sort());
    expect(delegationUseText('constructor').label).toBe('constructor');
  });

  it('audit: ogni codice è in RULE_TEXT e solo l’apertura ammessa non è un rifiuto', () => {
    for (const code of [...DELEGATION_USE_CODE_VALUES, ...DELEGATION_POLICY_ERROR_CODES]) expect(RULE_TEXT[code], code).toBeTruthy();
    expect(NON_DENY_RULE_CODES).toContain('DELEGATION_ALLOWED');
    expect(DENY_RULE_CODES).toContain('PLAFOND_EXCEEDED');
    // L'arresto tiene la frase del Governor, che vale per tutte le azioni.
    expect(RULE_TEXT.EMERGENCY_STOP).toContain('Telegram');
  });

  it('salti del battito ed esiti dei rapporti: nessun codice senza testo', () => {
    for (const code of HEARTBEAT_SKIP_CODE_VALUES) expect(HEARTBEAT_SKIP_TEXT[code]?.text, code).toBeTruthy();
    const outcomes = outcomeTexts({ name: 'CEO', the: 'il CEO', of: 'del CEO', to: 'al CEO', settingsHref: '/' } as never) as Readonly<Record<string, { text: string }>>;
    for (const code of AGENT_REPORT_OUTCOME_CODES) expect(outcomes[code]?.text, code).toBeTruthy();
  });

  it('storia della policy: le righe delle deleghe in parole, i centesimi in euro', () => {
    expect(policyChangeText('delega ceo task.open: concessa')).toBe('Delega al CEO per aprire compiti: concessa');
    expect(policyChangeText('delega ceo task.open: centesimi di plafond 1000 → 1500').replace(/\s/g, ' ')).toMatch(/plafond 10,00 € → 15,00 €/);
    expect(policyChangeText('delega ceo task.open: aperture al giorno 1 → 2')).toContain('aperture al giorno 1 → 2');
    expect(policyDelegationsText([])).toBe('Nessuna');
    expect(policyDelegationsText([active])).toContain('CEO può aprire compiti per CFO, CMO');
  });
});

describe('gate e gradi', () => {
  it('ogni stato del gate in parole, con la data', () => {
    expect(gateStateLabel(gate({ state: 'no_decision' })).label).toBe('Manca il verbale');
    expect(gateStateLabel(gate({ state: 'no_go' })).label).toBe('No-Go');
    expect(gateStateLabel(gate({ state: 'review_overdue' })).label).toContain('Revisione scaduta il');
    expect(gateStateLabel(gate({ state: 'delegation_ended', delegationUntil: '2026-12-01' })).label).toContain('Delega firmata finita il');
    // Vale fino al primo tra revisione e durata firmata.
    expect(gateStateLabel(gate({ delegationUntil: '2026-12-20' })).label).toContain('20');
  });

  it('nessuna parola di verdetto nei testi sui gate', () => {
    const texts = [
      ...DELEGATION_NEVER,
      DELEGATION_SIGNING_NOTE,
      GATE_DOCUMENT_NOTE,
      ...Object.values(GRADE_TEXT).flatMap((item) => [item.title, item.text]),
      ...Object.values(DELEGATION_OUTCOMES).map((item) => item.text),
      ...[DELEGATION_USE_TEXT, DELEGATION_INVALID_TEXT, DELEGATION_HOLD_TEXT].map((table) => Object.hasOwn(table, 'GATE_MISSING') && table.GATE_MISSING.text),
      DELEGATION_POLICY_ERROR_TEXT.DELEGATION_GATE_MISSING,
      ...(['no_decision', 'no_go', 'review_overdue', 'delegation_ended', 'ok'] as const).map((state) => gateStateLabel(gate({ state, delegationUntil: '2026-12-20' })).label),
    ].join(' ');
    expect(texts).not.toMatch(/superat|promoss|\bpass|pronto per il rilascio/i);
  });

  it('concessione: spenta col motivo finché manca il gate o c’è già una delega', () => {
    expect(grantBlockedText(DEMO_DELEGATIONS_NONE, DEMO_DELEGATIONS_NONE.activities[0]!)).toContain('G2');
    expect(grantBlockedText(DEMO_DELEGATIONS_READY, DEMO_DELEGATIONS_READY.activities[0]!)).toBeNull();
    expect(grantBlockedText(DEMO_DELEGATIONS_ACTIVE, activity)).toContain('revocala');
    expect(grantBlockedText({ ...DEMO_DELEGATIONS_READY, policyValid: false }, DEMO_DELEGATIONS_READY.activities[0]!)).toContain('non è leggibile');
    expect(grantBlockedText(DEMO_DELEGATIONS_READY, DEMO_DELEGATIONS_READY.activities[1]!)).toContain('non è ancora realizzato');
  });
});

describe('scadenza come giorno di Roma', () => {
  it('fine della giornata con l’ora solare e con l’ora legale', () => {
    expect(endOfRomeDay('2026-12-22')).toBe('2026-12-22T22:59:59.999Z');
    expect(endOfRomeDay('2027-07-01')).toBe('2027-07-01T21:59:59.999Z');
    // Giorni dei cambi d'ora: alla fine del giorno vale già quella nuova.
    expect(endOfRomeDay('2027-03-28')).toBe('2027-03-28T21:59:59.999Z');
    expect(endOfRomeDay('2026-10-25')).toBe('2026-10-25T22:59:59.999Z');
  });

  it('un giorno che non esiste resta testo', () => {
    expect(endOfRomeDay('2026-02-30')).toBe('2026-02-30');
    expect(endOfRomeDay('')).toBe('');
  });

  it('l’ultimo giorno resta entro la durata massima in ore piene, anche col cambio d’ora', () => {
    for (const granted of ['2026-12-10T10:00:00.000Z', '2026-12-10T22:59:59.999Z', '2027-03-10T22:30:00.000Z', '2026-10-01T21:59:59.999Z']) {
      const day = lastExpiryDay(granted, 30);
      const limit = Date.parse(granted) + 30 * 86_400_000;
      expect(Date.parse(endOfRomeDay(day)), granted).toBeLessThanOrEqual(limit);
      const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      expect(Date.parse(endOfRomeDay(next)), granted).toBeGreaterThan(limit);
    }
    expect(lastExpiryDay('2026-12-10T10:00:00.000Z', 30)).toBe('2027-01-08');
  });
});

describe('che cosa potrà fare e verso di una modifica', () => {
  it('la conferma ripete agenti, quantità, impegno, battito, scadenza e quando si ferma', () => {
    const text = delegationTermsText(active, activity.gates).join(' ').replace(/\s/g, ' ');
    for (const part of ['senza chiedertelo', 'CFO, CMO', '2 compiti al giorno', '2,00 € per compito', '10,00 € in tutto', 'senza altre tue conferme', 'ora di Roma', 'quando scade il verbale di G2', 'No-Go', 'arresto di emergenza', '2 compiti annullati']) {
      expect(text).toContain(part);
    }
    expect(delegationTermsText({ ...active, heartbeatAllowed: false }, []).join(' ')).toContain('non può spendere');
    expect(delegationTermsText({ ...active, plafondCents: 'dieci', expiresAt: '' }, []).join(' ')).toContain('da correggere');
  });

  it('il verbale che scade dopo la delega non si cita', () => {
    expect(selfStopText(active.expiresAt, [gate({ reviewOn: '2027-01-31' })])).toBe('');
    expect(selfStopText(active.expiresAt, [gate({ reviewOn: '2026-12-15' })])).toContain('G2');
  });

  it('dice che cosa allarga e che cosa restringe', () => {
    expect(directionText(delegationChangeDirection(active, active))).toBe('Per ora non cambia nulla.');
    const tighter = delegationChangeDirection(active, { ...active, targetAgents: ['cfo'], plafondCents: 500, heartbeatAllowed: false });
    expect(tighter.looser).toEqual([]);
    expect(tighter.stricter).toHaveLength(3);
    expect(directionText(tighter)).toContain('Basta il motivo');
    const mixed = delegationChangeDirection(active, { ...active, targetAgents: ['cmo', 'cto'], expiresAt: '2026-12-30T22:59:59.999Z' });
    expect(mixed.looser).toHaveLength(2);
    expect(mixed.stricter).toEqual(['toglie CFO']);
    expect(directionText(mixed)).toContain('Servono le evidenze');
  });
});

describe('stato, riepilogo e Home', () => {
  it('stato della delega e riattivazione', () => {
    expect(delegationState(active).label).toBe('Attiva');
    expect(delegationState(DEMO_DELEGATIONS_ALMOST.delegations[0]!).label).toBe('Attiva, ma adesso non apre');
    expect(delegationState(DEMO_DELEGATIONS_STOPPED.delegations[0]!).tone).toBe('danger');
    expect(reactivateBlockedText(active, DEMO_DELEGATIONS_ACTIVE.evaluatedAt)).toBeNull();
    expect(reactivateBlockedText(DEMO_DELEGATIONS_SUSPENDED.delegations[0]!, DEMO_DELEGATIONS_SUSPENDED.evaluatedAt)).toContain('G2');
    expect(reactivateBlockedText(DEMO_DELEGATIONS_STOPPED.delegations[0]!, DEMO_DELEGATIONS_STOPPED.evaluatedAt)).toContain('regola di arresto');
  });

  it('riepilogo', () => {
    expect(delegationsSummaryText(DEMO_DELEGATIONS_NONE)).toContain('grado A');
    expect(delegationsSummaryText(DEMO_DELEGATIONS_ACTIVE)).toBe('Grado B: attiva');
    expect(delegationsSummaryText(DEMO_DELEGATIONS_STOPPED)).toContain('1 compito fermo');
  });

  it('Home: riga solo con compiti fermi o la regola di arresto scattata', () => {
    for (const overview of [DEMO_DELEGATIONS_NONE, DEMO_DELEGATIONS_ACTIVE, DEMO_DELEGATIONS_ALMOST, DEMO_DELEGATIONS_SUSPENDED]) expect(delegationsWatch(overview)).toBeNull();
    const stopped = delegationsWatch(DEMO_DELEGATIONS_STOPPED);
    expect(stopped).toMatchObject({ tone: 'danger', href: '/impostazioni/deleghe#compiti-fermi' });
    // Delega revocata: restano i compiti fermi.
    expect(delegationsWatch({ ...DEMO_DELEGATIONS_STOPPED, delegations: [] })).toMatchObject({ tone: 'warning' });
  });

  it('esiti: solo valori noti, i conflitti ricaricano la pagina', () => {
    expect(readDelegationOutcome('concessa')).toBe('concessa');
    expect(readDelegationOutcome('toString')).toBeNull();
    expect(readDelegationOutcome(['concessa'])).toBeNull();
    expect(delegationConflictOutcome('POLICY_VERSION_CONFLICT')).toBe('versione-cambiata');
    expect(delegationConflictOutcome('DELEGATION_EXISTS')).toBe('gia-concessa');
    expect(delegationConflictOutcome('DELEGATION_NOT_FOUND')).toBe('non-trovata');
    expect(delegationConflictOutcome('DELEGATION_GATE_MISSING')).toBeNull();
  });
});

describe('compiti', () => {
  it('chi l’ha aperto: con la delega, preso in carico, accettato da te', () => {
    expect(agentTaskOriginText(DEMO_TASK_HELD)).toBe('Aperto dal CEO con una delega');
    expect(agentTaskOriginText(DEMO_TASK_TAKEN)).toContain('preso in carico da te');
    expect(agentTaskOriginText({ ...DEMO_PROPOSED_TASK, status: 'open' })).toBe('Proposto dal CEO, accettato da te');
    expect(agentTaskOriginText(DEMO_PROPOSED_TASK)).toBe('Proposto dal CEO');
    // Non aperto dalla delega e poi accettato: l'ha accettato il proprietario.
    expect(agentTaskOriginText({ ...DEMO_TASK_NOT_OPENED, status: 'open' })).toBe('Proposto dal CEO, accettato da te');
  });

  it('perché la delega non l’ha aperto, solo su una proposta in attesa', () => {
    expect(notOpenedText(DEMO_TASK_NOT_OPENED)).toContain('aperture ammesse');
    expect(notOpenedText({ ...DEMO_TASK_NOT_OPENED, status: 'open' })).toBeNull();
    expect(notOpenedText(DEMO_PROPOSED_TASK)).toBeNull();
  });
});
