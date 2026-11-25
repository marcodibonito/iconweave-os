import { FIC_PAYMENT_OPERATIONS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { parsePaymentAccounts } from './importer.js';
import { FIC_WRITE_PRECONDITIONS, ficWriteSetup, readFicWriteCredentials } from './write.js';

// Scrittura su Fatture in Cloud nel worker (puntata 58): token distinto, fornitore registrato solo se c'è, condizioni del
// dominio sulle due operazioni; lettura dei conti di pagamento. Solo valori di prova.

describe('credenziali della scrittura', () => {
  it('servono il token di scrittura e l’azienda; il token della lettura non basta', () => {
    expect(readFicWriteCredentials({})).toBeNull();
    expect(readFicWriteCredentials({ FIC_ACCESS_TOKEN: 'lettura', FIC_COMPANY_ID: '1' })).toBeNull();
    expect(readFicWriteCredentials({ FIC_WRITE_ACCESS_TOKEN: 'w' })).toBeNull();
    expect(readFicWriteCredentials({ FIC_WRITE_ACCESS_TOKEN: ' w ', FIC_COMPANY_ID: ' 1 ' })).toEqual({ accessToken: 'w', companyId: '1' });
  });

  it('senza credenziali nessun fornitore e nessuna condizione; con le credenziali entrambe le operazioni', () => {
    const off = ficWriteSetup({ credentials: null });
    expect(off.provider).toBeNull();
    expect(off.preconditions).toEqual({});
    expect(off.status).toContain('non configurata');
    const on = ficWriteSetup({ credentials: { accessToken: 'segreto-di-prova', companyId: '1' } });
    expect(on.provider).not.toBeNull();
    expect(Object.keys(on.preconditions).sort()).toEqual([FIC_PAYMENT_OPERATIONS.issued, FIC_PAYMENT_OPERATIONS.received].sort());
    expect(on.preconditions).toBe(FIC_WRITE_PRECONDITIONS);
    expect(on.status).not.toContain('segreto-di-prova');
  });
});

describe('conti di pagamento letti', () => {
  it('forma attesa: nome predefinito, tipo e IBAN solo se validi', () => {
    expect(
      parsePaymentAccounts({
        accounts: [
          { id: '7', name: ' Banca ', type: 'standard', iban: 'it07 x054 2811 1010 0000 0654 321' },
          { id: '8', name: '', type: 'Strano!', iban: 'IT00' },
        ],
      }),
    ).toEqual([
      { ficAccountId: '7', name: 'Banca', type: 'standard', iban: 'IT07X0542811101000000654321' },
      { ficAccountId: '8', name: 'Conto 8', type: null, iban: null },
    ]);
  });

  it('forma inattesa, identificativi non numerici o doppi ⇒ null', () => {
    expect(parsePaymentAccounts(null)).toBeNull();
    expect(parsePaymentAccounts({ accounts: 'x' })).toBeNull();
    expect(parsePaymentAccounts({ accounts: [{ id: 7 }] })).toBeNull();
    expect(parsePaymentAccounts({ accounts: [{ id: 'a' }] })).toBeNull();
    expect(parsePaymentAccounts({ accounts: [{ id: '1' }, { id: '1' }] })).toBeNull();
    expect(parsePaymentAccounts({ accounts: [] })).toEqual([]);
  });
});
