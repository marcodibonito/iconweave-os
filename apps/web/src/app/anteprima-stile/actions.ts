'use server';

// Azione della sola anteprima dello stile: non chiama l'API, risponde con un errore dimostrativo.
import { notFound } from 'next/navigation';
import type { FormState } from '../../lib/form-state';

export async function previewSubmit(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return {
    status: 'error',
    formError: 'Esempio di errore generale: il messaggio dell\'API compare qui, in cima al modulo.',
    fieldErrors: { vatNumber: 'Esempio: esiste già un cliente con questa partita IVA.' },
  };
}
