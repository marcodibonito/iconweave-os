# Puntata 108 — Il 37 che viene da un orario

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il controllo dei numeri inventati non accetta più un numero solo perché le sue cifre compaiono
dentro una data o un orario dei dati inviati al modello. Date e orari citati come tali restano ammessi.

## Prompt ottimizzati

### Prompt 1 — Numeri inventati e orari

Origine: punto aperto della puntata 99, scritto in `CLAUDE.md` («`INVENTED_NUMBER` ammette anche le cifre degli istanti nei
dati inviati: un "37%" passa se un'ora contiene 37»), scelto dal proprietario il 23/12/2026 dopo la lettura del database
vero. Baseline sezioni 6 e 26, regole 1 e 11. Seguito della puntata 75 (identificativi).

```text
Il controllo `INVENTED_NUMBER` (`packages/contracts/src/model-comparison-checks.ts`: `extractNumbers`, `numbersOfValue`,
`inventedNumbers`) prende per ammessi tutti i numeri scritti nei dati inviati al modello, comprese le parti di date e
istanti (`2026-12-18T16:59:37.884Z` dà 2026, 12, 18, 16, 59, 37, 884…). Così un «37%» o «59 fatture» inventati passano se
un'ora dei dati contiene quelle cifre. Vale per tutti i rapporti degli agenti e per il confronto tra modelli.

Correggi con codice deterministico, nello stesso modulo, con una regola unica:
- nei dati, le date (AAAA-MM-GG) e gli istanti ISO non danno più numeri sciolti: danno solo letture di data e d'ora (nel
  fuso Europe/Rome e in UTC, nelle forme che un testo italiano usa: 18/12/2026, 18/12, 18 dicembre 2026, 16:59, 17:59…);
- nella risposta, una data o un orario scritti come tali si confrontano con quelle letture; un numero qualunque (con o senza
  unità, percentuale, valuta) si confronta solo con i numeri veri dei dati, mai con le parti di date e orari;
- nessun allentamento: l'insieme dei numeri ammessi resta un sottoinsieme di quello di prima (prova come nella puntata 75);
- gli interi piccoli da 0 a 10 e le altre eccezioni restano come sono.

Prove deterministiche che falliscono con la regola di prima: «37%» con un istante che contiene :37, «59 fatture» con 16:59,
«884» con i millesimi, anno e giorno citati come quantità; e prove che restano verdi: date e orari citati come tali, numeri
veri dei dati. Riscontro dell'audit sui rapporti del CEO e controlli dei rapporti già salvati: calcolati alla lettura, quindi
un rapporto vecchio può risultare con un numero inventato in più; dillo e provalo. Nessuna migrazione, nessun dato riscritto,
istruzioni ai modelli invariate.
```

## Scaletta

- 0:00 — Il difetto: un «37%» inventato passa il controllo perché un orario dei dati contiene 37.
- 1:30 — Come funziona il controllo dei numeri inventati, in breve.
- 2:45 — Date e orari dei dati diventano letture di data e d'ora, non numeri sciolti.
- 4:15 — Ora di Roma e ora universale, col cambio d'ora.
- 5:30 — Nella risposta: una data citata vale solo se combacia con i dati.
- 6:45 — Nessun allentamento: la prova sul sottoinsieme e le 2000 coppie generate.
- 8:00 — Che cosa succede ai rapporti già scritti.
- 9:15 — I limiti che restano.

## Testo completo

Ogni volta che un agente scrive un rapporto, il codice controlla che i numeri nel testo vengano dai dati che gli abbiamo
mandato. Un numero che i dati non contengono è un numero inventato, ed è un errore grave: il rapporto non vale.

C'era un buco. I dati contengono molte date e molti orari, scritti come istanti completi: anno, mese, giorno, ore, minuti,
secondi e millesimi. Il controllo li spezzava in numeri, e li prendeva tutti per ammessi. Così, se un orario dei dati era
sedici e cinquantanove e trentasette secondi, un «37%» inventato dal modello passava senza problemi. E anche un «59
fatture», o un «12 rate» preso dal mese di dicembre.

Da questa puntata le date e gli orari dei dati non diventano più numeri sciolti. Diventano letture di data e d'ora: le forme
in cui un testo italiano può citarli, come «18/12/2026», «18 dicembre» o «alle 17:59». Un istante si legge com'è scritto, in
ora universale e nell'ora di Roma, col cambio d'ora: d'estate Roma è avanti di due ore, d'inverno di una.

Nella risposta del modello, una data o un orario scritti come tali si confrontano solo con queste letture. Se combaciano, va
bene. Tutti gli altri numeri, cioè percentuali, importi, quantità, si confrontano solo con i numeri veri dei dati.

La regola non allarga nulla di ciò che prima era fermato: i numeri ammessi sono un sottoinsieme di quelli di prima. Lo
proviamo tenendo nelle prove la regola vecchia e confrontandola con la nuova sui casi scritti a mano e su duemila coppie
generate. L'unica accettazione nuova è voluta: un orario dei dati citato come orario, anche nell'ora di Roma, prima veniva
segnalato per sbaglio.

I controlli salvati con i rapporti non cambiano. Il riscontro dell'audit sui rapporti del CEO e i controlli del confronto
tra modelli invece si ricalcolano ogni volta: per un rapporto vecchio possono comparire o sparire delle discordanze.

Restano dei limiti: gli intervalli come «08:00-12:00», l'anno a due cifre, i mesi abbreviati e «alle 17» senza minuti non
sono riconosciuti, e si leggono come numeri, come prima.
