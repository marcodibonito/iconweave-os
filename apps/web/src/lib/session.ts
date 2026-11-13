import { cache } from 'react';
import { redirect } from 'next/navigation';
import { apiWithSession } from './api';
import { type Owner, readOwner, readSessionStatus, type SessionState } from './session-state';

export type { Owner, SessionState } from './session-state';

/** Stato della sessione secondo l'API (una sola chiamata per richiesta); "unreachable" se l'API non risponde. */
export const getSessionStatus = cache((): Promise<SessionState> => readSessionStatus(() => apiWithSession('/auth/session')));

/** Il proprietario entrato; chi non ha una sessione attiva va a /login; `null` se l'API non risponde. */
export const requireOwner = cache(async (): Promise<Owner | null> => {
  const state = await readOwner(() => apiWithSession('/me'));
  if (state.kind === 'signed-out') redirect('/login');
  return state.kind === 'owner' ? state.owner : null;
});
