import { describe, expect, it } from 'vitest';
import { prepare, proposalCreateSpec, readProposalItems } from './crm-forms';

// Righe della nuova versione dal modulo: dal listino si mandano solo voce e quantità (l'importo lo copia l'API dalla
// voce), a mano descrizione, unità, importo e il codice se c'è; gli errori vanno sotto `items.N.<campo>`.
const CATALOG_ID = '00000000-0000-4000-8000-00000000e019';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('righe della nuova versione dell’offerta', () => {
  it('riga dal listino: solo voce e quantità, anche se il modulo portasse un importo', () => {
    const items = readProposalItems(form({ itemCount: '1', 'items.0.catalogItemId': CATALOG_ID, 'items.0.quantity': '1,5', 'items.0.unitAmount': '1' }));
    expect(items).toEqual([{ catalogItemId: CATALOG_ID, quantity: '1.5' }]);
  });

  it('riga a mano: descrizione, unità e importo in formato italiano, codice solo se scritto', () => {
    const items = readProposalItems(
      form({ itemCount: '1', 'items.0.description': 'Analisi', 'items.0.unit': 'ora', 'items.0.unitAmount': '1.250,00', 'items.0.quantity': '3', 'items.0.code': '' }),
    );
    expect(items).toEqual([{ description: 'Analisi', unit: 'ora', unitAmount: '1250.00', quantity: '3' }]);
  });

  it('nessun conteggio o conteggio non valido ⇒ nessuna riga', () => {
    expect(readProposalItems(form({}))).toEqual([]);
    expect(readProposalItems(form({ itemCount: 'tre' }))).toEqual([]);
  });

  it('con righe l’importo non serve; senza righe è obbligatorio', () => {
    const withItems = prepare(
      proposalCreateSpec,
      form({ itemCount: '1', 'items.0.catalogItemId': CATALOG_ID, 'items.0.quantity': '2', subject: 'Offerta', body: 'Testo' }),
    );
    expect(withItems.ok).toBe(true);
    if (withItems.ok) expect(withItems.input).not.toHaveProperty('amount');
    const empty = prepare(proposalCreateSpec, form({ subject: 'Offerta' }));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.state.fieldErrors.amount).toBeDefined();
  });

  it('riga a mano incompleta ⇒ errore sotto il campo della riga', () => {
    const result = prepare(proposalCreateSpec, form({ itemCount: '1', 'items.0.quantity': '1', 'items.0.unit': 'forfait', 'items.0.unitAmount': '10' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors['items.0.description']).toBeDefined();
  });

  it('oggetto su più righe ⇒ errore sull’oggetto', () => {
    const result = prepare(proposalCreateSpec, form({ amount: '10', subject: 'riga uno\nriga due' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.subject).toMatch(/una riga/);
  });

  it('tipo (0032): riga a mano con il tipo scelto; senza ⇒ errore sotto il campo; dal listino non si manda', () => {
    const items = readProposalItems(
      form({ itemCount: '1', 'items.0.description': 'Analisi', 'items.0.unit': 'ora', 'items.0.unitAmount': '50', 'items.0.quantity': '3', 'items.0.kind': 'work' }),
    );
    expect(items).toEqual([{ description: 'Analisi', unit: 'ora', unitAmount: '50', quantity: '3', kind: 'work' }]);
    const missing = prepare(
      proposalCreateSpec,
      form({ itemCount: '1', 'items.0.description': 'Analisi', 'items.0.unit': 'ora', 'items.0.unitAmount': '50', 'items.0.quantity': '3', subject: 'Offerta' }),
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors['items.0.kind']).toMatch(/prodotto o un lavoro/);
    expect(readProposalItems(form({ itemCount: '1', 'items.0.catalogItemId': CATALOG_ID, 'items.0.quantity': '1', 'items.0.kind': 'product' }))).toEqual([
      { catalogItemId: CATALOG_ID, quantity: '1' },
    ]);
  });
});
