import { customType } from 'drizzle-orm/pg-core';

// Colonna `bytea` (byte grezzi, per esempio il PDF di un'email d'offerta): drizzle-kit pull non la riconosce e
// `scripts/fix-generated.mjs` la riscrive con questo tipo. Il driver `postgres` restituisce un Buffer.
export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});
