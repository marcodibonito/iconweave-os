import * as contracts from '@iconweave/contracts';
import * as core from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// Le costanti delle spese (puntata 59) in `@iconweave/contracts` sono copie di quelle di core (i contratti non dipendono
// da core): questa prova le confronta, insieme all'operazione del registro che legge le categorie.

describe('costanti delle spese: contratti = core', () => {
  it('origini, esiti, motivi, tetti', () => {
    expect([...contracts.EXPENSE_ORIGINS]).toEqual([...core.EXPENSE_ORIGINS]);
    expect([...contracts.EXPENSE_CLASSIFICATION_OUTCOMES]).toEqual([...core.EXPENSE_CLASSIFICATION_OUTCOMES]);
    expect([...contracts.EXPENSE_CLASSIFICATION_KINDS]).toEqual([...core.EXPENSE_CLASSIFICATION_KINDS]);
    expect([...contracts.EXPENSE_CLASSIFICATION_BLOCKERS]).toEqual([...core.EXPENSE_CLASSIFICATION_BLOCKERS]);
    expect([...contracts.MANUAL_EXPENSE_PAYMENT_BLOCKERS]).toEqual([...core.MANUAL_EXPENSE_PAYMENT_BLOCKERS]);
    expect({ ...contracts.EXPENSE_TEXT_LIMITS }).toEqual({ ...core.EXPENSE_TEXT_LIMITS });
    expect(contracts.EXPENSE_BATCH_MAX).toBe(core.EXPENSE_BATCH_MAX);
  });

  it('l’operazione delle categorie è nel registro: L0, lettura, sulla risorsa dell’azienda', () => {
    const operation = core.OPERATIONS.find((entry) => entry.type === contracts.FIC_EXPENSE_CATEGORIES_OPERATION);
    expect(operation).toMatchObject({ baseLevel: 'L0', effect: 'read', provider: 'fatture-in-cloud', resourceField: 'companyId' });
  });
});
