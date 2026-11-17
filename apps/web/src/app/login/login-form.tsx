'use client';

import { type FormEvent, useState } from 'react';
import { buttonClass } from '../../components/ui';
import { postAuth } from '../../lib/auth-request';
import { enterAfterLogin } from './actions';

type Step = 'token' | 'code';

export function LoginForm({ initialStep }: { initialStep: Step }) {
  const [step, setStep] = useState<Step>(initialStep);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submitToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get('token') ?? '');
    setPending(true);
    setError(null);
    const result = await postAuth('login', { token });
    setPending(false);
    form.reset();
    if (result.ok) setStep('code');
    else setError(result.error.message ?? 'Accesso negato.');
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code') ?? '').replace(/\s/g, '');
    setPending(true);
    setError(null);
    const result = await postAuth('verify', { code });
    if (result.ok) {
      // Il tema si ricorda in questo browser per la prossima pagina di accesso; l'azione porta alla Home. Se non
      // risponde (o non porta oltre) si entra lo stesso.
      try {
        await enterAfterLogin();
      } catch {
        // il tema non è stato ricordato: niente da mostrare, l'accesso è riuscito
      }
      window.location.replace('/');
      return;
    }
    setPending(false);
    form.reset();
    setError(result.error.message ?? 'Codice non valido.');
    // Sessione scaduta o bloccata: si ricomincia dal primo passo.
    if (result.error.code === 'AUTH_SESSION_REQUIRED') setStep('token');
  }

  if (step === 'token') {
    return (
      <form className="auth-form" onSubmit={submitToken}>
        <label className="ui-field">
          Passo 1 di 2 · Token del proprietario
          <input className="ui-input" name="token" type="password" autoComplete="off" required autoFocus />
        </label>
        {error && <p className="ui-error" role="alert">{error}</p>}
        <button type="submit" className={buttonClass('primary')} disabled={pending}>
          {pending ? 'Verifica…' : 'Continua'}
        </button>
      </form>
    );
  }

  return (
    <form className="auth-form" onSubmit={submitCode}>
      <label className="ui-field">
        Passo 2 di 2 · Codice dell&apos;app di autenticazione
        <input
          name="code"
          className="ui-input ui-input-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
        />
      </label>
      {error && <p className="ui-error" role="alert">{error}</p>}
      <button type="submit" className={buttonClass('primary')} disabled={pending}>
        {pending ? 'Verifica…' : 'Entra'}
      </button>
      <button type="button" className="ui-link-button" onClick={() => { setError(null); setStep('token'); }}>
        Ricomincia dal token
      </button>
    </form>
  );
}
