import { describe, expect, it } from 'vitest';
import { auditApiQuery, hasFilters, ledgerApiQuery, readAuditParams, readLedgerParams } from './governance-params';
import { listHref } from './list-params';

describe('filtri dell\'audit', () => {
  it('dall\'indirizzo alla richiesta all\'API', () => {
    const params = readAuditParams({ tipo: 'governor_decision', esito: 'DENY', regola: 'CAPABILITY_MISSING', agente: 'cfo', pagina: '2' });
    expect(auditApiQuery(params, 25)).toBe(
      '?limit=25&offset=25&kind=governor_decision&outcome=DENY&ruleCode=CAPABILITY_MISSING&agentKey=cfo',
    );
  });

  it('valori non ammessi e ricerca testuale si ignorano (lo schema dell\'API rifiuterebbe la ricerca)', () => {
    const params = readAuditParams({ tipo: 'altro', esito: 'forse', agente: 'CFO!', azione: 'non-un-uuid', q: 'testo' });
    expect(params.filters).toEqual({});
    expect(params.q).toBe('');
    expect(hasFilters(params)).toBe(false);
    expect(auditApiQuery(params)).toBe('?limit=50&offset=0');
  });

  it('azione del registro: identificativo in minuscolo', () => {
    const params = readAuditParams({ azione: '0A1B2C3D-0000-4000-8000-000000000001' });
    expect(auditApiQuery(params)).toBe('?limit=50&offset=0&ledgerId=0a1b2c3d-0000-4000-8000-000000000001');
    expect(hasFilters(params)).toBe(true);
  });

  it('cambiare filtro riporta alla prima pagina', () => {
    const params = readAuditParams({ tipo: 'policy_changed', pagina: '3' });
    expect(listHref('/impostazioni/audit', params, { filters: { esito: 'DENY' } })).toBe('/impostazioni/audit?tipo=policy_changed&esito=DENY');
  });
});

describe('filtri del registro delle azioni', () => {
  it('stato, operazione e agente', () => {
    const params = readLedgerParams({ stato: 'UNKNOWN', operazione: 'calendar.event.create', agente: 'cfo' });
    expect(ledgerApiQuery(params)).toBe('?limit=50&offset=0&status=UNKNOWN&operationType=calendar.event.create&agentKey=cfo');
  });

  it('il filtro per azione vale solo per l\'audit', () => {
    const params = readLedgerParams({ azione: '0a1b2c3d-0000-4000-8000-000000000001', stato: 'COMPLETATA' });
    expect(params.filters).toEqual({});
  });
});
