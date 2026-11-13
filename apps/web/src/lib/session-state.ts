// Lettura dello stato della sessione: logica pura, senza Next.js, provata in session-state.test.ts.
// Regola: ogni guasto (rete, timeout, risposta inattesa) diventa "non raggiungibile", mai un'eccezione
// e mai il contenuto riservato. Nel dubbio si mostra il messaggio.

export type SessionStatus = 'none' | 'pending' | 'active';
export type SessionState = SessionStatus | 'unreachable';

export interface Owner {
  email: string;
  fullName: string;
  organization: string;
}

export type OwnerState = { kind: 'owner'; owner: Owner } | { kind: 'signed-out' } | { kind: 'unreachable' };

const statuses: readonly string[] = ['none', 'pending', 'active'] satisfies SessionStatus[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isOwner(value: unknown): value is Owner {
  return (
    isRecord(value) &&
    typeof value.email === 'string' &&
    typeof value.fullName === 'string' &&
    typeof value.organization === 'string'
  );
}

/** Esegue la chiamata e ne legge il corpo JSON; `null` se la rete o il corpo non vanno. */
async function callJson(call: () => Promise<Response>): Promise<{ status: number; ok: boolean; body: unknown } | null> {
  try {
    const response = await call();
    const body: unknown = await response.json();
    return { status: response.status, ok: response.ok, body };
  } catch {
    return null;
  }
}

/** Stato della sessione secondo l'API (GET /auth/session risponde sempre 200 con lo stato). */
export async function readSessionStatus(call: () => Promise<Response>): Promise<SessionState> {
  const answer = await callJson(call);
  if (!answer?.ok || !isRecord(answer.body)) return 'unreachable';
  const status = answer.body.status;
  return typeof status === 'string' && statuses.includes(status) ? (status as SessionStatus) : 'unreachable';
}

/** Il proprietario entrato, secondo l'API: solo un 401 vale "fuori sessione", solo un profilo valido apre la pagina. */
export async function readOwner(call: () => Promise<Response>): Promise<OwnerState> {
  const answer = await callJson(call);
  if (!answer) return { kind: 'unreachable' };
  if (answer.status === 401) return { kind: 'signed-out' };
  if (answer.ok && isOwner(answer.body)) {
    const { email, fullName, organization } = answer.body;
    return { kind: 'owner', owner: { email, fullName, organization } };
  }
  return { kind: 'unreachable' };
}
