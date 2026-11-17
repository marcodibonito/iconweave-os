# Puntata 25 — Rifiniture

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata i punti lasciati aperti dalle due puntate precedenti sono chiusi: il logo è vettoriale, nel
tema Blue le etichette di informazione si distinguono, le cinque icone dubbie hanno un'icona scelta, le illustrazioni
della Home seguono il tema e i quattro riquadri in cima alla Home stanno bene anche sul telefono.

## Prompt ottimizzati

### Prompt 1 — Logo vettoriale, etichette del Blue, cinque icone

Origine: richiesta del proprietario del 17/11/2026, in risposta ai punti aperti ("1. nel tema Blue cambia il colore
delle etichette informazione 2. il logo in svg è nella cartella public sotto svg 3. Sostituisci le icone indicate").
Il colore nuovo delle etichette e le cinque icone li ha scelti l'assistente, perché la richiesta non li indicava.
Eseguito da un agente con il modello Opus 5.5.

```text
Chiudi tre punti rimasti aperti nell'interfaccia.

1. Logo. Il proprietario ha messo il logo vettoriale in `public/SVG/logo.svg`. Usalo nella fascia al posto del PNG:
   un'immagine vettoriale è nitida a ogni densità, quindi può tornare larga quanto le voci del menu. Le proporzioni
   si leggono dal file, e una prova fallisce se quelle dichiarate non coincidono. Il nome della cartella è in
   maiuscolo: l'indirizzo deve rispettarlo, perché sul server le maiuscole contano. Il file si deve vedere anche senza
   sessione, come il PNG. Prima di usarlo controlla che dentro non ci siano script né riferimenti esterni.

2. Tema Blue. Le etichette «informazione» sono blu su un tema blu e si confondono con quelle d'accento. Nel solo tema
   Blue cambia i tre colori di «informazione» con un viola, lontano sia dal blu del tema sia dai colori degli altri
   stati. Il tema Green non cambia. I contrasti passano con le soglie di sempre.

3. Icone. Cinque icone erano «la più vicina»: sostituiscile con queste, verificando che esistano nel pacchetto
   installato. Note: foglietto adesivo. Agente di vendita: tesserino orizzontale. Contratti: pergamena con testo.
   F24: edificio pubblico. Cruscotto: colonne senza assi. Se un nome non esiste, scegli il più vicino e dimmelo.

Vincoli: nessuna libreria; le icone si scelgono solo nel loro file; nessun file del proprietario modificato; aggiorna
la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale, i colori scelti con i contrasti e i nomi delle icone.
```

### Prompt 2 — Le illustrazioni seguono il tema

Origine: richiesta del proprietario del 17/11/2026 ("le immagini png della sezione giornata sono state trasformate in
svg in modo da modificare il colore in base al tema"). I quattro file vettoriali li ha preparati il proprietario in
`public/SVG/`. Eseguito da un agente con il modello Opus 5.5.

```text
Le quattro illustrazioni della Home (scadenze, fatture, CRM, approvazioni) oggi sono immagini PNG verdi, uguali in
ogni tema. Il proprietario le ha rifatte in vettoriale: usale al posto dei PNG, con i colori del tema.

Contesto: ogni file ha pochi tracciati molto grandi e da due a cinque colori fissi: un verde scuro, un verde medio, un
verde chiaro, in un caso un color crema, e un rettangolo bianco di fondo. Un'immagine caricata come file esterno non
vede i colori della pagina: per seguire il tema il disegno deve stare dentro la pagina.

Cosa fare:
1. Il server legge i quattro file e li scrive nella pagina, sostituendo ogni colore fisso con il colore del tema che
   ha lo stesso ruolo: scuro → testo, medio → colore principale, chiaro → tinta. La corrispondenza è una tabella
   esplicita; un colore che non è in tabella fa fallire una prova, non passa in silenzio.
2. Il rettangolo bianco di fondo non serve: il disegno sta sopra la scheda. Controlla che sul riquadro pieno delle
   approvazioni il risultato resti leggibile.
3. Il contenuto dei file è un dato: prima di scriverlo nella pagina si controlla che contenga solo forme e colori,
   niente script, collegamenti o riferimenti esterni. Un file che non passa non viene scritto, e la pagina resta in
   piedi senza illustrazione.
4. Le illustrazioni restano decorative, nascoste ai lettori di schermo, con le misure di oggi.
5. I file sono grandi: leggili una volta sola, non a ogni richiesta, e dimmi quanto pesa la Home prima e dopo.
6. La scheda Tema non dice più che le illustrazioni non cambiano.

Vincoli: nessuna libreria; nessun file del proprietario modificato; nessun colore fisso nel codice; i PNG non si
cancellano.

Verifica: typecheck, build e prove. Riferisci l'esito reale, la tabella dei colori e i pesi misurati.
```

### Prompt 3 — I quattro riquadri sul telefono

Origine: richiesta del proprietario del 17/11/2026 ("correggi i 4 blocchi in alto a destra in Giornata per la
visualizzazione mobile"); i difetti li ha misurati l'assistente nel browser a 375 px. Eseguito da un agente con il
modello Opus 5.5.

```text
Sul telefono i quattro riquadri in cima alla Home (Nuovo, Scadenze, Fatture, CRM) sono disposti male.

Che cosa si vede a 375 px di larghezza: la griglia due per due è spinta a destra e lascia vuoto un terzo dello
schermo a sinistra; ogni riquadro è largo 127 px; l'illustrazione si sovrappone al titolo («Scadenze» finisce sotto
il disegno); il testo sotto viene troncato con i puntini. Lo stesso spazio vuoto c'è fino a circa 760 px.

Cosa fare:
1. Sotto la larghezza in cui la fascia diventa la barra in basso, la griglia occupa tutta la larghezza del contenuto:
   due colonne uguali, allineate ai margini delle schede sotto.
2. In ogni riquadro il disegno sta sopra e il testo sotto, senza sovrapporsi: titolo intero, riga dei numeri intera
   su una o due righe, niente puntini.
3. I riquadri non devono più essere quadrati per forza: l'altezza segue il contenuto, uguale nella stessa riga.
4. Il riquadro «Nuovo» resta il primo, e il suo menu si apre dentro lo schermo.
5. Bersagli comodi per il dito, nessuno scorrimento orizzontale a 320 e a 375 px.
6. Sopra quella larghezza non cambia nulla.

Vincoli: solo stile, e il componente solo se serve; nessun colore nuovo; aggiorna la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 4 — Il pixel in più a 320 px

Origine: difetto segnalato dall'assistente dopo la prova dei riquadri («uno sbordo di un pixel») e richiesta del
proprietario del 17/11/2026 ("Sì, cercalo e correggilo"). La causa l'ha cercata l'assistente nel browser prima di
scrivere il prompt. Aggiunto dopo la scrittura della puntata: non è nella scaletta. Eseguito da un agente con il
modello Opus 5.5.

```text
A 320 px di larghezza la pagina è larga 321 px e si può trascinare di lato. Trova la causa e correggila.

Che cosa ho misurato sulla pagina di anteprima: a sbordare sono i moduli. Il riquadro dei campi, la griglia del
modulo e tutti i campi dentro partono a 29 px dal bordo e arrivano a 321, cioè sono larghi 292 px in uno spazio di
262. A 340 px il difetto non c'è: è una larghezza minima che su schermi stretti non entra.

Cosa fare:
1. Trova quale regola impone quella larghezza minima (la griglia dei campi, il riquadro del gruppo, o entrambi) e
   falla cedere quando lo spazio è minore: i campi si restringono con la scheda, mai oltre.
2. Vale per tutti i moduli dell'interfaccia, non solo per l'anteprima: cerca le altre griglie con una larghezza
   minima fissa e applica lo stesso criterio.
3. Sopra la larghezza in cui il minimo già entrava non cambia nulla.
4. Una prova impedisce che una griglia torni ad avere un minimo fisso che non cede.

Vincoli: solo stile e prove.

Verifica: typecheck, build e prove. Riferisci l'esito reale e le regole cambiate.
```

### Prompt 5 — Anche l'accesso segue il tema e ha il logo nuovo

Origine: richiesta del proprietario del 17/11/2026 ("Anche il login deve rispettare il tema ed il nuovo logo"). Il
modo di ricordare il tema prima dell'accesso lo ha scelto l'assistente. Aggiunto dopo la scrittura della puntata: non
è nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
La pagina di accesso oggi è sempre verde e ha un logo provvisorio fatto di puntini. Deve seguire il tema e usare il
logo vero.

Il problema: il tema è una preferenza dell'utente, salvata nel database. Sulla pagina di accesso l'utente non c'è
ancora, quindi il server non sa quale tema usare.

Decisione: il browser ricorda l'ultimo tema usato in un cookie. Non è un segreto e non identifica nessuno: contiene
solo il nome del tema e, per il personalizzato, i colori. Si scrive quando l'accesso riesce e quando il tema viene
salvato; l'uscita non lo cancella. La pagina di accesso lo legge e lo applica. Senza cookie, verde.

Cosa fare:
1. Il cookie è un dato che arriva dal browser: prima di usarlo passa lo stesso controllo dei colori che vale per il
   database. Un nome di tema sconosciuto, un colore che non è `#rrggbb`, un cookie troppo lungo o rovinato ⇒ verde,
   senza errori.
2. La pagina di accesso, in tutti e due i passi, arriva dal server già con i colori giusti, senza lampo.
3. Il logo provvisorio lascia il posto al logo vettoriale. Il logo è bianco: sulla scheda chiara non si vedrebbe,
   quindi sta su un riquadro del colore principale, con il contrasto misurato per Green e Blue.
4. Lo sfondo della pagina di accesso ha un colore suo, già tra quelli del tema: controlla che nel Blue sia blu.
5. La scheda Tema spiega in una riga che la pagina di accesso usa l'ultimo tema scelto su quel browser.

Vincoli: nessuna modifica all'API né al database; nessuna libreria; nessun dato dell'utente nel cookie.

Verifica: typecheck, build e prove, comprese quelle con cookie ostili. Riferisci l'esito reale e ciò che non hai
potuto provare.
```

### Prompt 6 — Il logo nella fascia e i giorni del calendario stretto

Origine: due difetti emersi durante il lavoro sull'accesso e sullo sbordo, e richiesta del proprietario del
17/11/2026 ("correggi le due cose emerse"). Il modo di correggerli lo ha scelto l'assistente. Aggiunto dopo la
scrittura della puntata: non è nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Correggi due difetti misurati.

1. Logo nella fascia laterale. Il logo è bianco e sta sul verde principale della fascia: nel tema Green il contrasto
   è 2,85 contro un minimo di 3 per un segno grafico. Sulla pagina di accesso lo stesso logo sta già su un riquadro
   arrotondato del verde scuro del tema, dove arriva a 5,38. Usa lo stesso riquadro anche nella fascia: un solo
   componente e una sola regola per i due posti. Il logo non cambia; il riquadro segue il tema.

2. Calendario del mese sugli schermi stretti. Il cerchio del giorno ha una larghezza minima che, tra 320 e 360 px,
   supera la cella: sborda di qualche pixel in quella accanto. Sette colonne da 40 px non entrano in uno schermo da
   320, quindi la regola dei 40 px qui non si può rispettare in larghezza. Il cerchio non supera mai la cella;
   l'area toccabile è tutta la cella, alta almeno 40 px. Scrivi l'eccezione nella descrizione dello stile, con le
   misure.

Vincoli: solo stile, il componente del logo e le prove; nessun colore nuovo.

Verifica: typecheck, build e prove. Riferisci l'esito reale e le misure.
```

### Prompt 7 — Nella fascia il logo senza sfondo

Origine: richiesta del proprietario del 17/11/2026, dopo aver visto il riquadro scuro ("nella slidebar il logo non
deve avere sfondo, e al passaggio del mouse cambia solo il puntatore del mouse"). Aggiunto dopo la scrittura della
puntata: non è nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Nella fascia laterale il logo torna senza sfondo: il proprietario ha visto il riquadro scuro e non lo vuole.

Cosa fare:
1. Nella fascia il logo sta direttamente sul verde, senza riquadro, largo quanto le voci del menu come prima.
2. Al passaggio del puntatore non cambia nulla nell'aspetto: cambia solo il cursore, che diventa la mano. Il fuoco
   da tastiera resta visibile.
3. Sulla pagina di accesso il riquadro scuro resta: lì il logo starebbe su una scheda bianca e non si vedrebbe.
4. Il contrasto del logo sul verde principale nel tema Green è 2,85, sotto il minimo di 3. È una scelta del
   proprietario: la prova della tavolozza la registra come eccezione dichiarata, con il valore, invece di tacerla, e
   continua a pretendere il minimo sulla pagina di accesso.

Vincoli: solo stile, componente del logo e prove; aggiorna la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 8 — Due caratteri: uno per i titoli, uno per il testo

Origine: richiesta del proprietario del 17/11/2026 ("cambia i font: per i titoli e le intestazioni utilizza Barlow
Condensed 400, per il testo utilizza Quicksand 400"), corretta poco dopo: "non utilizzare Barlow Condensed 400 ma
500". Il prompt qui sotto riporta il peso definitivo. Aggiunto dopo la scrittura della puntata: non è nella scaletta.
Eseguito da un agente con il modello Opus 5.5.

```text
Cambia i caratteri dell'interfaccia: titoli e intestazioni in Barlow Condensed, peso 500; tutto il resto in
Quicksand, peso 400.

Contesto: oggi c'è un solo carattere, caricato dal progetto stesso e non dalla rete al momento della visita, e una
sola variabile che lo nomina. I pesi forti (600, 700, 800) sono usati in molti punti per dare gerarchia.

Cosa fare:
1. Carica i due caratteri nello stesso modo di quello attuale: serviti dall'applicazione, nessuna richiesta a siti
   esterni quando si apre la pagina, con i caratteri italiani e il simbolo dell'euro.
2. Due variabili: una per i titoli, una per il testo. Che cosa è un titolo lo dice un elenco esplicito: i titoli
   di pagina e di scheda, le intestazioni delle sezioni, il saluto della Home, i numeri grandi dei riquadri. Tutto il
   resto è testo.
3. Titoli sempre a peso 500. Un carattere stretto, a parità di corpo, sembra più piccolo: regola i corpi dei titoli
   perché restino leggibili e gerarchici, e dimmi che cosa hai cambiato.
4. Testo a peso 400 di base. Dove oggi un peso forte serve a distinguere (pulsanti, etichette, voce attiva, importi),
   resta un peso vero del nuovo carattere, mai un grassetto simulato dal browser: carica solo i pesi che servono.
5. I numeri in colonna devono restare allineati: controlla che il nuovo carattere abbia le cifre a larghezza fissa
   dove oggi sono richieste, altrimenti dimmelo.
6. Il codice e i valori tecnici restano nel carattere a spaziatura fissa.

Vincoli: nessuna libreria; nessun cambio di colori o disposizione oltre a ciò che i caratteri impongono; aggiorna la
descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale, l'elenco dei titoli, i pesi caricati e i corpi cambiati.
```

### Prompt 9 — I caratteri più grandi del 10%

Origine: richiesta del proprietario del 17/11/2026 ("ingrandisci i font di un 10%"). La scelta di ingrandire solo i
caratteri, e non tutta l'interfaccia, segue le parole della richiesta. Aggiunto dopo la scrittura della puntata: non è
nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Ingrandisci del 10% tutti i caratteri dell'interfaccia, titoli e testo, senza ingrandire il resto.

Contesto: le misure sono quasi tutte in rem e un fattore di scala unico regola l'intera interfaccia. Cambiare quel
fattore ingrandirebbe anche spazi, riquadri e icone: non è ciò che è stato chiesto.

Cosa fare:
1. Un solo moltiplicatore dei caratteri, con il suo nome, che vale 1,1. Ogni dimensione di carattere del foglio di
   stile passa da lì, così la prossima volta si cambia un numero.
2. Spazi, riquadri, icone e bersagli restano come sono.
3. Dove un testo più grande non entra più nel suo contenitore (pulsanti, pillole, riquadri in alto, schede di
   navigazione, tabelle strette), il contenitore cede o il testo va a capo: niente testo tagliato o sovrapposto.
4. La soglia minima di leggibilità dei testi piccoli non scende.
5. Una prova fallisce se una dimensione di carattere non passa dal moltiplicatore.

Vincoli: solo stile e prove; nessun cambio di colori.

Verifica: typecheck, build e prove. Riferisci l'esito reale e i punti in cui hai dovuto adattare un contenitore.
```

### Prompt 10 — Il testo più piccolo a 13 px

Origine: richiesta del proprietario del 17/11/2026 ("il testo da 12 px aumentalo a 13px"), dopo aver saputo che i
testi piccoli erano fermi alla soglia minima. Aggiunto dopo la scrittura della puntata: non è nella scaletta. Eseguito
da un agente con il modello Opus 5.5.

```text
Alza da 12 a 13 px la soglia minima dei testi: nessun testo dell'interfaccia deve stare sotto i 13 px.

Contesto: la soglia è un numero solo. I testi più piccoli (etichette, note, conteggi sulle icone) ci stanno
appoggiati, quindi cresceranno tutti insieme di un pixel.

Cosa fare:
1. Cambia la soglia in un punto solo e aggiorna le prove che la controllano.
2. I testi appoggiati alla soglia stanno in contenitori stretti: conteggi sulle icone, pillole, intestazioni di
   tabella, giorni dei calendari, fascia dei mesi. Verifica con i numeri che entrino ancora e adatta solo dove serve.
3. Niente altro cambia.

Verifica: typecheck, build e prove. Riferisci l'esito reale e gli adattamenti.
```

### Prompt 11 — I quattro riquadri della Home più larghi

Origine: richiesta del proprietario del 17/11/2026 ("i blocchi in alto a destra in giornata falli più larghi"). Il modo
di allargarli, cioè occupare lo spazio vuoto accanto al saluto senza cambiare l'altezza, lo ha scelto l'assistente.
Aggiunto dopo la scrittura della puntata: non è nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Allarga i quattro riquadri in alto a destra della Home (Nuovo, Scadenze, Fatture, CRM) sugli schermi larghi.

Contesto: da 1280 px in su i riquadri sono quadrati di lato fisso, spinti a destra; il saluto sta a sinistra e tra i
due resta uno spazio vuoto (circa 180 px a 1440 px). Sotto i 1280 px hanno già una riga loro a tutta larghezza.

Cosa fare:
1. Da 1280 px in su i riquadri occupano lo spazio a destra del saluto: il saluto tiene la larghezza del suo testo, i
   quattro riquadri si dividono il resto in parti uguali, mai più stretti di oggi. L'altezza resta quella di oggi:
   diventano rettangoli più larghi che alti.
2. Il disegno resta centrato e della misura di oggi; il testo usa la larghezza in più (meno troncamenti).
3. Sotto i 1280 px non cambia nulla.
4. Aggiorna le prove dello stile dei riquadri e la descrizione nel documento dello stile.

Verifica: typecheck, build e prove; misure a 1280, 1440 e 1920 px. Riferisci l'esito reale.
```

### Prompt 12 — Una prova che falliva a caso

Origine: attività ricavata dalla CI del 17/11/2026: la pull request 41, che toccava solo documenti, è fallita su una
prova del worker. Il prompt lo ha scritto l'assistente. Aggiunto dopo la scrittura della puntata: non è nella
scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Correggi la prova del worker che fallisce a caso: «con il permesso d'invio: il consenso dato dalla dashboard accoda il
lavoro e il worker invia una volta» (apps/worker/src/mail/send.db.test.ts).

Contesto: la CI ha ricevuto 'EXECUTING' invece di 'COMPLETED'. L'attesa della prova si ferma appena la riga del
registro non è più 'PENDING' o 'IN_PROGRESS'; ma 'IN_PROGRESS' non è uno stato del registro, mentre 'EXECUTING' lo è.
Se la prova legge la riga mentre l'invio è in corso, smette di aspettare troppo presto.

Cosa fare:
1. Fai aspettare la prova finché la riga non arriva a uno stato finale, preso dal tipo degli stati del registro e non
   scritto a mano dove si può.
2. Cerca nelle altre prove su database attese dello stesso tipo e correggi quelle con lo stesso difetto.
3. Non cambiare il codice applicativo: il difetto è nella prova.

Verifica: typecheck, prove e prove su PostgreSQL; la prova corretta più volte di fila. Riferisci l'esito reale.
```

### Prompt 13 — Via le immagini che nessuno usa più

Origine: richiesta del proprietario del 17/11/2026 («Sì, toglili», in risposta alla proposta di togliere i PNG non
usati). Aggiunto dopo la scrittura della puntata: non è nella scaletta. Eseguito da un agente con il modello Opus 5.5.

```text
Togli dal repository le sette immagini PNG che l'interfaccia non usa più: apps/web/public/logo.png, logo_new.png,
logo_round.png e i quattro file di apps/web/public/illustrazioni/ (approvazioni, crm, fatture, scadenze). Il logo è
ormai public/SVG/logo.svg e le illustrazioni sono gli SVG serviti da /illustrazioni-tema.

Cosa fare:
1. Controlla che nessun file del codice, delle prove o dei documenti vivi li usi ancora.
2. Il proxy lascia passare senza sessione la cartella illustrazioni/ solo per quei PNG: togli l'eccezione, aggiorna il
   commento e la prova del proxy, che deve dire che quella cartella ora passa dall'accesso come ogni altro indirizzo.
3. Aggiorna CLAUDE.md e docs/design/stile-dashboard.md, che dicono che i PNG restano. Non riscrivere le voci storiche
   di docs/DECISIONI.md.
4. Non toccare gli SVG di public/SVG/ né altri file del proprietario.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:40 | Titolo, l'elenco dei punti aperti a fine puntata 24 | Un elenco di cose aperte è un elenco di lavoro |
| 0:40–2:10 | Prompt 1: il logo vettoriale, la cartella in maiuscolo, la prova sul contenuto | Anche un'immagine è un file da leggere prima di usarlo |
| 2:10–3:20 | Il viola delle etichette nel Blue, le cinque icone | Dove la richiesta non dice, l'assistente sceglie e lo dichiara |
| 3:20–5:00 | Prompt 2: i quattro disegni vettoriali, la tabella dei colori | Un file esterno non vede i colori della pagina |
| 5:00–6:40 | La prima versione: 1,4 MB di pagina; il lavoro rimandato indietro | Le prove erano verdi: il peso l'ha detto una misura |
| 6:40–7:40 | La seconda versione: file in cache, 201 KB, i colori che cambiano | Il disegno si scarica una volta, il colore arriva dal tema |
| 7:40–9:00 | Prompt 3: i riquadri a 375 px, prima e dopo; la correzione estesa al tablet | Prima si misura il difetto, poi si scrive il prompt |
| 9:00–10:00 | Cosa non è stato provato, cosa resta | Si scrive con quale browser si è guardato |

## Testo completo

**Apertura (0:00–0:40)**

Ciao, bentornato. Le ultime due puntate si sono chiuse con un elenco di cose aperte: il logo sgranato, due blu che si
confondono, cinque icone scelte «alla più vicina», le illustrazioni che restano verdi con il tema blu. Oggi lo
chiudiamo, e in mezzo c'è una consegna che ho fatto rifare.

**Il logo (0:40–2:10)**

Metto il logo vettoriale in una cartella e lo dico in una riga. L'assistente, prima di usarlo, lo apre e lo legge:
solo tracciati e tre colori, nessuno script. Poi lo fa controllare a una prova, così vale anche per il prossimo file.

E nota una cosa che sul mio Mac non si vede: la cartella l'ho chiamata in maiuscolo. Sul Mac maiuscole e minuscole
sono uguali; sul server no. L'indirizzo usa la grafia esatta, e una prova la confronta con i nomi veri su disco.

**Il viola e le icone (2:10–3:20)**

Due richieste le avevo scritte in fretta: cambia il colore delle etichette, sostituisci le icone. Con quale colore?
Con quali icone? Non l'avevo detto. L'assistente sceglie: un viola, lontano dal blu del tema e dai colori degli altri
stati, e cinque icone con il nome verificato nel pacchetto. Me lo dice chiaramente: questo l'ho scelto io, si cambia
in un minuto.

**I disegni e il tema (3:20–5:00)**

Poi le illustrazioni. Le ho rifatte in vettoriale apposta, perché cambino colore con il tema. Qui c'è un fatto
tecnico da capire: un'immagine caricata come file non vede i colori della pagina. Per colorarla dal tema, il disegno
deve entrare in rapporto con la pagina.

Il prompt chiede una tabella esplicita: il verde scuro diventa il colore dei testi, il verde medio il colore
principale, il verde chiaro la tinta. Un colore che non è in tabella fa fallire una prova. E i file, anche se sono
miei, sono dati: si controllano prima di scriverli.

**Un megabyte e mezzo (5:00–6:40)**

L'agente consegna. Prove verdi, e nel browser i disegni hanno i colori giusti. Poteva finire qui.

L'assistente misura la pagina vera: un megabyte e quattrocento kilobyte, a ogni apertura della Home. I tracciati
erano scritti dentro la pagina, due volte, e il browser non poteva tenerli in cache. Con le vecchie immagini erano
meno di cinquecento kilobyte, scaricati una volta sola.

Nessuna prova lo diceva. Il lavoro torna indietro con il numero.

**In cache (6:40–7:40)**

Seconda versione. I quattro disegni diventano file generati alla compilazione, con un'impronta nel nome e una cache
lunga. La pagina contiene solo un riferimento di duecento caratteri. Il colore arriva lo stesso dal tema, perché le
variabili si ereditano dentro quel riferimento.

La pagina scende a duecento kilobyte. Cambio a mano tre variabili con i valori del blu, e i disegni diventano blu.

**Il telefono (7:40–9:00)**

Ultima richiesta: sul telefono i quattro riquadri in alto sono messi male. Prima di scrivere il prompt l'assistente
apre il browser a trecentosettantacinque pixel e misura. Griglia spinta a destra, un terzo dello schermo vuoto, il
titolo sotto il disegno, il testo tagliato con i puntini.

Il prompt contiene quelle misure. L'agente corregge, e trova che lo stesso difetto c'era fino al tablet: lo sistema
e lo dichiara. Dopo, ogni riquadro passa da centoventisette a centosessantanove pixel, e il testo si legge intero.

**Chiusura (9:00–10:00)**

Cosa non è stato provato, perché va detto. I disegni li abbiamo visti in un solo browser: su Safari e Firefox il
meccanismo dovrebbe reggere, ma nessuno l'ha guardato. E tutto è stato visto sulla pagina di anteprima, non sulla
Home dopo l'accesso.

Nel repository restano immagini che nessuna pagina usa più. E c'è un file di istruzioni vecchio che ho chiesto di
aggiungere e, poco dopo, di togliere: l'assistente mi aveva fatto notare che raccontava un programma che non
esiste più. Ci vediamo alla prossima.
