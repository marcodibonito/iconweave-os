'use client';

import { type FormEvent, useState } from 'react';

type Step = 'token' | 'code';

interface ApiError {
  code?: string;
  message?: string;
}

/** Invia all'API (tramite /api di Next.js) e restituisce l'errore da mostrare, se c'è. */
async function post(path: string, body: unknown): Promise<{ ok: true } | { ok: false; error: ApiError }> {
  try {
    const response = await fetch(`/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return { ok: true };
    const error = (await response.json().catch(() => ({}))) as ApiError;
    return { ok: false, error };
  } catch {
    return { ok: false, error: { message: 'API non raggiungibile.' } };
  }
}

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
    const result = await post('login', { token });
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
    const result = await post('verify', { code });
    if (result.ok) {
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
      <form onSubmit={submitToken}>
        <label>
          Passo 1 di 2 · Token del proprietario
          <input name="token" type="password" autoComplete="off" required autoFocus />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          {pending ? 'Verifica…' : 'Continua'}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={submitCode}>
      <label>
        Passo 2 di 2 · Codice dell&apos;app di autenticazione
        <input
          name="code"
          className="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
        />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? 'Verifica…' : 'Entra'}
      </button>
      <button type="button" className="link" onClick={() => { setError(null); setStep('token'); }}>
        Ricomincia dal token
      </button>
    </form>
  );
}
