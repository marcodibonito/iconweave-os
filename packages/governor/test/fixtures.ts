import type { ActionRequest, AgentRecord, Capability, GovernorInput, PolicySnapshot } from '../src/index.js';

export const ORG = '00000000-0000-4000-8000-000000000001';
export const NOW = new Date('2026-11-13T08:00:00.000Z');
export const cfo: AgentRecord = { id: '00000000-0000-4000-8000-0000000000c1', key: 'cfo', active: true };

export const capability = (fields: Partial<Capability> & Pick<Capability, 'operationType'>): Capability => ({
  agentKey: 'cfo',
  maxLevel: 'L2',
  allowedResources: null,
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: null,
  suspension: null,
  ...fields,
});

export const policy = (capabilities: Capability[], version = 3): PolicySnapshot => ({
  version,
  document: { capabilities },
});

export const payloads: Record<string, Record<string, unknown>> = {
  'fic.issued_invoices.list': { companyId: 'fic-1', limit: 50 },
  'calendar.event.create': {
    calendarId: 'scadenze@example.test',
    title: 'Scadenza F24',
    start: '2026-11-16T09:00:00Z',
    end: '2026-11-16T09:30:00Z',
  },
  'mail.message.send': { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' },
  'telegram.notification.send': { chat: 'telegram:proprietario', text: 'Scadenza tra 3 giorni', link: 'https://example.test/scadenze/1' },
  'payment.transfer.execute': { beneficiary: 'Fornitore', amount: '100.00' },
  'sdi.invoice.issue': { invoiceId: 'F-1' },
};

export const action = (operationType: string, fields: Partial<ActionRequest> = {}): ActionRequest => ({
  organizationId: ORG,
  agentKey: 'cfo',
  logicalActionId: `azione-${operationType}`,
  operationType,
  payload: (payloads[operationType] ?? {}) as ActionRequest['payload'],
  maxCostCents: 0,
  ...fields,
});

/** Contesto con capability ampie su tutte le operazioni non L3: per le prove che non riguardano le capability. */
export const permissive = (): PolicySnapshot =>
  policy(
    ['fic.issued_invoices.list', 'calendar.event.create', 'mail.message.send', 'telegram.notification.send'].map(
      (operationType) => capability({ operationType }),
    ),
  );

export const input = (overrides: Partial<GovernorInput> & Pick<GovernorInput, 'action'>): GovernorInput => ({
  organizationId: ORG,
  agent: cfo,
  policy: permissive(),
  emergencyStop: false,
  now: NOW,
  ...overrides,
});
