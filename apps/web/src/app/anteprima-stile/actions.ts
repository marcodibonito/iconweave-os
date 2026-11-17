'use server';

// Azioni della sola anteprima dello stile: non chiamano l'API, rispondono con esiti dimostrativi.
import { notFound } from 'next/navigation';
import type { FormState } from '../../lib/form-state';
import type { AssignmentResult } from '../../lib/model-forms';
import { DEMO_VIOLATIONS } from './models-preview-data';

export async function previewSubmit(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return {
    status: 'error',
    formError: 'Esempio di errore generale: il messaggio dell\'API compare qui, in cima al modulo.',
    fieldErrors: { vatNumber: 'Esempio: esiste già un cliente con questa partita IVA.' },
  };
}

/**
 * Cambio di modello della sola anteprima (dati dimostrativi, nessuna chiamata all'API): senza forzatura risponde come il
 * 409 `MODEL_DATA_CLASS_VIOLATION`, così si provano «Annulla» e «Forza»; con la forzatura confermata risponde riuscito.
 */
export async function previewModelAssignment(form: FormData): Promise<AssignmentResult> {
  if (process.env.NODE_ENV === 'production') notFound();
  if (form.get('force.violations')) {
    return { kind: 'state', state: { status: 'success', fieldErrors: {}, message: 'Esempio: forzatura confermata (demo, nulla è stato salvato).' } };
  }
  return { kind: 'violations', mismatch: false, violations: DEMO_VIOLATIONS };
}
