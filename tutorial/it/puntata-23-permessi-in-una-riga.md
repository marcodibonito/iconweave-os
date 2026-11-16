# Puntata 23 — Permessi in una riga

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la pagina «Agenti e permessi» si legge in una schermata, e la fascia laterale ha la forma
definitiva: dritta e a tutta altezza, con il logo in alto, il menu al centro, le impostazioni in fondo, le icone di
Lucide e una barra scura che segna la voce attiva.

## Prompt ottimizzati

### Prompt 1 — Ogni permesso si apre e si chiude

Origine: richiesta del proprietario del 16/11/2026 ("in impostazione in Agenti e permessi fai in modo che ogni permesso
sia collapsible per recuperare spazio verticale"). Eseguito da un agente con il modello Opus 5.5.

```text
Nella pagina «Agenti e permessi» ogni permesso deve potersi aprire e chiudere, per recuperare spazio in verticale.

Contesto: oggi ogni permesso è un riquadro sempre aperto con sette righe di dettaglio e i suoi pulsanti. Con più di
dieci permessi concessi la pagina è lunga molte schermate e per trovare un permesso bisogna scorrerla tutta.

Cosa fare:
1. Ogni permesso diventa una sezione comprimibile, chiusa all'apertura della pagina. Usa l'elemento nativo del browser,
   senza JavaScript: funziona con la tastiera e con i lettori di schermo senza altro lavoro.
2. La riga chiusa deve bastare a decidere se aprire: nome dell'operazione, livello massimo, risorse ammesse in breve e
   stato (in vigore, sospeso, scaduto). Uno stato che non è «in vigore» si deve vedere senza aprire.
3. Aperto, il permesso mostra esattamente ciò che mostra oggi: gli stessi dati e gli stessi pulsanti (sospendi,
   riattiva, revoca), con le stesse conferme.
4. Lo stesso componente serve anche i permessi di agenti non registrati.
5. Su uno schermo stretto la riga chiusa va a capo in modo ordinato, senza scorrimento orizzontale.

Vincoli: nessuna modifica all'API, al Governor o alla policy; nessun dato nuovo né ricalcolato; nessuna libreria; solo
i colori già definiti; nessun contorno sulle superfici, come nel resto dell'interfaccia; testi in italiano.

Verifica: typecheck, build e prove, con una prova del componente chiuso e aperto; poi nel browser su porte libere con un
database usa e getta, a larghezza piena e da telefono. Riferisci l'esito reale e ciò che non hai potuto provare.
```

### Prompt 2 — La fascia laterale dritta e a tutta altezza

Origine: richiesta del proprietario del 16/11/2026 ("ora voglio che modifichi la sliderbar laterale, senza il webkit
filter e full height"). Il «webkit filter» è la maschera (`-webkit-mask`) che disegna le due estremità curve della
fascia. Eseguito da un agente con il modello Opus 5.5.

```text
Semplifica la fascia laterale verde: niente più estremità curve, e alta quanto la finestra.

Contesto: oggi la fascia è un blocco verde a metà altezza, con due «cappelli» curvi sopra e sotto ottenuti con una
maschera SVG. Il proprietario la vuole senza maschera e a tutta altezza.

Cosa fare:
1. Togli le due curve e la maschera: la fascia è un rettangolo verde pieno, attaccato al bordo sinistro, dall'alto al
   basso della finestra, e resta ferma mentre la pagina scorre.
2. Le icone del gruppo attivo restano una colonna centrata in verticale nella fascia; voce attiva, conteggi e bersagli
   non cambiano. Se le icone non stanno in altezza (finestra bassa), la colonna scorre dentro la fascia, senza tagli.
3. Sul telefono non cambia nulla: la fascia resta la barra in basso.
4. Elimina le variabili e le regole che servivano solo alle curve, e aggiorna la descrizione dello stile.

Vincoli: solo foglio di stile e documenti dello stile; nessun colore nuovo; nessuna modifica ai componenti se non
serve; la larghezza della fascia e la posizione del contenuto restano quelle di oggi.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 3 — Il logo in cima alla fascia, il menu subito sotto

Origine: richiesta del proprietario del 16/11/2026 ("in public c'è il file logo.png usalo come logo nella slidebar. il
menu deve essere allineato verticalmente top. Prima il logo e poi il menu"). Eseguito da un agente con il modello
Opus 5.5.

```text
Metti il logo in cima alla fascia laterale e allinea il menu in alto, subito sotto.

Contesto: la fascia è un rettangolo verde a tutta altezza con le icone del gruppo attivo centrate in verticale. Il
proprietario ha messo il logo in `apps/web/public/logo.png` (60 × 54 pixel, fondo trasparente).

Cosa fare:
1. In cima alla fascia il logo, che porta alla Home. Ha un testo alternativo con il nome del prodotto e non è una voce
   del menu: i lettori di schermo lo incontrano prima dell'elenco delle sezioni.
2. Sotto il logo, il menu: allineato in alto, non più centrato. Voce attiva, conteggi e bersagli non cambiano.
3. Il logo non si deforma: mantiene le sue proporzioni e non supera la sua dimensione naturale.
4. Finestra bassa: logo e menu scorrono insieme dentro la fascia, senza tagli.
5. Sul telefono la fascia è la barra in basso: lì il logo non compare.

Vincoli: nessuna libreria; nessun colore nuovo; nessun file d'immagine modificato o rigenerato; aggiorna la
descrizione dello stile e aggiungi una prova che il logo c'è, ha il testo alternativo e porta alla Home.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 4 — Le icone di Lucide

Origine: richiesta del proprietario del 16/11/2026 ("per le icone utilizza lucide icon"). È la prima libreria
dell'interfaccia: finora le icone erano disegnate a mano in un solo file. Eseguito da un agente con il modello Opus 5.5.

```text
Sostituisci le icone disegnate a mano con quelle di Lucide, in tutta l'interfaccia.

Contesto: tutte le icone stanno in un solo file, `components/icons.tsx`: SVG scritti a mano, ognuno esportato con un
nome (HomeIcon, CalendarIcon…) e usato dalle pagine. Hanno una misura in pixel del riferimento convertita in rem, sono
decorative e nascoste ai lettori di schermo.

Cosa fare:
1. Aggiungi il pacchetto ufficiale di Lucide per React all'interfaccia, in una versione che passi i controlli di pnpm
   senza aggirarli.
2. Il file delle icone resta l'unico punto in cui si scelgono: stessi nomi esportati e stesse proprietà, ma ogni icona
   è quella di Lucide che ha lo stesso significato. Le pagine non cambiano e non importano mai Lucide direttamente.
3. Misura in rem, spessore del tratto, colore ereditato dal testo e icone nascoste ai lettori di schermo restano come
   oggi.
4. Se per un'icona Lucide non ha un equivalente chiaro, scegli la più vicina e dimmelo: niente icone inventate.
5. Importa le icone una per una, così nel pacchetto del browser finiscono solo quelle usate.
6. Una prova fallisce se una pagina importa Lucide fuori dal file delle icone.

Vincoli: nessun'altra libreria; nessun cambio di colori o di disposizione; aggiorna la descrizione dello stile e la
regola «nessuna libreria UI», che da oggi ha questa eccezione decisa dal proprietario.

Verifica: typecheck, build e prove. Riferisci l'esito reale, l'elenco delle corrispondenze e la dimensione del
pacchetto del browser prima e dopo.
```

### Prompt 5 — La fascia chiara, come nel riferimento

Origine: richiesta del proprietario del 16/11/2026, con un'immagine di riferimento
(`docs/design/riferimento-fascia-laterale.webp`: "tenendo conto solo della slidebar menu di sinistra, adattalo alla
nostra slidebar"). Dell'immagine conta solo la barra di sinistra. Eseguito da un agente con il modello Opus 5.5.

```text
Adatta la fascia laterale alla barra di sinistra dell'immagine di riferimento. Il resto dell'immagine non conta.

Che cosa si vede nel riferimento: una barra bianca e stretta, a tutta altezza, staccata dal contenuto solo dal colore;
il logo in cima; le icone grigie, sottili, senza riquadro; la voce attiva colorata, con una lineetta verticale sul
bordo sinistro della barra; in fondo due comandi di servizio.

Cosa fare:
1. La fascia passa dal verde al bianco delle schede. Nessun contorno e nessuna ombra marcata: la stacca dal pannello
   il colore.
2. Le icone del menu diventano grigie, senza riquadro. La voce attiva ha l'icona verde e una lineetta verticale verde
   sul bordo sinistro della fascia, alla sua altezza; non ha più il quadrato bianco. Passandoci sopra, la voce si
   scurisce.
3. Restano come sono: il logo in cima con il menu subito sotto (decisione di oggi, anche se nel riferimento il menu è
   più in basso), i conteggi accanto alle icone, la larghezza della fascia, lo scorrimento nelle finestre basse.
4. Sul telefono la barra in basso segue lo stesso stile: bianca, icone grigie, voce attiva verde con la lineetta sul
   bordo superiore.
5. I colori sono quelli già definiti; ogni coppia nuova di colori (icona grigia su bianco, icona attiva su bianco,
   fuoco da tastiera) rispetta i contrasti e ha la sua riga nella prova della tavolozza.
6. Non spostare nella fascia i comandi dell'intestazione (campanella, impostazioni, esci): se ne parla a parte.

Vincoli: solo stile e documenti dello stile; nessun colore fuori dalle variabili; nessuna libreria.

Verifica: typecheck, build e prove. Riferisci l'esito reale e i contrasti misurati.
```

### Prompt 6 — Di nuovo verde, menu al centro, impostazioni in fondo

Origine: richiesta del proprietario del 16/11/2026, dopo aver visto la fascia bianca ("il background fallo sempre nel
colore principale come nella versione precedente, inoltre solo il menu allinealo verticalmente al centro (logo in
alto) e sposta le impostazioni sulla slidebar allineato in basso"). Eseguito da un agente con il modello Opus 5.5.

```text
Tre correzioni alla fascia laterale, dopo averla vista bianca.

1. Il fondo torna il verde di base, con i colori della versione precedente: icone scure sul verde, voce attiva nel
   quadrato bianco arrotondato, passaggio del puntatore sul verde più chiaro. Via la lineetta e gli alias di colore
   nati per la fascia bianca. Anche la barra del telefono torna verde.
2. La fascia ha tre zone: il logo in alto, il menu del gruppo attivo centrato in verticale nello spazio che resta, le
   impostazioni in basso.
3. Le impostazioni lasciano l'intestazione e vanno in fondo alla fascia: stessa icona, stesso numero delle azioni da
   chiarire, stesso aspetto delle voci del menu, attiva quando si è in una pagina delle impostazioni. Non fanno parte
   dell'elenco delle sezioni del gruppo.
4. Finestra bassa: le tre zone scorrono insieme, senza sovrapporsi e senza tagli.
5. Telefono: nella barra in basso non c'è posto per un'altra voce; lì le impostazioni restano nell'intestazione.

Vincoli: nessun colore nuovo; la prova della tavolozza torna a controllare le coppie sul verde; aggiorna la
descrizione dello stile e le prove che cercavano le impostazioni nell'intestazione.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 7 — La voce attiva: una barra, non un riquadro

Origine: richiesta del proprietario del 16/11/2026 ("invece del riquadro bianco per visualizzare la funzione
selezionata, sostituisci con una barra verticale (come bordo left) con un verde più scuro (come lo sfondo del pulsante
+ nuovo lead)"). Eseguito da un agente con il modello Opus 5.5.

```text
Nella fascia laterale la voce selezionata non ha più il riquadro bianco: la segna una barra verticale sul bordo
sinistro della fascia.

Cosa fare:
1. Togli dalla voce attiva il fondo bianco e l'ombra: l'icona resta del colore delle altre.
2. Aggiungi una barra verticale sul bordo sinistro della fascia, all'altezza della voce attiva, del verde scuro del
   pulsante «Nuovo lead». Alta quanto la voce, arrotondata dal lato interno.
3. Vale per le voci del menu e per le impostazioni in fondo.
4. Sul telefono la barra sta sul bordo superiore della barra in basso, sopra la voce attiva, senza uscire dagli angoli
   arrotondati.
5. Nelle finestre basse, dove la fascia scorre, la barra non deve essere tagliata.
6. La voce attiva resta riconoscibile senza il colore: la barra è una forma, e il contrasto tra il verde scuro e il
   verde della fascia va misurato nella prova della tavolozza.

Vincoli: solo stile; nessun colore nuovo; aggiorna la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale e il contrasto misurato.
```

### Prompt 8 — Il tratto delle icone a 1,9

Origine: richiesta del proprietario del 16/11/2026 ("le icone imposta lo stroke a 1.9"). Eseguito da un agente con il
modello Opus 5.5.

```text
Porta lo spessore del tratto di tutte le icone da 1,6 a 1,9.

Contesto: le icone sono quelle di Lucide, scelte in un solo file, con un adattatore che fissa misura, colore e
spessore del tratto. Lo spessore è un numero solo, in quel file.

Cosa fare:
1. Cambia quel numero, in un punto solo, con un nome che dica che cos'è.
2. Aggiorna la prova che controlla lo spessore e la descrizione dello stile.
3. Non toccare le due icone del foglio di stile (spunta e freccia dei menu), che hanno un tratto loro.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

### Prompt 9 — Il logo alla sua misura

Origine: il proprietario ha sostituito il file del logo con uno più piccolo (41 × 31) e ha accettato la correzione
proposta in revisione ("Sì, sistemala", 16/11/2026). Aggiunto dopo la scrittura della puntata: non è nella scaletta.
Eseguito da un agente con il modello Opus 5.5.

```text
Il file del logo è cambiato: ora misura 41 × 31 pixel, ma la fascia lo dichiara 60 × 54 e lo mostra più largo del
file, quindi ingrandito e sgranato.

Cosa fare:
1. Le misure dichiarate sono quelle vere del file.
2. Il logo non viene mai mostrato più grande della sua misura naturale; resta centrato nella fascia e porta alla Home.
3. Una prova legge le misure dal file e fallisce se quelle dichiarate non coincidono: la prossima sostituzione del
   file non passa inosservata.

Vincoli: solo il componente del logo, il suo stile, la sua prova e la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:40 | Titolo, la pagina dei permessi lunga molte schermate | Una giornata di ritocchi, otto richieste brevi |
| 0:40–2:00 | Prompt 1: i permessi chiusi, la riga con livello, risorse e stato | Chiuso non vuol dire nascosto: lo stato si vede |
| 2:00–3:10 | Prompt 2 e 3: via le curve, fascia a tutta altezza, il logo | «Webkit filter» era la maschera: prima si capisce la richiesta |
| 3:10–4:40 | Prompt 4: Lucide, un solo file, le cinque corrispondenze dubbie | La prima libreria entra da una porta sola |
| 4:40–6:10 | Prompt 5 e 6: la fascia bianca dal riferimento, poi di nuovo verde | Provare e tornare indietro costa un commit |
| 6:10–7:40 | Prompt 7: la barra al posto del riquadro; il telefono dove non si vedeva | Chi decide guarda con i suoi occhi |
| 7:40–8:40 | Prompt 8: il tratto a 1,9, un numero solo | Una scelta in un punto si cambia in un minuto |
| 8:40–10:00 | Le due pull request, cosa resta aperto | I contrasti li misura una prova, non l'occhio |

## Testo completo

**Apertura (0:00–0:40)**

Ciao, bentornato. Oggi niente funzioni nuove: otto richieste brevi, una dopo l'altra, nate usando il programma. Te le
racconto tutte, compresa quella che ho chiesto e poi ho fatto togliere. Partiamo dalla pagina dei permessi: con
tutti i permessi concessi era diventata lunga molte schermate.

**Permessi in una riga (0:40–2:00)**

Chiedo che ogni permesso si possa aprire e chiudere. L'assistente scrive il prompt e aggiunge due cose che io non avevo
detto. La prima: usare l'elemento del browser fatto apposta, senza una riga di JavaScript, così tastiera e lettori di
schermo funzionano da soli. La seconda: la riga chiusa deve bastare per decidere se aprirla. Quindi operazione,
livello, risorse e stato. Un permesso sospeso lo riconosco anche da chiuso.

**La fascia e il logo (2:00–3:10)**

Poi tocca alla fascia laterale. Io scrivo: senza il webkit filter e a tutta altezza. L'assistente va a guardare il
codice e capisce che parlo della maschera che disegnava le due curve. Via le curve: un rettangolo verde, da cima a
fondo. Poi metto un file con il logo nella cartella pubblica e chiedo di usarlo. L'agente fa una cosa in più e la
dichiara: lascia passare quel file anche a chi non ha fatto l'accesso, altrimenti l'immagine risultava rotta.

**Le icone di Lucide (3:10–4:40)**

Fin qui le icone erano disegnate a mano. Chiedo di usare Lucide. È la prima libreria dell'interfaccia, e la regola
diceva: nessuna libreria finché non serve. La regola resta, con un'eccezione scritta e datata.

Guarda come entra: tutte le icone stavano già in un solo file, con un nome ciascuna. Quel file resta l'unico posto in
cui si scelgono. Le pagine non cambiano, e una prova fallisce se qualcuno importa Lucide altrove. Per ventisei icone
l'equivalente era ovvio. Per cinque no, e l'agente me le elenca: la più vicina, non una inventata.

**Bianca, anzi no (4:40–6:10)**

Mando un'immagine: una barra laterale bianca, con le icone grigie e una lineetta accanto alla voce attiva. L'agente la
adatta. Io la guardo e non mi convince: il fondo lo rivoglio verde. In più voglio il menu al centro e le impostazioni
in basso.

Tornare indietro è costato un commit. E una cosa di quella prova è rimasta: la disposizione, con il logo in alto e un
comando di servizio in fondo.

**La barra e il telefono (6:10–7:40)**

Ultimo ritocco alla fascia: al posto del riquadro bianco voglio una barra verticale sul bordo, del verde scuro del
pulsante. L'agente consegna, le prove sono verdi.

L'assistente apre il browser a larghezza da telefono, e la barra non c'è. Rimanda indietro il lavoro con le misure
prese. L'agente non trova la causa nel foglio di stile; sposta la barretta dentro la voce, e adesso si vede. La causa
resta non dimostrata, ed è scritto così.

**Un numero (7:40–8:40)**

Le icone mi sembrano sottili. Chiedo il tratto a uno virgola nove. È un numero solo, in un punto solo, con un nome.
Per questo ci vuole un minuto.

**Chiusura (8:40–10:00)**

Tutto è entrato con due pull request. Cosa resta aperto: cinque icone sono la scelta più vicina, il logo è piccolo per
gli schermi ad alta densità, e sul telefono un conteggio può coprire un pezzetto della barra.

Una cosa da portarsi a casa. Quando la fascia era bianca, il verde di base per l'icona attiva non bastava: due
virgola otto contro un minimo di tre. Non l'ha deciso l'occhio: l'ha detto una prova. Nella prossima puntata quella
prova diventa ancora più importante, perché il colore lo sceglierò io. Ci vediamo.
