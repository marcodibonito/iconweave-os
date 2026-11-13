import {
  CONTRACT_STATUSES,
  CONTRACT_TRANSITIONS,
  DEADLINE_KINDS,
  DEADLINE_STATES,
  type DeadlineOrigin,
  SUBSCRIPTION_STATUSES,
  TAX_PAYMENT_STATUSES,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  CONTRACT_STATUS,
  contractMoves,
  DEADLINE_KIND,
  DEADLINE_STATE,
  daysBetween,
  deadlineDayMarks,
  dueText,
  isManualDeadline,
  originHref,
  referenceLabel,
  shortChecksum,
  SUBSCRIPTION_STATUS,
  TAX_PAYMENT_STATUS,
  TAX_PAYMENT_STATUS_FILTER,
  taxPaymentGaps,
  taxPaymentMissingText,
  taxPaymentStatusLabel,
} from './accounting-labels';

const origin = (table: string, found = true): DeadlineOrigin => ({
  table,
  id: 'a1b2',
  found,
  label: null,
  status: null,
  counterparty: null,
  amount: null,
  currency: null,
});

describe('stati e tipi mostrati', () => {
  it('ogni stato e tipo dei contratti ha un nome in italiano', () => {
    for (const state of DEADLINE_STATES) expect(DEADLINE_STATE[state].label).toBeTruthy();
    for (const kind of DEADLINE_KINDS) expect(DEADLINE_KIND[kind]).toBeTruthy();
    for (const status of CONTRACT_STATUSES) expect(CONTRACT_STATUS[status].label).toBeTruthy();
    for (const status of SUBSCRIPTION_STATUSES) expect(SUBSCRIPTION_STATUS[status].label).toBeTruthy();
    for (const status of TAX_PAYMENT_STATUSES) expect(TAX_PAYMENT_STATUS[status].label).toBeTruthy();
  });

  it('colori delle scadenze: scaduta rosa-rosso, in scadenza arancione, aperta neutra, chiusa verde', () => {
    expect(DEADLINE_STATE.overdue).toEqual({ label: 'Scaduta', tone: 'danger' });
    expect(DEADLINE_STATE.due_soon).toEqual({ label: 'In scadenza', tone: 'orange' });
    expect(DEADLINE_STATE.open).toEqual({ label: 'Aperta', tone: 'neutral' });
    expect(DEADLINE_STATE.closed).toEqual({ label: 'Chiusa', tone: 'success' });
  });

  it('il colore non è mai l\'unico segnale: etichette tutte diverse', () => {
    const labels = DEADLINE_STATES.map((state) => DEADLINE_STATE[state].label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('anno e periodo di riferimento', () => {
    expect(referenceLabel(2026, 'ottobre')).toBe('2026 · ottobre');
    expect(referenceLabel(2026, null)).toBe('2026');
  });
});

describe('giorni mancanti o di ritardo', () => {
  it('conta i giorni di calendario, anche a cavallo del cambio dell\'ora', () => {
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-11-13', '2026-11-10')).toBe(-3);
    expect(daysBetween('2026-11-13', 'domani')).toBeNull();
  });

  it('testo per le aperte', () => {
    expect(dueText('2026-11-13', '2026-11-13', 'due_soon')).toBe('Scade oggi');
    expect(dueText('2026-11-14', '2026-11-13', 'due_soon')).toBe('Scade domani');
    expect(dueText('2026-12-13', '2026-11-13', 'open')).toBe('Tra 30 giorni');
    expect(dueText('2026-11-12', '2026-11-13', 'overdue')).toBe('Scaduta da 1 giorno');
    expect(dueText('2026-11-03', '2026-11-13', 'overdue')).toBe('Scaduta da 10 giorni');
  });

  it('chiuse e annullate: nessun conto dei giorni', () => {
    expect(dueText('2026-11-03', '2026-11-13', 'closed')).toBeNull();
    expect(dueText('2026-11-03', '2026-11-13', 'cancelled')).toBeNull();
  });
});

describe('collegamento all\'origine', () => {
  it('contratto, abbonamento e F24 hanno la loro pagina', () => {
    expect(originHref(origin('contracts'))).toBe('/contratti/a1b2');
    expect(originHref(origin('subscriptions'))).toBe('/abbonamenti/a1b2');
    expect(originHref(origin('tax_payments'))).toBe('/f24/a1b2');
  });

  it('rata di una fattura importata: porta alla scheda della fattura, non alla rata', () => {
    expect(originHref({ ...origin('invoice_payments'), invoiceId: 'f 9' })).toBe('/fatture/f%209');
    // senza la fattura (API vecchia o rata non trovata) nessun collegamento
    expect(originHref(origin('invoice_payments'))).toBeNull();
    expect(originHref({ ...origin('invoice_payments', false), invoiceId: 'f9' })).toBeNull();
  });

  it('origine non trovata, sconosciuta o assente: nessun collegamento', () => {
    expect(originHref(origin('contracts', false))).toBeNull();
    expect(originHref(origin('invoices'))).toBeNull();
    expect(originHref(null)).toBeNull();
  });

  it('solo le manuali senza origine si modificano dallo scadenzario', () => {
    expect(isManualDeadline({ kind: 'manual', origin: null })).toBe(true);
    expect(isManualDeadline({ kind: 'f24', origin: origin('tax_payments') })).toBe(false);
  });
});

describe('giorni segnati nel calendario', () => {
  it('un segno per giorno, colore della più urgente, chiuse ignorate', () => {
    const marks = deadlineDayMarks(
      [
        { dueOn: '2026-11-20', state: 'open' },
        { dueOn: '2026-11-10', state: 'overdue' },
        { dueOn: '2026-11-20', state: 'due_soon' },
        { dueOn: '2026-11-25', state: 'closed' },
      ],
      (iso) => `/scadenze?dal=${iso}&al=${iso}`,
    );
    expect(marks).toEqual([
      { iso: '2026-11-10', tone: 'overdue', label: '1 scadenza aperta (1 scaduta)', href: '/scadenze?dal=2026-11-10&al=2026-11-10' },
      { iso: '2026-11-20', tone: 'due', label: '2 scadenze aperte (1 in scadenza)', href: '/scadenze?dal=2026-11-20&al=2026-11-20' },
    ]);
  });
});

describe('cambi di stato del contratto mostrati', () => {
  it('sono quelli di CONTRACT_TRANSITIONS', () => {
    for (const status of CONTRACT_STATUSES) {
      expect(contractMoves(status).map((move) => move.status)).toEqual([...CONTRACT_TRANSITIONS[status]]);
    }
  });

  it('attivare una bozza chiede la data di firma; riprendere un sospeso no', () => {
    expect(contractMoves('draft').find((move) => move.status === 'active')).toMatchObject({ askSignedOn: true, label: 'Registra la firma' });
    expect(contractMoves('suspended').find((move) => move.status === 'active')).toMatchObject({ askSignedOn: false, label: 'Registra la ripresa' });
  });

  it('i testi dicono che il sistema registra, non esegue', () => {
    for (const status of CONTRACT_STATUSES) {
      for (const move of contractMoves(status)) expect(move.label).toMatch(/^(Registra|Segna)/);
    }
  });

  it('stati finali: nessuna azione', () => {
    expect(contractMoves('terminated')).toEqual([]);
    expect(contractMoves('expired')).toEqual([]);
  });
});

describe('bozze di F24 arrivate per email', () => {
  it('importo o scadenza mancanti ⇒ da compilare, solo in bozza', () => {
    expect(taxPaymentGaps({ status: 'draft', amount: null, dueOn: null })).toEqual(['amount', 'dueOn']);
    expect(taxPaymentGaps({ status: 'draft', amount: '120.00', dueOn: null })).toEqual(['dueOn']);
    expect(taxPaymentGaps({ status: 'draft', amount: '120.00', dueOn: '2026-12-16' })).toEqual([]);
    expect(taxPaymentGaps({ status: 'to_pay', amount: '120.00', dueOn: '2026-12-16' })).toEqual([]);
  });

  it('le parti mancanti in parole', () => {
    expect(taxPaymentMissingText(['amount', 'dueOn'])).toBe('mancano importo e scadenza');
    expect(taxPaymentMissingText(['amount'])).toBe("manca l'importo");
    expect(taxPaymentMissingText(['dueOn'])).toBe('manca la scadenza');
  });

  it('stato mostrato: la bozza incompleta è «da compilare», quella completa «da confermare»', () => {
    expect(taxPaymentStatusLabel({ status: 'draft', amount: null, dueOn: '2026-12-16' })).toEqual({ label: 'Bozza da compilare', tone: 'warning' });
    expect(taxPaymentStatusLabel({ status: 'draft', amount: '1.00', dueOn: '2026-12-16' })).toEqual(TAX_PAYMENT_STATUS.draft);
    expect(taxPaymentStatusLabel({ status: 'paid', amount: '1.00', dueOn: '2026-12-16' })).toEqual(TAX_PAYMENT_STATUS.paid);
    expect(TAX_PAYMENT_STATUS_FILTER.draft).toBe('Bozze da confermare');
  });

  it('impronta abbreviata del PDF', () => {
    expect(shortChecksum('3f2a9c1b7d4e5f60718293a4b5c6d7e8f9012345')).toBe('3f2a9c1b7d4e…');
    expect(shortChecksum('abc')).toBe('abc');
    expect(shortChecksum(null)).toBeNull();
  });
});
