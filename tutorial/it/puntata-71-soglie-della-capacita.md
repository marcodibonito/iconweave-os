# Puntata 71 — Le soglie della capacità approvate dal proprietario

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le soglie della prova sotto carico non sono più solo «proposte»: il proprietario le approva, una
per una, con un motivo, guardando l'ultimo rapporto. Le versioni stanno in un file del repository, in sola aggiunta, e
la storia la tiene git. La prova continua a non toccare mai il database vero: legge l'ultima versione approvata e il
rapporto dice quale versione ha usato, chi l'ha approvata e quando. Senza versioni tutto resta come prima, con i valori
proposti detti tali.

## Prompt ottimizzati

### Prompt 1 — Soglie approvate in `docs/capacita/soglie.json`

Origine: scelta del proprietario del 3/12/2026, «Soglie della capacità», con le soglie salvate in un file del repository
e non nel database; puntata 67 (`PROPOSED_LOAD_THRESHOLDS`, «le soglie restano da approvare dal proprietario»);
baseline sezione 23 («Lo Sprint 0 definisce carico rappresentativo, soglie di saturazione e margine di sicurezza»);
regola 6 (allentare è umano, con versione, motivazione ed evidenze).

> 1. **File** `docs/capacita/soglie.json`, schema Zod in `packages/contracts/src/load-test.ts`:
>    `{ formatVersion: 1, versions: [...] }`, ogni versione con `version` in fila da 1, `approvedAt` (ISO con il fuso),
>    `approvedBy` (testo libero breve, per esempio «proprietario»: mai email), `reason` obbligatorio (al più 500
>    caratteri), `basedOnReport` facoltativo (nome del file di rapporto guardato), `thresholds` con tutte e sole le chiavi
>    di `LOAD_THRESHOLD_KEYS` e valori interi positivi con limiti di buon senso per chiave. Un file assente vale «nessuna
>    versione»; un file illeggibile o non valido ferma la prova con un messaggio in parole (mai un ripiego silenzioso sui
>    proposti).
> 2. **Regole pure** in `packages/core/src/load-test-rules.ts`: soglie in vigore = ultima versione, altrimenti le
>    proposte; `classifyThresholdChange` dice per ogni chiave se la nuova soglia allenta (valore più alto: si accetta un
>    sistema più lento) o restringe; versioni in fila e date non decrescenti; i proposti restano nel codice come
>    riferimento.
> 3. **Comando interattivo** `pnpm load:thresholds`, solo per il proprietario, nel suo terminale (come gli altri
>    `*:setup`, rifiuta se lo standard input non è un terminale): mostra la versione in vigore, i proposti e, se c'è,
>    l'ultimo rapporto in `docs/capacita/` con i valori osservati; per ogni soglia chiede il nuovo valore (invio = tiene
>    quello in vigore, o il proposto alla prima volta); chiede il motivo; mostra un riepilogo con allentamenti e
>    restrizioni in parole e chiede conferma esplicita; aggiunge la versione in fondo al file con una scrittura atomica
>    (file temporaneo e rinomina) e non riscrive mai le versioni precedenti. Non legge il `.env` e non tocca database.
> 4. **Prova e rapporto**: `pnpm load:test` legge il file; il rapporto JSON e Markdown dice «soglie approvate,
>    versione N del gg/mm/aaaa, motivo …» oppure «soglie proposte, non approvate»; ogni soglia porta il valore usato e,
>    se diverso, il proposto. Il profilo `piccolo` nella CI usa le soglie del file se c'è.
> 5. **Prove**: schema (valido, chiavi mancanti o in più, valori fuori limite, versioni non in fila, date all'indietro),
>    regole pure, scrittura che aggiunge senza riscrivere (su una cartella temporanea), comando che rifiuta senza
>    terminale, rapporto con e senza versioni. Nessuna migrazione, nessuna modifica alle regole di correttezza della prova.

## Scaletta

- **0:00 – 1:00** Dalla puntata 67: soglie «proposte, non approvate», e il rapporto del profilo pieno con margini ampi.
- **1:00 – 2:30** Perché un file nel repository e non il database: la prova resta isolata, la storia la tiene git.
- **2:30 – 4:30** La forma del file: versioni in fila, motivo obbligatorio, limiti di buon senso, nessun ripiego
  silenzioso.
- **4:30 – 7:00** Il comando interattivo: valori osservati accanto, allenta o restringe, conferma, scrittura che
  aggiunge e basta.
- **7:00 – 8:30** Il rapporto che dice quali soglie ha usato, e il proposto accanto quando è diverso.
- **8:30 – 10:00** Le prove, il comando che rifiuta senza terminale e che cosa resta da fare al proprietario.

## Testo completo

Nella puntata 67 la prova sotto carico ha confrontato i tempi con otto soglie scritte nel codice, e le abbiamo chiamate
con il loro nome: proposte, non approvate. Il profilo pieno, lanciato dal proprietario, ha mostrato margini larghi: la
consegna al Tool Gateway sta a centocinquanta millisecondi contro una soglia di cinquecento. Una soglia che nessuno ha
scelto non dice niente. Oggi il proprietario può approvarle.

Prima domanda: dove le teniamo. Tutti i tetti del sistema stanno nel database, a versioni, e si cambiano da una scheda.
Qui no, e il proprietario l'ha scelto apposta: la prova sotto carico non tocca mai il database vero, nemmeno per
leggere, ed è giusto che resti così. Allora le soglie stanno in un file del repository, `docs/capacita/soglie.json`,
accanto ai rapporti. Ogni modifica è un commit, e la storia la tiene git.

Il file ha una forma chiusa. Un elenco di versioni, numerate in fila da uno, ognuna con la data e il fuso, chi l'ha
approvata (un nome breve, mai un indirizzo email), un motivo obbligatorio e, se c'è, il rapporto che il proprietario ha
guardato. Le soglie sono tutte e otto, intere e dentro limiti di buon senso: nessuno può approvare per sbaglio una
consegna di dieci minuti. E se il file è rotto, la prova non ripiega in silenzio sui valori proposti: si ferma prima
ancora di creare il database e dice perché.

Il file non si scrive a mano: c'è un comando, `pnpm load:thresholds`, che il proprietario lancia nel suo terminale, come
gli altri comandi di configurazione. Se non trova un terminale vero rifiuta: nessuno script può approvare soglie al suo
posto. Mostra la versione in vigore, i valori proposti e quelli osservati nell'ultimo rapporto, e per ogni soglia chiede
il nuovo limite: con invio si tiene il valore attuale. Poi chiede il motivo e mostra il riepilogo, soglia per soglia:
«allenta» se il nuovo valore è più alto, cioè se accettiamo un sistema più lento, «restringe» se è più basso. È la
regola sei: allentare è una decisione umana, con una versione e una motivazione. Salva solo con un «sì» esplicito,
aggiunge la versione in fondo al file e non riscrive mai quelle di prima.

La prova sotto carico legge il file. Il rapporto adesso dice quali soglie ha usato: «soglie approvate, versione due del
quattro dicembre, motivo…», oppure, finché non ce ne sono, «soglie proposte, non approvate». Dove il valore approvato è
diverso dal proposto, lo mostra accanto. Le regole di correttezza non cambiano: un controllo fallito fa ancora fallire
la prova, una soglia superata resta un avviso.

Le prove guardano il file valido e quelli sbagliati in tutti i modi, la scrittura che aggiunge senza toccare il resto, il
comando che rifiuta senza terminale. Il file vero, però, non l'abbiamo creato: lo crea il proprietario, con il comando,
guardando i suoi numeri.
