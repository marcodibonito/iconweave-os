'use client';

import { useState } from 'react';
import { LogoutIcon } from '../components/icons';

/** Esce: l'API revoca la sessione sul server e cancella il cookie. Icona nella barra laterale. */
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
    <button
      type="button"
      className="nav-link"
      onClick={logout}
      disabled={pending}
      aria-label={pending ? 'Uscita in corso' : 'Esci'}
      title="Esci"
    >
      <LogoutIcon size={26} />
    </button>
  );
}
