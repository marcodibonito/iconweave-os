# Rapporti di capacità

Questa cartella raccoglie i rapporti della **prova sotto carico** (`pnpm load:test`, puntata 67; baseline sezioni 23,
24, 27 e 28). Ogni prova scrive due file con lo stesso nome, `prova-carico-<AAAAMMGG-HHMMSS>-<profilo>` (ora UTC):

- `.json`: il rapporto completo, con lo schema `loadTestReportSchema` di `@iconweave/contracts`;
- `.md`: lo stesso rapporto in italiano, da leggere.

Ogni rapporto dice data, versione del codice, profilo e macchina, poi per ogni scenario (consegne ripetute, L2 senza
consenso, consensi in corsa, arresto a metà, coda e briefing insieme, database, processo) le misure, i controlli di
correttezza e le soglie dei tempi, e alla fine la concorrenza sostenibile osservata e quando ripetere la prova. Le soglie
sono **proposte, non approvate**: superarle non fa fallire la prova; un controllo non superato sì.

## Come lanciare la prova

Serve un server PostgreSQL con il permesso di creare database. La prova non legge il `.env`: vuole solo
`LOAD_TEST_DATABASE_URL`, con il database di servizio `postgres` nell'indirizzo (un altro nome è rifiutato).

```bash
LOAD_TEST_DATABASE_URL=postgres://utente:password@localhost:5432/postgres pnpm load:test --profilo pieno
```

- `--profilo piccolo|pieno` (predefinito `pieno`): `piccolo` dura pochi secondi e gira anche nella CI dentro
  `pnpm test:db`; `pieno` dura alcuni minuti.
- `--output <cartella>` (predefinita `docs/capacita/`; un percorso relativo parte dalla radice del repository).

La prova crea un database usa e getta `iw_load_<16 cifre esadecimali>`, applica tutte le migrazioni, lavora lì con i
soli fornitori finti (nessuna rete, nessun segreto) e lo cancella sempre alla fine, anche dopo un errore o un Ctrl-C.
Non scrive mai sul database vero. Esce con 0 solo se tutti i controlli passano.

I rapporti citano la prova nei verbali dei gate G4 («Casi L2 non autorizzati bloccati») e G5 («Arresto durante una
chiamata»): sono attestazioni del proprietario, non evidenze calcolate dal sistema.
