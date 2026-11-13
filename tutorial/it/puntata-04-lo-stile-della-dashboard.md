# Puntata 4 — Lo stile della dashboard

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'interfaccia ha l'aspetto dell'immagine di riferimento scelta dal proprietario: barra
laterale, intestazione con saluto e ora, schede semitrasparenti. Lo stile sta in pochi componenti riutilizzabili.

## Prompt ottimizzati

### Prompt 1 — Dare alla dashboard lo stile dell'immagine di riferimento

Origine: richiesta del proprietario ("lo stile della dashboard deve essere uguale all'immagine in allegato"),
ottimizzata con `docs/design/stile-dashboard.md`. Eseguito da un agente con il modello Opus 5.5.

```text
Dai all'interfaccia lo stile dell'immagine `docs/design/riferimento-dashboard.webp`.

Contesto: interfaccia Next.js con due pagine, accesso e pagina iniziale, oggi con uno stile minimo. Le regole
ricavate dall'immagine sono in `docs/design/stile-dashboard.md`: apri l'immagine e leggi il documento prima di
iniziare. Dell'immagine si copia lo stile, non i contenuti.

Cosa fare:
1. Definisci colori, raggi, spazi e caratteri come variabili condivise, e pochi componenti riutilizzabili: scheda,
   pulsante, etichetta, riga di elenco, stato vuoto.
2. Costruisci la struttura della dashboard: barra laterale con icone, intestazione con saluto e ora, griglia di
   schede, barra in basso.
3. Applica lo stile alla pagina di accesso e alla pagina iniziale. La pagina iniziale mostra solo dati veri; le
   schede delle parti non ancora costruite mostrano uno stato vuoto.
4. Aggiungi una pagina di anteprima dello stile, disponibile solo in sviluppo, che mostra tutti i componenti con
   dati di esempio marcati come dimostrativi.

Vincoli:
- Nessun dato inventato nelle pagine reali. Testi in italiano.
- Nessuna libreria di componenti. Il testo deve restare leggibile sullo sfondo scuro.
- Non cambiare la logica di accesso: l'interfaccia continua a chiedere all'API.
- Deve funzionare anche su schermi stretti.

Verifica: typecheck, build e test; poi confronta la pagina di anteprima con l'immagine e dimmi cosa differisce.

Risultato atteso: accostate, l'anteprima e l'immagine si riconoscono come la stessa interfaccia.
```

### Prompt 2 — Larghezza piena, barra laterale a sinistra, tutto più piccolo del 15%

Origine: richiesta del proprietario dopo aver usato le pagine ("lo stile deve essere a tutta larghezza, la barra
laterale deve stare a sinistra, ridimensiona tutto di un 15%"). Eseguito da un agente con il modello Opus 5.5.

```text
Ritocca la struttura della dashboard in tre punti, senza cambiare colori, componenti o funzioni.

Cosa cambiare:
1. Larghezza piena: il contenuto occupa tutta la larghezza della finestra, senza una colonna centrata con margini
   vuoti ai lati.
2. Barra laterale a sinistra: ancorata al bordo sinistro della finestra, per tutta l'altezza, ferma mentre il
   contenuto scorre.
3. Tutto più piccolo del 15%: caratteri, spazi, raggi, icone e schede ridotti in proporzione, intervenendo sulle
   variabili condivise e non pagina per pagina.

Vincoli:
- Il testo più piccolo resta leggibile: nessun testo sotto i 12 px e contrasto invariato.
- Su schermi molto larghi le righe di testo non diventano illeggibili: le schede si dispongono su più colonne.
- Su schermi stretti resta tutto utilizzabile, senza scorrimento orizzontale.
- La pagina di accesso resta una scheda centrata.

Verifica: typecheck, build e test; poi confronta prima e dopo sulla pagina di anteprima a 1440, 1100 e 380 px.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | L'interfaccia di prima accanto all'immagine scelta | Oggi cambiamo aspetto, non funzioni |
| 1:00–2:30 | L'immagine e il documento che ne ricava le regole | Un'immagine non basta: servono regole scritte |
| 2:30–4:30 | Il prompt | Copiare lo stile, non i contenuti; nessun dato inventato |
| 4:30–6:00 | Variabili e componenti condivisi | Lo stile sta in un posto solo |
| 6:00–7:30 | La pagina di anteprima accanto all'immagine | Come si verifica uno stile |
| 7:30–8:30 | La pagina iniziale vera, con le schede vuote | Uno stato vuoto è meglio di un numero finto |
| 8:30–9:30 | Le differenze dichiarate e il colore corretto | Un riferimento si può migliorare, se lo si dice |
| 9:30–10:00 | Riepilogo e anticipo della puntata 5 | Ora riempiamo le schede: clienti e CRM |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Abbiamo un accesso che funziona e una pagina iniziale spoglia. Il proprietario ha scelto un'immagine e ha
detto: la dashboard deve avere questo stile. Oggi lo applichiamo, senza cambiare una sola funzione.

**Dall'immagine alle regole (1:00–2:30)**

Un'immagine da sola è un riferimento ambiguo: ognuno ci vede cose diverse. Per questo, prima del prompt, l'immagine è
stata salvata nel repository e accanto c'è un documento che ne ricava le regole: i colori, i raggi degli angoli, la
struttura della pagina, i caratteri.

Il documento dice anche una cosa che l'immagine non può dire: cosa non copiare. L'immagine è di un'altra
applicazione, con lezioni, playlist e meteo. A noi interessa lo stile.

**Il prompt (2:30–4:30)**

Guarda i vincoli del prompt. Il primo: nessun dato inventato nelle pagine reali. È la tentazione più forte quando si
copia una dashboard: riempirla di numeri finti perché "sta meglio". In un gestionale un numero finto è un errore.

Il secondo: una pagina di anteprima, visibile solo in sviluppo, con dati di esempio dichiarati come dimostrativi.
Serve a confrontare il risultato con l'immagine senza sporcare le pagine vere.

**Lo stile in un posto solo (4:30–6:00)**

Ecco cosa ha costruito l'agente. I colori e le misure sono variabili condivise. I pezzi dell'interfaccia sono pochi
componenti: la scheda, il pulsante, l'etichetta, la riga di elenco, lo stato vuoto. La struttura è una sola: barra
laterale, intestazione, griglia, barra in basso.

Da oggi una pagina nuova non si disegna: si compone con questi pezzi.

**Il confronto (6:00–7:30)**

Ora la verifica. Apro la pagina di anteprima e la metto accanto all'immagine. Stessa barra laterale con la voce
attiva viola, stesso saluto su due righe con il nome colorato, stessa ora grande e leggera, stesse schede
semitrasparenti, stesso anello viola.

In alto c'è una fascia: "Dati dimostrativi". Tutto ciò che vedi qui è finto, ed è scritto.

**La pagina vera (7:30–8:30)**

Questa invece è la pagina iniziale reale. Il calendario mostra il mese vero, con oggi evidenziato. Le schede di
scadenze, fatture e clienti dicono onestamente che la sezione deve ancora arrivare. Sembra meno ricca
dell'anteprima, ed è giusto così: si riempirà con dati veri.

**Le differenze dichiarate (8:30–9:30)**

L'agente ha elencato ciò che differisce dall'immagine: mancano le montagne sullo sfondo, l'ora è su ventiquattro
ore, le icone della barra in basso sono lineari. Sono differenze piccole, e sapere che ci sono è più utile di un
"è uguale".

Una differenza è voluta. Il grigio delle scritte più piccole, copiato dall'immagine, si leggeva male sulle schede.
L'agente lo ha schiarito e lo ha segnalato, e la regola nel documento è stata aggiornata. Uguale al riferimento non
vuol dire copiarne anche i difetti.

**Dopo l'uso: tre ritocchi (aggiunta)**

Qualche puntata dopo, usando le pagine vere, il proprietario ha chiesto tre ritocchi: contenuto a tutta larghezza,
barra laterale attaccata al bordo sinistro, e tutto più piccolo del quindici per cento.

L'ultimo è quello interessante. Ridurre tutto del quindici per cento potrebbe voler dire ritoccare centinaia di
misure. Invece l'agente ha introdotto un solo valore, un fattore di scala, da cui dipendono caratteri, spazi, raggi
e icone. Domani il proprietario vuole il dieci per cento, o il venti? Si cambia un numero.

Ci sono però dei limiti che la scala non può superare: nessun testo sotto i dodici pixel, e sui telefoni i campi dei
moduli restano a sedici, altrimenti il telefono ingrandisce la pagina a ogni tocco. Un numero unico è comodo, ma la
leggibilità ha le sue soglie.

E c'è una conseguenza della larghezza piena: su uno schermo molto largo una riga di testo lunga quanto lo schermo
non si legge. Per questo i moduli hanno una larghezza massima, e le schede si dispongono su più colonne.

**Chiusura (9:30–10:00)**

Ricapitoliamo: uno stile, pochi componenti, una pagina per verificarlo e nessun dato inventato. Nella prossima
puntata cominciamo a riempire le schede con clienti, fornitori e trattative. A presto.
