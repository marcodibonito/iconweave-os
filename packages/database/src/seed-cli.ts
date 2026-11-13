import { createDatabase } from './index.js';
import { seedOwner } from './seed.js';

// Comando `pnpm db:seed`: crea azienda e proprietario se mancano. Legge .env; non stampa segreti.
const url = process.env.DATABASE_URL;
const email = process.env.OWNER_EMAIL;
if (!url || !email) {
  console.error('Mancano DATABASE_URL o OWNER_EMAIL in .env: seed non eseguito.');
  process.exit(1);
}

const { db, close } = createDatabase(url);
try {
  const result = await seedOwner(db, {
    organizationName: process.env.ORGANIZATION_NAME ?? 'Ideaware Srls',
    email,
    fullName: process.env.OWNER_FULL_NAME ?? 'Proprietario',
  });
  console.log(result.created ? 'Azienda e proprietario creati.' : 'Proprietario già presente: nulla da fare.');
} finally {
  await close();
}
