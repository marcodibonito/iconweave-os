import {
  AGENT_REPORT_OUTCOME_CODES,
  AUDIT_KINDS,
  COMMERCIAL_CHAIN_BLOCKERS,
  COMMERCIAL_CHAIN_EVENT_KINDS,
  COMMERCIAL_CHAIN_QUALIFICATION_SKIPS,
  COMMERCIAL_CHAIN_STATUSES,
  COMMERCIAL_CHAIN_STEP_STATES,
  COMMERCIAL_CHAIN_STEPS,
  COMMERCIAL_CHAIN_STOP_CODES,
  COMMERCIAL_CHAIN_WARNINGS,
  type CommercialChainListItem,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CHAIN_PREVIEW_BLOCKED,
  DEMO_CHAIN_READY,
  DEMO_CHAIN_RUNNING,
  DEMO_CHAIN_STOPPED_CAP,
} from '../app/anteprima-stile/commercial-chain-preview-data';
import { outcomeExplanation, OUTCOME_TEXT } from './agent-report-labels';
import { chainCapBelowMax, chainStartSpec, normalizeChainCap, SENDS_NOTHING_NOTE, startConfirmText } from './commercial-chain-forms';
import {
  blockerReason,
  CHAIN_OUTCOMES,
  CHAIN_STATUS,
  CHAIN_STEP,
  chainOutcome,
  chainWatch,
  EVENT_KIND,
  eventCodeText,
  previewStepLines,
  QUALIFICATION_SKIP,
  readyLink,
  STEP_STATE,
  STOP_TITLE,
  stopReason,
  warningReason,
} from './commercial-chain-labels';
import { prepare } from './crm-forms';
import { AUDIT_KIND } from './governance-labels';

// Parole della catena commerciale: ogni codice dei contratti ha le sue, con i rimandi giusti. Un codice nuovo senza
// parole fa fallire queste prove.

const chainWith = (stopCode: CommercialChainListItem['stopCode'], stopDetail: string | null = null): CommercialChainListItem => ({
  ...DEMO_CHAIN_STOPPED_CAP,
  stopCode,
  stopDetail,
});

describe('parole della catena', () => {
  it('ogni passo, stato, stato del passo, esito della storia e salto della qualificazione ha le sue parole', () => {
    for (const step of COMMERCIAL_CHAIN_STEPS) expect(CHAIN_STEP[step].title, step).toBeTruthy();
    for (const status of COMMERCIAL_CHAIN_STATUSES) expect(CHAIN_STATUS[status].label, status).toBeTruthy();
    for (const state of COMMERCIAL_CHAIN_STEP_STATES) expect(STEP_STATE[state].label, state).toBeTruthy();
    for (const kind of COMMERCIAL_CHAIN_EVENT_KINDS) expect(EVENT_KIND[kind], kind).toBeTruthy();
    for (const skip of COMMERCIAL_CHAIN_QUALIFICATION_SKIPS) expect(QUALIFICATION_SKIP[skip], skip).toBeTruthy();
    expect(Object.keys(STOP_TITLE).sort()).toEqual([...COMMERCIAL_CHAIN_STOP_CODES].sort());
  });

  it('ogni motivo d’arresto: titolo, testo, che cosa fare, nessun codice in vista', () => {
    for (const code of COMMERCIAL_CHAIN_STOP_CODES) {
      const reason = stopReason(chainWith(code));
      expect(reason, code).not.toBeNull();
      expect(reason?.title).toBe(STOP_TITLE[code]);
      expect(reason?.text, code).toBeTruthy();
      expect(reason?.todo, code).toBeTruthy();
      expect(`${reason?.title} ${reason?.text} ${reason?.todo}`, code).not.toMatch(/[A-Z]+_[A-Z_]+/);
      expect(eventCodeText(code)).toBe(STOP_TITLE[code]);
    }
    expect(stopReason({ ...DEMO_CHAIN_READY, stopCode: null })).toBeNull();
  });

  it('rimandi giusti per codice', () => {
    const hrefs = (code: CommercialChainListItem['stopCode']) => (stopReason(chainWith(code))?.links ?? []).map((link) => link.href);
    expect(hrefs('MARGIN_NOT_AVAILABLE')).toContain('/amministrazione/costo-interno');
    expect(hrefs('DRAFT_NOT_USABLE')).toContain('/crm/listino?iva=missing');
    expect(hrefs('STEP_DENIED')).toContain('/impostazioni/modelli/cfo');
    expect(hrefs('STEP_INTERRUPTED')).toContain('/impostazioni/ripresa');
    expect(hrefs('CHAIN_BUDGET_REACHED')).toContain(`/rapporti/${DEMO_CHAIN_STOPPED_CAP.steps.find((s) => s.step === 'cfo.offer_review')?.reportId}`);
    // Il dettaglio d'arresto in parole, mai il codice nudo quando è noto.
    expect(stopReason(chainWith('MARGIN_NOT_AVAILABLE', 'COST_NOT_SET'))?.text).not.toContain('COST_NOT_SET');
  });

  it('ostacoli e avvisi in parole con i rimandi', () => {
    for (const code of COMMERCIAL_CHAIN_BLOCKERS) {
      const reason = blockerReason(code, DEMO_CHAIN_PREVIEW_BLOCKED);
      expect(reason.title, code).toBeTruthy();
      expect(reason.text, code).toBeTruthy();
    }
    for (const code of COMMERCIAL_CHAIN_WARNINGS) expect(warningReason(code).text, code).toBeTruthy();
    const model = blockerReason('STEP_MODEL_DENIED', DEMO_CHAIN_PREVIEW_BLOCKED);
    expect(model.links.map((link) => link.href)).toEqual(['/impostazioni/modelli/ceo']);
    expect(model.text).toContain('Valutazione dell’offerta');
    expect(blockerReason('BUDGET_NOT_SET', DEMO_CHAIN_PREVIEW_BLOCKED).links[0]?.href).toBe('/impostazioni/modelli/spesa');
    expect(warningReason('CATALOG_ITEMS_INCOMPLETE').links.map((link) => link.href)).toEqual(['/crm/listino?tipo=missing', '/crm/listino?iva=missing']);
  });

  it('codici d’esito dei rapporti e tipi d’audit della catena in parole', () => {
    for (const code of ['CHAIN_BUDGET_REACHED', 'CHAIN_CANCELLED'] as const) {
      expect(AGENT_REPORT_OUTCOME_CODES).toContain(code);
      expect(OUTCOME_TEXT[code].title).toBeTruthy();
      expect(outcomeExplanation(code, null, 'cfo.offer_review')?.title).not.toMatch(/^Esito /);
    }
    for (const kind of ['commercial_chain_started', 'commercial_chain_cancelled'] as const) {
      expect(AUDIT_KINDS).toContain(kind);
      expect(AUDIT_KIND[kind]).toMatch(/^Catena commerciale/);
    }
  });

  it('catena pronta: il rimando a «Prepara l’invio» della versione; non pronta: nessuno', () => {
    expect(readyLink(DEMO_CHAIN_READY)?.href).toBe(`/crm/trattative/${DEMO_CHAIN_READY.opportunityId}/offerta/${DEMO_CHAIN_READY.proposalId}/invio`);
    expect(readyLink(DEMO_CHAIN_RUNNING)).toBeNull();
  });

  it('esiti noti dell’indirizzo; un valore sconosciuto non si mostra', () => {
    for (const key of Object.keys(CHAIN_OUTCOMES)) expect(chainOutcome(key)).not.toBeNull();
    expect(chainOutcome('catena-qualunque')).toBeNull();
    expect(chainOutcome(undefined)).toBeNull();
  });
});

describe('avvio della catena', () => {
  it('tetto con la virgola o il simbolo dell’euro, nessun valore proposto', () => {
    expect(normalizeChainCap(' 5,5 € ')).toBe('5.5');
    expect(normalizeChainCap('12')).toBe('12');
    const form = new FormData();
    form.set('opportunityId', DEMO_CHAIN_READY.opportunityId);
    form.set('capEur', '');
    form.set('expectedMaxCostEur', '0.2750');
    expect(prepare(chainStartSpec, form).ok).toBe(false);
    form.set('capEur', '1,00');
    const ok = prepare(chainStartSpec, form);
    expect(ok.ok && ok.input).toEqual({ opportunityId: DEMO_CHAIN_READY.opportunityId, capEur: '1.00', expectedMaxCostEur: '0.2750', acceptCapBelowMax: false });
  });

  it('tetto sotto il costo massimo: confronto esatto', () => {
    expect(chainCapBelowMax('0.27', '0.2750')).toBe(true);
    expect(chainCapBelowMax('0.28', '0.2750')).toBe(false);
    expect(chainCapBelowMax('0.275', '0.2750')).toBe(false);
  });

  it('la conferma ripete passi, costo massimo, tetto e che nulla parte verso il cliente', () => {
    const lines = previewStepLines(DEMO_CHAIN_PREVIEW_BLOCKED.steps.slice(0, 3));
    expect(lines[1]).toContain('nessun costo');
    const text = startConfirmText({ stepLines: lines, maxCostEur: '0.2750', capEur: '0.10' });
    expect(text.details).toEqual(lines);
    expect(text.message).toContain('3 passi');
    expect(text.message).toContain('0,275 €');
    expect(text.message).toContain('0,10 €');
    expect(text.message).toContain('può fermarsi prima della fine');
    expect(text.message).toContain(SENDS_NOTHING_NOTE);
    expect(SENDS_NOTHING_NOTE).toMatch(/nessuna email/);
    expect(SENDS_NOTHING_NOTE).toMatch(/nessuna richiesta di consenso/);
    expect(SENDS_NOTHING_NOTE).toMatch(/fase della trattativa non cambia/);
  });
});

describe('riga della Home', () => {
  const now = new Date('2026-12-11T12:00:00.000Z');
  it('solo catene pronte o ferme negli ultimi 7 giorni; nessuna ⇒ niente riga', () => {
    expect(chainWatch([], [], now)).toBeNull();
    expect(chainWatch([{ ...DEMO_CHAIN_READY, finishedAt: '2026-12-01T00:00:00.000Z' }], [], now)).toBeNull();
    const one = chainWatch([DEMO_CHAIN_READY], [], now);
    expect(one?.detail).toBe('1 catena pronta per il consenso negli ultimi 7 giorni');
    expect(one?.href).toBe(`/crm/trattative/${DEMO_CHAIN_READY.opportunityId}#catena`);
    const both = chainWatch([DEMO_CHAIN_READY], [DEMO_CHAIN_STOPPED_CAP, DEMO_CHAIN_STOPPED_CAP], now);
    expect(both?.detail).toBe('1 catena pronta per il consenso, 2 catene ferme negli ultimi 7 giorni');
    expect(both?.tone).toBe('danger');
    expect(both?.href).toBe('/crm/catene');
  });
});
