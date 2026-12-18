import type { ConnectionsResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';

/** Stato dei collegamenti, o null se adesso non si legge: le pagine restano in piedi senza la fascia. */
export async function getConnections(): Promise<ConnectionsResponse | null> {
  const result = await apiGet<ConnectionsResponse>('/connections');
  return result.kind === 'ok' ? result.data : null;
}
