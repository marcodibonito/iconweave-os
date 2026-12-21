import type { BankCoverageResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';

/** Fino a che giorno arrivano gli estratti, o null se adesso non si legge: le pagine restano in piedi senza la fascia. */
export async function getBankCoverage(): Promise<BankCoverageResponse | null> {
  const result = await apiGet<BankCoverageResponse>('/bank-accounts/coverage');
  return result.kind === 'ok' ? result.data : null;
}
