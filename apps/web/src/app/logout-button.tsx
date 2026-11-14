'use client';

import { useState } from 'react';
import { LogoutIcon } from '../components/icons';
import { buttonClass } from '../components/ui';

/**
 * Esce: l'API revoca la sessione sul server e cancella il cookie. È il pulsante chiaro dell'intestazione, con il
 * quadratino colorato a destra come nel riferimento.
 */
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
    <button type="button" className={`${buttonClass('secondary')} topbar-light`} onClick={logout} disabled={pending} aria-busy={pending}>
      {pending ? 'Uscita…' : 'Esci'}
      <span className="topbar-light-chip" aria-hidden="true">
        <LogoutIcon size={17} />
      </span>
    </button>
  );
}
