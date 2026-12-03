# Puntata 75 — I numeri inventati e gli identificativi casuali

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il controllo dei numeri inventati, comune a tutti i rapporti degli agenti, non prende più per
buoni i numeri che compaiono per caso negli identificativi dei dati inviati al modello (UUID, impronte esadecimali). Un
«450 euro» scritto dal modello è un errore grave anche quando un identificativo contiene per caso «450». La prova del
worker che falliva una volta ogni tanto diventa deterministica.

## Prompt ottimizzati

### Prompt 1 — Numeri ammessi solo dai valori, mai dagli identificativi

Origine: difetto trovato durante la puntata 74 (la prova «CFO con un importo e un riferimento inventati» di
`apps/worker/src/agent-reports/initiative-review.db.test.ts` è fallita una volta in `pnpm test:db` e poi è passata);
regola 1 e regola 11 (il testo del modello è un dato, i controlli sono codice deterministico); puntate 34–53 (controlli
`INVENTED_NUMBER` e `AMOUNT_CLAIM` dei rapporti); scelta del proprietario del 3/12/2026, «Sì, correggilo».

> Causa: `numbersOfValue` (`packages/contracts/src/model-comparison-checks.ts`) estrae i numeri da ogni stringa dei
> dati inviati, comprese quelle che sono identificativi. `NUMBER_TOKEN` esclude un numero preceduto da una lettera ma
> non uno preceduto da un trattino o seguito da lettere: in un UUID come `…-4508-a…` o `…-450b…` trova «4508» o «450»,
> che diventano numeri ammessi. Con identificativi casuali in ogni prova, il controllo è giusto o sbagliato a caso.
>
> 1. **Regola unica.** I numeri ammessi si raccolgono solo dai valori che sono dati, mai dagli identificativi: nelle
>    stringhe che raccolgono i numeri si tolgono prima gli UUID (forma canonica, maiuscole o minuscole), le impronte
>    esadecimali lunghe (SHA-256 e simili, almeno 32 cifre esadecimali) e i riferimenti «T1», «I2», «E3», «F4» se non
>    sono già esclusi; i token numerici attaccati a lettere da entrambi i lati non sono numeri. Una sola funzione, usata
>    da ogni controllo che oggi raccoglie numeri dai dati (cercali tutti: `numbersOfValue`, `extractNumbers`,
>    `inventedNumbersAgainstFacts`, i controlli di lead, posta, bozza e stima d'offerta, parere e valutazione,
>    rapporto della sera, commento del CFO, rassegna, dossier, pareri sull'iniziativa, pianificazione dei compiti,
>    confronto tra modelli). Date, ore, importi, percentuali e conteggi dei dati restano ammessi come prima.
> 2. **Stesso trattamento dal lato del modello**: un UUID o un'impronta citati nel testo della risposta non producono
>    numeri inventati né ammessi.
> 3. **Nessun allentamento**: nessun controllo deve ammettere più numeri di prima; i casi già provati danno lo stesso
>    esito. Elenca nel resoconto ogni controllo toccato.
> 4. **Prove** pure e deterministiche, senza identificativi casuali: UUID con «450», «4508», «0450» in ogni posizione,
>    impronta con «2026», numero vero nei dati accanto a un identificativo, numero citato dal modello uguale a un pezzo
>    di UUID ⇒ `INVENTED_NUMBER`; un caso per ogni controllo. La prova del worker dell'iniziativa usa identificativi
>    fissi che contengono «450» e deve fallire con la regola di prima. Nessuna migrazione, nessuna modifica ai dati
>    inviati ai modelli né alle istruzioni.

## Scaletta

- **0:00 – 1:30** Una prova che fallisce una volta ogni tanto, e perché non va ignorata.
- **1:30 – 3:30** La causa: un «450» nascosto dentro un identificativo casuale.
- **3:30 – 5:30** La regola unica: togliere UUID e impronte, dai dati e dal testo del modello.
- **5:30 – 7:30** Nessun allentamento: un sottoinsieme dei numeri di prima, e la prova che lo dimostra.
- **7:30 – 10:00** Prove deterministiche: identificativi fissi che contengono «450».

## Testo completo

Nella puntata scorsa, mentre provavamo il dossier del Go/No-Go, una prova del worker è fallita. Una prova che non
c'entrava niente: il parere del CFO su un'iniziativa. Rilanciata da sola, passava. Rilanciata tutta, passava. La
tentazione è chiamarla instabile e andare avanti. Invece una prova che fallisce a caso, quasi sempre, sta dicendo
qualcosa di vero.

La prova fa scrivere al modello finto «servono 450 euro in più». Quel numero non è nei dati, quindi il controllo deve
segnalarlo come numero inventato, un errore grave. Il controllo funziona così: raccoglie tutti i numeri dei dati inviati
al modello e guarda se quelli scritti dal modello ci sono. Il problema era nella raccolta. Tra i dati ci sono gli
identificativi delle righe, UUID casuali come «0450a450-4508-…». La regola che cerca i numeri scartava un numero
attaccato a una lettera prima, ma non dopo un trattino o prima di una lettera. Così da un identificativo uscivano
«4508» o «450», e diventavano numeri ammessi. Quando un UUID casuale conteneva «450», l'importo inventato passava per
buono. Non un difetto della prova: un difetto del controllo, condiviso da tutti i rapporti degli agenti.

La correzione è una regola sola. Prima di cercare i numeri si tolgono gli identificativi: gli UUID e le impronte
esadecimali lunghe, quelle con almeno una lettera, così una sequenza di sole cifre resta un numero. La regola vale per i
dati e per il testo del modello: se il modello copia un identificativo, non ha inventato un numero.

C'era un rischio da evitare. Togliendo un pezzo di testo, i pezzi intorno potrebbero formare un numero che prima non
c'era. Per questo, per i dati, teniamo solo le letture che esistevano già con la regola di prima. Il risultato è sempre
un sottoinsieme: il controllo può solo diventare più severo, mai più permissivo. Una prova lo confronta con la regola
vecchia su molti casi limite, e date, ore, importi e percentuali restano ammessi esattamente come prima.

Infine le prove, rese deterministiche. Trenta UUID con «450», «4508» e «0450» in ogni posizione, un'impronta che
contiene «2026», un caso per ciascuno dei tredici controlli dei rapporti più il confronto tra modelli. Con la regola di
prima diciannove su ventidue falliscono. E la prova del worker che aveva dato l'allarme usa ora identificativi fissi che
contengono «450»: con la regola vecchia fallirebbe ogni volta, con quella nuova passa ogni volta.

Nessuna migrazione, nessun cambio ai dati inviati ai modelli né alle istruzioni. Il controllo è più giusto, e la prova
non dipende più dal caso.
