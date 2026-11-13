import { cache } from 'react';
import { redirect } from 'next/navigation';
import { apiWithSession } from './api';

export type SessionStatus = 'none' | 'pending' | 'active';

export interface Owner {
  email: string;
  fullName: string;
  organization: string;
}

/** Stato della sessione secondo l'API (una sola chiamata per richiesta). */
export const getSessionStatus = cache(async (): Promise<SessionStatus> => {
  const response = await apiWithSession('/auth/session');
  if (!response.ok) return 'none';
  const body = (await response.json()) as { status?: SessionStatus };
  return body.status ?? 'none';
});

/** Il proprietario entrato; chi non ha una sessione attiva va a /login. */
export const requireOwner = cache(async (): Promise<Owner> => {
  const response = await apiWithSession('/me');
  if (response.status === 401) redirect('/login');
  if (!response.ok) throw new Error(`API non disponibile (risposta ${response.status})`);
  return (await response.json()) as Owner;
});
