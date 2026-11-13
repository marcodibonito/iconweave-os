import { api } from '../lib/api';

export const dynamic = 'force-dynamic';

interface ApiState {
  ok: boolean;
  detail: string;
}

async function readApiState(): Promise<ApiState> {
  try {
    const response = await api('/health');
    if (!response.ok) {
      return { ok: false, detail: `risposta ${response.status}` };
    }
    const body = (await response.json()) as { status: string; time: string };
    return { ok: body.status === 'ok', detail: body.time };
  } catch {
    return { ok: false, detail: 'non raggiungibile' };
  }
}

export default async function HomePage() {
  const state = await readApiState();
  return (
    <main style={{ padding: 32 }}>
      <h1>Iconweave OS</h1>
      <p data-testid="api-state">
        API: {state.ok ? 'attiva' : 'non disponibile'} ({state.detail})
      </p>
    </main>
  );
}
