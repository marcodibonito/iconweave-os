# Puntata 25 — Rifiniture

Durata prevista: circa 10 minuti.

Stato: in scrittura. Per ora contiene il primo prompt; obiettivo definitivo, scaletta e testo completo arrivano con gli
altri prompt della puntata.

## Obiettivo

Alla fine della puntata i punti lasciati aperti dalle due puntate precedenti sono chiusi: il logo è vettoriale, nel
tema Blue le etichette di informazione si distinguono, e le cinque icone dubbie hanno un'icona scelta.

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
