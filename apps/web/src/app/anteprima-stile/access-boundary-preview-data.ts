// Dati dimostrativi dei confini dei permessi (anteprima dello stile, solo in sviluppo; puntata 78): un permesso senza
// confini sulla risorsa, uno senza confini sui destinatari, uno delimitato con i soli segni informativi. Inventati e
// scritti nella forma di `GET /policy` (campo `access`): nessuna chiamata all'API.
import type { CapabilityResponse, PolicyAccessResponse } from '@iconweave/contracts';

export const ACCESS_PREVIEW_NOW = new Date('2026-12-09T09:00:00Z');

export const ACCESS_PREVIEW_CAPABILITIES: CapabilityResponse[] = [
  {
    agentKey: 'cmo',
    operationType: 'mail.messages.list',
    maxLevel: 'L0',
    allowedResources: null,
    allowedRecipients: null,
    maxCostCentsPerAction: 0,
    expiresAt: '2027-03-01T23:00:00Z',
    suspension: null,
  },
  {
    agentKey: 'cmo',
    operationType: 'mail.message.send',
    maxLevel: 'L2',
    allowedResources: ['mail:casella-configurata'],
    allowedRecipients: null,
    maxCostCentsPerAction: 0,
    expiresAt: '2027-03-01T23:00:00Z',
    suspension: null,
  },
  {
    agentKey: 'cfo',
    operationType: 'fic.issued_invoices.list',
    maxLevel: 'L0',
    allowedResources: ['fic:azienda-configurata'],
    allowedRecipients: null,
    maxCostCentsPerAction: 0,
    expiresAt: null,
    suspension: null,
  },
];

export const ACCESS_PREVIEW: PolicyAccessResponse = {
  evaluatedAt: ACCESS_PREVIEW_NOW.toISOString(),
  unusedDays: 30,
  counts: { active: 3, unboundedResource: 1, unboundedRecipients: 1, unboundedCapabilities: 2, noExpiry: 1, unusedRecently: 1 },
  unbounded: [
    { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', reason: 'UNBOUNDED_RECIPIENTS' },
    { agentKey: 'cmo', operationType: 'mail.messages.list', maxLevel: 'L0', reason: 'UNBOUNDED_RESOURCE' },
  ],
  informative: [
    { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'NO_EXPIRY' },
    { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' },
  ],
};

/** Gli stessi permessi tutti delimitati: il riepilogo informativo. */
export const ACCESS_PREVIEW_BOUNDED: PolicyAccessResponse = {
  ...ACCESS_PREVIEW,
  counts: { ...ACCESS_PREVIEW.counts, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0 },
  unbounded: [],
};
