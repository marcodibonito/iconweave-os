import { ACCESS_INFO_REASON_VALUES, ACCESS_UNBOUNDED_REASON_VALUES, type PolicyAccessResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_INFO_TEXT,
  ACCESS_RESTRICT_HOW,
  ACCESS_UNBOUNDED_MARK,
  ACCESS_UNBOUNDED_TEXT,
  accessSummaryText,
  capabilityAccessMarks,
} from './access-boundary-labels';

// Confini dei permessi (puntata 78): ogni motivo ha le sue parole, i segni vengono dai casi dell'API, il riepilogo conta
// i permessi da restringere e dice che la pagina non cambia nulla; nessuna parola di verdetto.

const VERDICT = /superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i;

const access = (overrides: Partial<PolicyAccessResponse> = {}): PolicyAccessResponse => ({
  evaluatedAt: '2026-12-09T09:00:00.000Z',
  unusedDays: 30,
  counts: { active: 3, unboundedResource: 1, unboundedRecipients: 1, unboundedCapabilities: 2, noExpiry: 1, unusedRecently: 2 },
  unbounded: [
    { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', reason: 'UNBOUNDED_RECIPIENTS' },
    { agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNBOUNDED_RESOURCE' },
  ],
  informative: [
    { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'NO_EXPIRY' },
    { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' },
    { agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' },
  ],
  ...overrides,
});

describe('parole dei confini dei permessi', () => {
  it('ogni motivo ha etichetta e spiegazione', () => {
    expect(Object.keys(ACCESS_UNBOUNDED_TEXT).sort()).toEqual([...ACCESS_UNBOUNDED_REASON_VALUES].sort());
    expect(Object.keys(ACCESS_INFO_TEXT).sort()).toEqual([...ACCESS_INFO_REASON_VALUES].sort());
    expect(ACCESS_INFO_TEXT.UNUSED_RECENTLY.text(30)).toContain('ultimi 30 giorni');
  });

  it('come restringere: nessun comando inventato, solo quelli che esistono, e la pagina non cambia nulla', () => {
    expect(ACCESS_RESTRICT_HOW).toContain('«Concedi un permesso»');
    expect(ACCESS_RESTRICT_HOW).toContain('restrizione');
    expect(ACCESS_RESTRICT_HOW).toMatch(/sospenderlo o revocarlo/);
    expect(ACCESS_RESTRICT_HOW).toContain('Niente cambia da solo');
  });

  it('segni di un permesso dai casi dell’API', () => {
    expect(capabilityAccessMarks(access(), 'cmo', 'mail.messages.list')).toEqual({ unbounded: ['UNBOUNDED_RESOURCE'], informative: ['UNUSED_RECENTLY'] });
    expect(capabilityAccessMarks(access(), 'cfo', 'fic.issued_invoices.list')).toEqual({ unbounded: [], informative: ['NO_EXPIRY', 'UNUSED_RECENTLY'] });
    expect(capabilityAccessMarks(access(), 'cfo', 'mail.messages.list')).toEqual({ unbounded: [], informative: [] });
    expect(capabilityAccessMarks(undefined, 'cmo', 'mail.messages.list')).toEqual({ unbounded: [], informative: [] });
  });

  it('riepilogo: da restringere, tutti delimitati, nessun attivo', () => {
    expect(accessSummaryText(access())).toEqual({
      tone: 'error',
      text: `2 permessi da restringere su 3 attivi, segnati «${ACCESS_UNBOUNDED_MARK}» (1 sulla risorsa, 1 sui destinatari). Restringerli è una tua modifica della policy: la pagina non cambia nulla da sola. Solo per informazione: 1 senza scadenza, 2 non usati negli ultimi 30 giorni.`,
    });
    const bounded = access({ counts: { active: 1, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0, noExpiry: 0, unusedRecently: 1 }, unbounded: [] });
    expect(accessSummaryText(bounded)).toEqual({
      tone: 'info',
      text: '1 permesso attivo: con risorse e destinatari delimitati. Solo per informazione: 1 non usato negli ultimi 30 giorni.',
    });
    const one = access({ counts: { active: 1, unboundedResource: 0, unboundedRecipients: 1, unboundedCapabilities: 1, noExpiry: 0, unusedRecently: 0 } });
    expect(accessSummaryText(one)?.text).toMatch(/^1 permesso da restringere su 1 attivo, segnati «Senza confini» \(1 sui destinatari\)\./);
    expect(accessSummaryText(access({ counts: { active: 0, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0, noExpiry: 0, unusedRecently: 0 } }))).toBeNull();
  });

  it('nessuna parola di verdetto', () => {
    const texts = JSON.stringify([
      ACCESS_UNBOUNDED_TEXT,
      Object.values(ACCESS_INFO_TEXT).map((item) => [item.label, item.text(30)]),
      ACCESS_RESTRICT_HOW,
      ACCESS_UNBOUNDED_MARK,
      accessSummaryText(access()),
      accessSummaryText(access({ counts: { active: 2, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0, noExpiry: 2, unusedRecently: 2 }, unbounded: [] })),
    ]);
    expect(texts).not.toMatch(VERDICT);
  });
});
