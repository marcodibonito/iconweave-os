import { describe, expect, it } from 'vitest';
import {
  ACCESS_INFO_REASONS,
  ACCESS_UNBOUNDED_REASONS,
  ACCESS_UNUSED_DAYS,
  type AccessCapabilityInput,
  accessBoundaryReport,
  accessCapabilitiesFromDocument,
  accessUseKey,
  isActiveCapability,
  OPERATIONS,
  unboundedReasonsOf,
} from '../src/index.js';

// Accessi delimitati (puntata 78; baseline sezione 31): solo i permessi attivi, risorsa senza confini solo dove
// l'operazione ha il campo della risorsa, destinatari senza confini solo dove ha i destinatari; lista vuota delimitata;
// senza scadenza e non usati solo informativi.

const NOW = new Date('2026-12-09T10:00:00Z');

const cap = (overrides: Partial<AccessCapabilityInput> = {}): AccessCapabilityInput => ({
  agentKey: 'cmo',
  operationType: 'mail.messages.list',
  maxLevel: 'L0',
  allowedResources: ['mail:casella-configurata'],
  allowedRecipients: null,
  expiresAt: '2027-01-01T00:00:00Z',
  suspension: null,
  ...overrides,
});

describe('permesso attivo', () => {
  it('sospeso, scaduto all’istante, scaduto prima, operazione tolta dal registro ⇒ non attivo', () => {
    expect(isActiveCapability(cap(), NOW)).toBe(true);
    expect(isActiveCapability(cap({ expiresAt: null }), NOW)).toBe(true);
    expect(isActiveCapability(cap({ suspension: { reason: 'Verifica', at: '2026-12-01T00:00:00Z' } }), NOW)).toBe(false);
    // come il Governor: scade quando la scadenza è <= adesso
    expect(isActiveCapability(cap({ expiresAt: NOW.toISOString() }), NOW)).toBe(false);
    expect(isActiveCapability(cap({ expiresAt: new Date(NOW.getTime() + 1).toISOString() }), NOW)).toBe(true);
    expect(isActiveCapability(cap({ expiresAt: '2026-12-01T00:00:00Z' }), NOW)).toBe(false);
    expect(isActiveCapability(cap({ operationType: 'fic.payments.list' }), NOW)).toBe(false);
    expect(isActiveCapability(cap({ expiresAt: 'non una data' }), NOW)).toBe(false);
  });
});

describe('motivi senza confini', () => {
  it('risorsa nulla su un’operazione con il campo della risorsa', () => {
    expect(unboundedReasonsOf(cap({ allowedResources: null }))).toEqual(['UNBOUNDED_RESOURCE']);
    expect(unboundedReasonsOf(cap())).toEqual([]);
  });

  it('lista vuota: non ammette nulla, quindi delimitata', () => {
    expect(unboundedReasonsOf(cap({ allowedResources: [] }))).toEqual([]);
    expect(unboundedReasonsOf(cap({ operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: [] }))).toEqual([]);
  });

  it('destinatari nulli solo su un’operazione con i destinatari', () => {
    // la lettura della posta non ha destinatari: null non vuol dire nulla
    expect(unboundedReasonsOf(cap({ allowedRecipients: null }))).toEqual([]);
    expect(unboundedReasonsOf(cap({ operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: null }))).toEqual(['UNBOUNDED_RECIPIENTS']);
    expect(unboundedReasonsOf(cap({ operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: ['@cliente.it'] }))).toEqual([]);
    expect(
      unboundedReasonsOf(cap({ operationType: 'calendar.event.create', maxLevel: 'L1', allowedResources: null, allowedRecipients: null })),
    ).toEqual(['UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS']);
  });

  it('operazione senza campo della risorsa né destinatari: mai senza confini', () => {
    // nel registro le L3 non hanno campo della risorsa (e non si concedono): la regola guarda solo il registro
    const withoutResource = OPERATIONS.filter((operation) => operation.resourceField === undefined);
    expect(withoutResource.length).toBeGreaterThan(0);
    for (const operation of withoutResource) {
      expect(unboundedReasonsOf(cap({ operationType: operation.type, allowedResources: null, allowedRecipients: null }))).toEqual([]);
    }
    expect(unboundedReasonsOf(cap({ operationType: 'fic.payments.list', allowedResources: null }))).toEqual([]);
  });

  it('insiemi chiusi', () => {
    expect(ACCESS_UNBOUNDED_REASONS).toEqual(['UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS']);
    expect(ACCESS_INFO_REASONS).toEqual(['NO_EXPIRY', 'UNUSED_RECENTLY']);
    expect(ACCESS_UNUSED_DAYS).toBe(30);
  });
});

describe('rapporto sulla policy', () => {
  const capabilities: AccessCapabilityInput[] = [
    cap({ agentKey: 'cmo', operationType: 'mail.messages.list', allowedResources: null }),
    cap({ agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: null }),
    cap({ agentKey: 'cfo', operationType: 'fic.issued_invoices.list', allowedResources: ['fic:azienda-configurata'], expiresAt: null }),
    // non attivi: mai contati, nemmeno se senza confini
    cap({ agentKey: 'cfo', operationType: 'fic.received_invoices.list', allowedResources: null, suspension: { reason: 'x', at: '2026-12-01T00:00:00Z' } }),
    cap({ agentKey: 'cfo', operationType: 'fic.document.get', allowedResources: null, expiresAt: NOW.toISOString() }),
    cap({ agentKey: 'cfo', operationType: 'fic.payments.list', allowedResources: null, expiresAt: null }),
  ];

  it('solo gli attivi, in ordine di agente e operazione; senza uso noto nessun «non usato»', () => {
    const report = accessBoundaryReport(capabilities, NOW);
    expect(report.active).toBe(3);
    expect(report.unbounded).toEqual([
      { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', reason: 'UNBOUNDED_RECIPIENTS' },
      { agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNBOUNDED_RESOURCE' },
    ]);
    expect(report.informative).toEqual([{ agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'NO_EXPIRY' }]);
    expect(report.counts).toEqual({ active: 3, unboundedResource: 1, unboundedRecipients: 1, unboundedCapabilities: 2, noExpiry: 1, unusedRecently: null });
  });

  it('«non usato» dall’insieme dei permessi ammessi di recente; mai causa di un caso senza confini', () => {
    const used = new Set([accessUseKey('cmo', 'mail.messages.list'), accessUseKey('cmo', 'mail.message.send')]);
    const report = accessBoundaryReport(capabilities, NOW, used);
    expect(report.informative.filter((item) => item.reason === 'UNUSED_RECENTLY')).toEqual([
      { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' },
    ]);
    expect(report.counts.unusedRecently).toBe(1);
    expect(report.counts.unboundedCapabilities).toBe(2);
    // delimitati, senza scadenza e mai usati: nessun caso senza confini
    const bounded = accessBoundaryReport([cap({ expiresAt: null })], NOW, new Set());
    expect(bounded.unbounded).toEqual([]);
    expect(bounded.counts).toMatchObject({ active: 1, unboundedCapabilities: 0, noExpiry: 1, unusedRecently: 1 });
  });

  it('nessun permesso attivo', () => {
    expect(accessBoundaryReport([], NOW, new Set()).counts).toEqual({
      active: 0,
      unboundedResource: 0,
      unboundedRecipients: 0,
      unboundedCapabilities: 0,
      noExpiry: 0,
      unusedRecently: 0,
    });
  });
});

describe('lettura dal documento', () => {
  it('capability di forma valida; documenti illeggibili o capability rotte scartate, mai un’eccezione', () => {
    const good = { ...cap(), maxCostCentsPerAction: 0 };
    expect(accessCapabilitiesFromDocument({ capabilities: [good] })).toEqual([cap()]);
    for (const document of [null, undefined, 'x', 3, [], {}, { capabilities: 'x' }]) expect(accessCapabilitiesFromDocument(document)).toEqual([]);
    expect(
      accessCapabilitiesFromDocument({
        capabilities: [null, 3, { ...good, agentKey: 1 }, { ...good, allowedResources: 'tutte' }, { ...good, allowedRecipients: [1] }, { ...good, expiresAt: 5 }, good],
      }),
    ).toEqual([cap()]);
  });
});
