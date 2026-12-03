# Rapporti di capacità

Questa cartella raccoglie i rapporti della **prova sotto carico** (`pnpm load:test`, puntata 67; baseline sezioni 23,
24, 27 e 28). Ogni prova scrive due file con lo stesso nome, `prova-carico-<AAAAMMGG-HHMMSS>-<profilo>` (ora UTC):

- `.json`: il rapporto completo, con lo schema `loadTestReportSchema` di `@iconweave/contracts`;
- `.md`: lo stesso rapporto in italiano, da leggere.

Ogni rapporto dice data, versione del codice, profilo e macchina, poi per ogni scenario (consegne ripetute, L2 senza
consenso, consensi in corsa, arresto a metà, coda e briefing insieme, database, processo) le misure, i controlli di
correttezza e le soglie dei tempi, e alla fine la concorrenza sostenibile osservata e quando ripetere la prova. Superare
una soglia non fa fallire la prova; un controllo non superato sì. Il rapporto dice da dove vengono le soglie: «soglie
approvate, versione N del gg/mm/aaaa, motivo …» oppure «soglie proposte, non approvate»; dove il limite approvato è
diverso dal proposto, il proposto compare accanto. I rapporti scritti prima della puntata 71 hanno `schemaVersion` 1 e
dicono sempre «proposte».

## Soglie approvate: `soglie.json`

`soglie.json` contiene le soglie approvate dal proprietario (puntata 71). Lo crea e lo allunga solo il comando
`pnpm load:thresholds`; finché il file non c'è, la prova usa le soglie proposte dal codice (`PROPOSED_LOAD_THRESHOLDS`),
che restano come riferimento anche dopo.

```json
{
  "formatVersion": 1,
  "versions": [
    {
      "version": 1,
      "approvedAt": "2026-12-03T10:00:00+01:00",
      "approvedBy": "proprietario",
      "reason": "Perché questi valori",
      "basedOnReport": "prova-carico-20261202-163129-pieno.json",
      "thresholds": { "delivery_ms_p95": 500, "l2_denial_ms_p95": 300, "...": "tutte le otto chiavi" }
    }
  ]
}
```

- **Vale l'ultima versione.** Le versioni sono in fila da 1, con date non decrescenti, e non si riscrivono mai: ogni
  cambio è una versione nuova in fondo, con il suo motivo (regola 6: allentare è una decisione umana, motivata).
- `thresholds` ha tutte e sole le otto chiavi della prova, con valori interi dentro limiti di buon senso per chiave
  (per esempio da 1 a 60.000 ms per la consegna al Tool Gateway). `approvedBy` è un testo breve, mai un indirizzo email;
  `reason` è obbligatorio (al più 500 caratteri); `basedOnReport` è facoltativo, il nome del rapporto guardato.
- Un limite più alto **allenta** (si accetta un sistema più lento o più pesante), più basso **restringe**.
- Un file illeggibile o non valido **ferma la prova** con un messaggio in parole: mai un ripiego silenzioso sui proposti.
  Lo schema è `loadThresholdsFileSchema` di `@iconweave/contracts`.

### Come approvare o cambiare le soglie

```bash
pnpm load:thresholds
```

Solo nel proprio terminale (senza un terminale interattivo rifiuta e non scrive nulla). Il comando mostra la versione in
vigore, i proposti e i valori osservati nell'ultimo rapporto di questa cartella; per ogni soglia chiede il nuovo limite
(invio tiene quello in vigore, o il proposto la prima volta), poi il motivo e chi approva; riassume in parole allentamenti
e restrizioni e salva solo dopo un «sì» esplicito, aggiungendo la versione in fondo con una scrittura atomica (file
temporaneo e rinomina). Non legge il `.env` e non tocca il database. Dopo, `pnpm load:test` (anche il profilo `piccolo`
dentro `pnpm test:db`) usa le soglie del file.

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
