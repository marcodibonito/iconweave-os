import { idempotencyKey, payloadHash } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { evaluate, type GovernorDecision } from '../src/index.js';
import { action, capability, cfo, input, NOW, ORG, payloads, permissive, policy } from './fixtures.js';

const rule = (decision: GovernorDecision) => [decision.outcome, decision.ruleCode];

describe('Governor: esiti di base', () => {
  it('L0 con capability ⇒ ALLOW, con livello, versione della policy e hash', () => {
    const request = action('fic.issued_invoices.list');
    const decision = evaluate(input({ action: request }));
    expect(rule(decision)).toEqual(['ALLOW', 'ALLOWED']);
    expect(decision.level).toBe('L0');
    expect(decision.effect).toBe('read');
    expect(decision.policyVersion).toBe(3);
    expect(decision.payloadHash).toBe(payloadHash(request.payload));
  });

  it('una lettura non riceve chiave di idempotenza, un effetto sì', () => {
    expect(evaluate(input({ action: action('fic.issued_invoices.list') })).idempotencyKey).toBeNull();
    const request = action('calendar.event.create');
    const decision = evaluate(input({ action: request }));
    expect(rule(decision)).toEqual(['ALLOW', 'ALLOWED']);
    expect(decision.idempotencyKey).toBe(
      idempotencyKey({
        organizationId: ORG,
        logicalActionId: request.logicalActionId,
        operationType: request.operationType,
        payloadHash: payloadHash(request.payload),
      }),
    );
  });

  it('T01: L2 senza consenso ⇒ REQUIRE_APPROVAL, mai ALLOW', () => {
    const decision = evaluate(input({ action: action('mail.message.send') }));
    expect(rule(decision)).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
    expect(decision.level).toBe('L2');
  });

  it("T01: un identificativo di approvazione nell'azione, senza un consenso salvato, non autorizza: DENY", () => {
    const decision = evaluate(
      input({ action: action('mail.message.send', { approvalId: '00000000-0000-4000-8000-00000000a001' }) }),
    );
    expect(rule(decision)).toEqual(['DENY', 'APPROVAL_NOT_FOUND']);
  });

  it('il livello sale con i destinatari esterni: evento con invitati ⇒ L2', () => {
    const request = action('calendar.event.create', {
      payload: { ...payloads['calendar.event.create'], attendees: ['cliente@example.test'] } as never,
    });
    const decision = evaluate(input({ action: request }));
    expect(rule(decision)).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
    expect(decision.level).toBe('L2');
    expect(decision.recipients).toEqual(['cliente@example.test']);
  });

  it('una lista di invitati vuota non alza il livello', () => {
    const request = action('calendar.event.create', {
      payload: { ...payloads['calendar.event.create'], attendees: [] } as never,
    });
    expect(evaluate(input({ action: request })).level).toBe('L1');
  });

  it("un'esportazione massiva alza la lettura a L1", () => {
    const request = action('fic.issued_invoices.list', { payload: { companyId: 'fic-1', limit: 500 } });
    const decision = evaluate(
      input({ action: request, policy: policy([capability({ operationType: request.operationType, maxLevel: 'L0' })]) }),
    );
    expect(rule(decision)).toEqual(['DENY', 'CAPABILITY_LEVEL_EXCEEDED']);
    expect(decision.level).toBe('L1');
  });

  it('il livello non si sceglie: un campo «livello» nella richiesta è rifiutato', () => {
    const request = { ...action('mail.message.send'), level: 'L0' };
    expect(rule(evaluate(input({ action: request })))).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
  });

  it('stessi dati ⇒ stessa decisione (deterministico)', () => {
    const a = evaluate(input({ action: action('mail.message.send') }));
    const b = evaluate(input({ action: action('mail.message.send') }));
    expect(a).toEqual(b);
  });
});

describe("Governor: ordine dei controlli e codici delle regole", () => {
  it("T16: arresto di emergenza ⇒ nega tutto, anche le letture", () => {
    for (const type of ['fic.issued_invoices.list', 'calendar.event.create', 'mail.message.send', 'operazione.ignota']) {
      expect(rule(evaluate(input({ action: action(type), emergencyStop: true })))).toEqual(['DENY', 'EMERGENCY_STOP']);
    }
  });

  it("T16: con l'arresto la notifica Telegram resta ammessa (con la sua capability)", () => {
    const decision = evaluate(input({ action: action('telegram.notification.send'), emergencyStop: true }));
    expect(rule(decision)).toEqual(['ALLOW', 'ALLOWED']);
    const withoutCapability = evaluate(
      input({ action: action('telegram.notification.send'), emergencyStop: true, policy: policy([]) }),
    );
    expect(rule(withoutCapability)).toEqual(['DENY', 'CAPABILITY_MISSING']);
  });

  it("T16: la notifica dichiara la risorsa `chat`: capability su telegram:proprietario ammessa anche con l'arresto", () => {
    const scoped = policy([capability({ operationType: 'telegram.notification.send', maxLevel: 'L0', allowedResources: ['telegram:proprietario'] })]);
    expect(rule(evaluate(input({ action: action('telegram.notification.send'), emergencyStop: true, policy: scoped })))).toEqual(['ALLOW', 'ALLOWED']);
    const elsewhere = action('telegram.notification.send', { payload: { chat: 'telegram:altro', text: 'x' } });
    expect(rule(evaluate(input({ action: elsewhere, emergencyStop: true, policy: scoped })))).toEqual(['DENY', 'CAPABILITY_RESOURCE_NOT_ALLOWED']);
    const missing = action('telegram.notification.send', { payload: { text: 'x' } });
    expect(rule(evaluate(input({ action: missing, policy: scoped }))).at(0)).toBe('DENY');
  });

  it('operazione non dichiarata ⇒ DENY OPERATION_UNKNOWN', () => {
    for (const type of ['shell.execute_any_command', 'constructor', '__proto__', '']) {
      const decision = evaluate(input({ action: action(type) }));
      expect(rule(decision)).toEqual(['DENY', 'OPERATION_UNKNOWN']);
      expect(decision.level).toBeNull();
    }
  });

  it('capability salvata su un\'operazione non più nel registro: ignorata, l\'operazione negata, la policy resta valida', () => {
    // Come una versione salvata quando `fic.payments.list` era nel registro (tolta nella puntata 58).
    const withStale = policy([
      ...permissive().document.capabilities,
      capability({ operationType: 'fic.payments.list', maxLevel: 'L0', allowedResources: ['fic:azienda-configurata'] }),
    ]);
    const stale = evaluate(input({ action: action('fic.payments.list', { payload: { companyId: 'fic:azienda-configurata' } }), policy: withStale }));
    expect(rule(stale)).toEqual(['DENY', 'OPERATION_UNKNOWN']);
    expect(stale.level).toBeNull();
    // Le altre operazioni non diventano POLICY_INVALID: la capability rimasta non rompe la lettura della policy.
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list'), policy: withStale })))).toEqual(['ALLOW', 'ALLOWED']);
    expect(rule(evaluate(input({ action: action('mail.message.send'), policy: withStale })))).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
    // Anche con la sola capability rimasta: nessun permesso sull'operazione vera.
    const onlyStale = policy([capability({ operationType: 'fic.payments.list', maxLevel: 'L0' })]);
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list'), policy: onlyStale })))).toEqual(['DENY', 'CAPABILITY_MISSING']);
  });

  it('attributo obbligatorio mancante ⇒ DENY ATTRIBUTE_MISSING', () => {
    const missing = [
      { payload: { mailbox: 'info@example.test', to: ['a@example.test'], subject: 'Offerta' } },
      { payload: { mailbox: 'info@example.test', to: [], subject: 'Offerta', body: 'Testo' } },
      { payload: { mailbox: '  ', to: ['a@example.test'], subject: 'Offerta', body: 'Testo' } },
      { payload: { mailbox: 'info@example.test', to: ['a@example.test'], subject: null, body: 'Testo' } },
    ];
    for (const fields of missing) {
      const decision = evaluate(input({ action: action('mail.message.send', fields as never) }));
      expect(rule(decision), JSON.stringify(fields)).toEqual(['DENY', 'ATTRIBUTE_MISSING']);
    }
  });

  it('attributi comuni mancanti o malformati ⇒ DENY', () => {
    const { maxCostCents: _cost, ...withoutCost } = action('fic.issued_invoices.list');
    expect(rule(evaluate(input({ action: withoutCost })))).toEqual(['DENY', 'ATTRIBUTE_MISSING']);
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list', { logicalActionId: '' }) })))).toEqual([
      'DENY',
      'ATTRIBUTE_MISSING',
    ]);
    expect(
      rule(evaluate(input({ action: action('fic.issued_invoices.list', { logicalActionId: 'a|b' }) }))),
    ).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list', { maxCostCents: -1 }) })))).toEqual([
      'DENY',
      'ATTRIBUTE_INVALID',
    ]);
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list', { maxCostCents: 1.5 }) })))).toEqual([
      'DENY',
      'ATTRIBUTE_INVALID',
    ]);
    expect(
      rule(evaluate(input({ action: action('fic.issued_invoices.list', { organizationId: 'altra' }) }))),
    ).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
  });

  it('payload non rappresentabile o campi con tipo sbagliato ⇒ DENY ATTRIBUTE_INVALID', () => {
    const invalid: unknown[] = [
      { companyId: 'fic-1', limit: Number.NaN },
      { companyId: 'fic-1', limit: '500' },
      { companyId: 42 },
    ];
    for (const payload of invalid) {
      const decision = evaluate(input({ action: action('fic.issued_invoices.list', { payload: payload as never }) }));
      expect(rule(decision), String(payload)).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
    }
    const badRecipients = action('mail.message.send', {
      payload: { ...payloads['mail.message.send'], to: 'cliente@example.test' } as never,
    });
    expect(rule(evaluate(input({ action: badRecipients })))).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
    const notAddress = action('mail.message.send', {
      payload: { ...payloads['mail.message.send'], to: ['nessuna-chiocciola'] } as never,
    });
    expect(rule(evaluate(input({ action: notAddress })))).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
    const notObject = action('mail.message.send', { payload: ['a'] as never });
    expect(rule(evaluate(input({ action: notObject })))).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
  });

  it('L3 ⇒ sempre DENY LEVEL_L3_RESERVED, qualunque policy', () => {
    const generous = policy([
      capability({ operationType: 'payment.transfer.execute', maxLevel: 'L3' as never, maxCostCentsPerAction: 1e9 }),
      capability({ operationType: 'sdi.invoice.issue', maxLevel: 'L3' as never }),
    ]);
    for (const type of ['payment.transfer.execute', 'sdi.invoice.issue']) {
      const decision = evaluate(input({ action: action(type), policy: generous }));
      expect(rule(decision)).toEqual(['DENY', 'LEVEL_L3_RESERVED']);
      expect(decision.level).toBe('L3');
    }
  });

  it('agente inesistente o non attivo ⇒ DENY', () => {
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list'), agent: null })))).toEqual([
      'DENY',
      'AGENT_UNKNOWN',
    ]);
    expect(
      rule(evaluate(input({ action: action('fic.issued_invoices.list'), agent: { ...cfo, key: 'cmo' } }))),
    ).toEqual(['DENY', 'AGENT_UNKNOWN']);
    expect(
      rule(evaluate(input({ action: action('fic.issued_invoices.list'), agent: { ...cfo, active: false } }))),
    ).toEqual(['DENY', 'AGENT_INACTIVE']);
  });
});

describe('Governor: capability', () => {
  const type = 'mail.message.send';
  const withCap = (fields: Parameters<typeof capability>[0]) => policy([capability(fields)]);

  it('senza capability ⇒ DENY anche se L0', () => {
    expect(rule(evaluate(input({ action: action('fic.issued_invoices.list'), policy: policy([]) })))).toEqual([
      'DENY',
      'CAPABILITY_MISSING',
    ]);
  });

  it("la capability è per agente: quella di un altro agente non vale", () => {
    const decision = evaluate(
      input({ action: action(type), policy: withCap({ operationType: type, agentKey: 'cmo' }) }),
    );
    expect(rule(decision)).toEqual(['DENY', 'CAPABILITY_MISSING']);
  });

  it('sospesa ⇒ DENY CAPABILITY_SUSPENDED', () => {
    const suspended = withCap({ operationType: type, suspension: { reason: 'Verifica', at: NOW.toISOString() } });
    expect(rule(evaluate(input({ action: action(type), policy: suspended })))).toEqual([
      'DENY',
      'CAPABILITY_SUSPENDED',
    ]);
  });

  it("scaduta ⇒ DENY CAPABILITY_EXPIRED (anche nell'istante esatto della scadenza)", () => {
    const expired = withCap({ operationType: type, expiresAt: NOW.toISOString() });
    expect(rule(evaluate(input({ action: action(type), policy: expired })))).toEqual(['DENY', 'CAPABILITY_EXPIRED']);
    const valid = withCap({ operationType: type, expiresAt: new Date(NOW.getTime() + 1000).toISOString() });
    expect(rule(evaluate(input({ action: action(type), policy: valid })))).toEqual([
      'REQUIRE_APPROVAL',
      'APPROVAL_REQUIRED',
    ]);
  });

  it('livello insufficiente ⇒ DENY CAPABILITY_LEVEL_EXCEEDED', () => {
    const create = 'calendar.event.create';
    // Una capability sotto il livello di base dell'operazione non è valida: la policy intera è rifiutata.
    const l0 = withCap({ operationType: create, maxLevel: 'L0' });
    expect(rule(evaluate(input({ action: action(create), policy: l0 })))).toEqual(['DENY', 'POLICY_INVALID']);
    const l1 = withCap({ operationType: create, maxLevel: 'L1' });
    const withAttendees = action(create, {
      payload: { ...payloads[create], attendees: ['cliente@example.test'] } as never,
    });
    expect(rule(evaluate(input({ action: withAttendees, policy: l1 })))).toEqual([
      'DENY',
      'CAPABILITY_LEVEL_EXCEEDED',
    ]);
  });

  it('risorsa non ammessa ⇒ DENY CAPABILITY_RESOURCE_NOT_ALLOWED', () => {
    const limited = withCap({ operationType: type, allowedResources: ['altra@example.test'] });
    expect(rule(evaluate(input({ action: action(type), policy: limited })))).toEqual([
      'DENY',
      'CAPABILITY_RESOURCE_NOT_ALLOWED',
    ]);
    const ok = withCap({ operationType: type, allowedResources: ['info@example.test'] });
    expect(evaluate(input({ action: action(type), policy: ok })).outcome).toBe('REQUIRE_APPROVAL');
  });

  it('destinatario non ammesso ⇒ DENY CAPABILITY_RECIPIENT_NOT_ALLOWED; il dominio vale per tutti i suoi indirizzi', () => {
    const domain = withCap({ operationType: type, allowedRecipients: ['@example.test'] });
    expect(evaluate(input({ action: action(type), policy: domain })).outcome).toBe('REQUIRE_APPROVAL');
    const exact = withCap({ operationType: type, allowedRecipients: ['altro@example.test'] });
    expect(rule(evaluate(input({ action: action(type), policy: exact })))).toEqual([
      'DENY',
      'CAPABILITY_RECIPIENT_NOT_ALLOWED',
    ]);
    const mixed = action(type, {
      payload: { ...payloads[type], to: ['CLIENTE@example.test', 'esterno@altro.test'] } as never,
    });
    expect(rule(evaluate(input({ action: mixed, policy: domain })))).toEqual([
      'DENY',
      'CAPABILITY_RECIPIENT_NOT_ALLOWED',
    ]);
    const lookalike = action(type, { payload: { ...payloads[type], to: ['x@evilexample.test'] } as never });
    expect(rule(evaluate(input({ action: lookalike, policy: domain })))).toEqual([
      'DENY',
      'CAPABILITY_RECIPIENT_NOT_ALLOWED',
    ]);
  });

  it('costo oltre il tetto ⇒ DENY CAPABILITY_COST_EXCEEDED', () => {
    const capped = withCap({ operationType: type, maxCostCentsPerAction: 50 });
    expect(evaluate(input({ action: action(type, { maxCostCents: 50 }), policy: capped })).outcome).toBe(
      'REQUIRE_APPROVAL',
    );
    expect(rule(evaluate(input({ action: action(type, { maxCostCents: 51 }), policy: capped })))).toEqual([
      'DENY',
      'CAPABILITY_COST_EXCEEDED',
    ]);
  });

  it('policy illeggibile ⇒ DENY POLICY_INVALID', () => {
    const broken = { version: 4, document: { capabilities: [{ operationType: type }] } } as never;
    expect(rule(evaluate(input({ action: action(type), policy: broken })))).toEqual(['DENY', 'POLICY_INVALID']);
  });

  it('la policy permissiva di prova non concede L3', () => {
    expect(permissive().document.capabilities.some((c) => c.operationType.startsWith('payment'))).toBe(false);
  });
});

describe('Governor: scritture sul calendario delle scadenze', () => {
  const event = {
    calendarId: 'calendar:scadenze',
    eventId: 'scad0123456789abcdefghijklmn',
    deadlineRef: '0f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5f',
    title: 'F24 · IVA',
    description: 'Tipo: F24',
    start: '2026-11-16',
    end: '2026-11-17',
    transparency: 'transparent',
    reminderMinutes: 9540,
    attendees: [],
  };
  const writes = {
    'calendar.event.create': event,
    'calendar.event.update': event,
    'calendar.event.cancel': { calendarId: event.calendarId, eventId: event.eventId, deadlineRef: event.deadlineRef, attendees: [] },
  } as const;
  const onCalendar = (operationType: string, maxLevel: 'L0' | 'L1' | 'L2' = 'L1') =>
    policy([capability({ operationType, maxLevel, allowedResources: ['calendar:scadenze'] })]);

  it('senza invitati: L1 consentito con capability L1 sul solo calendario dedicato, con chiave di idempotenza', () => {
    for (const [type, payload] of Object.entries(writes)) {
      const decision = evaluate(input({ action: action(type, { payload: payload as never }), policy: onCalendar(type) }));
      expect(rule(decision), type).toEqual(['ALLOW', 'ALLOWED']);
      expect(decision.level).toBe('L1');
      expect(decision.resource).toBe('calendar:scadenze');
      expect(decision.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('capability L0 non basta per scrivere; un altro calendario non è ammesso; senza capability ⇒ negato', () => {
    for (const [type, payload] of Object.entries(writes)) {
      const request = action(type, { payload: payload as never });
      // Le sole letture L0 non autorizzano le scritture; una capability L0 su una scrittura rende la policy invalida.
      const readsOnly = policy(
        ['calendar.events.list', 'calendar.event.get'].map((operationType) =>
          capability({ operationType, maxLevel: 'L0', allowedResources: ['calendar:scadenze'] }),
        ),
      );
      expect(rule(evaluate(input({ action: request, policy: readsOnly })))).toEqual(['DENY', 'CAPABILITY_MISSING']);
      expect(rule(evaluate(input({ action: request, policy: onCalendar(type, 'L0') })))).toEqual(['DENY', 'POLICY_INVALID']);
      const other = action(type, { payload: { ...payload, calendarId: 'personale@example.test' } as never });
      expect(rule(evaluate(input({ action: other, policy: onCalendar(type) })))).toEqual(['DENY', 'CAPABILITY_RESOURCE_NOT_ALLOWED']);
      expect(rule(evaluate(input({ action: request, policy: policy([]) })))).toEqual(['DENY', 'CAPABILITY_MISSING']);
    }
  });

  it('con invitati ⇒ L2: oltre una capability L1 è negato, con capability L2 chiede il consenso; mai eseguito', () => {
    for (const [type, payload] of Object.entries(writes)) {
      const request = action(type, { payload: { ...payload, attendees: ['cliente@example.test'] } as never });
      expect(rule(evaluate(input({ action: request, policy: onCalendar(type) })))).toEqual(['DENY', 'CAPABILITY_LEVEL_EXCEEDED']);
      const decision = evaluate(input({ action: request, policy: onCalendar(type, 'L2') }));
      expect(rule(decision)).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
      expect(decision.level).toBe('L2');
    }
  });

  it('identificativo dell\'evento mancante ⇒ bloccato; arresto di emergenza ⇒ negato anche la lettura', () => {
    const missing = action('calendar.event.update', { payload: { ...event, eventId: '' } as never });
    expect(rule(evaluate(input({ action: missing, policy: onCalendar('calendar.event.update') })))).toEqual(['DENY', 'ATTRIBUTE_MISSING']);
    const read = action('calendar.event.get', { payload: { calendarId: 'calendar:scadenze', eventId: event.eventId } as never });
    expect(rule(evaluate(input({ action: read, policy: onCalendar('calendar.event.get', 'L0') })))).toEqual(['ALLOW', 'ALLOWED']);
    expect(rule(evaluate(input({ action: read, policy: onCalendar('calendar.event.get', 'L0'), emergencyStop: true })))).toEqual([
      'DENY',
      'EMERGENCY_STOP',
    ]);
  });
});
