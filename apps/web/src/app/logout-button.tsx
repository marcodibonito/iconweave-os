'use client';

import { useState } from 'react';

/** Esce: l'API revoca la sessione sul server e cancella il cookie. */
export function LogoutButton() {
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // API irraggiungibile: si va comunque a /login, che mostra il messaggio.
    } finally {
      window.location.replace('/login');
    }
  }

  return (
    <button type="button" className="secondary" onClick={logout} disabled={pending}>
      {pending ? 'Uscita…' : 'Esci'}
    </button>
  );
}
