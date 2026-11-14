# Puntata 15 — Un vestito nuovo

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata l'interfaccia ha lo stile della nuova immagine di riferimento, chiaro e verde, su tutte le
pagine, senza che una sola regola o un solo dato sia cambiato.

## Prompt ottimizzati

### Prompt 1 — Dallo scuro al chiaro, uguale all'immagine

Origine: richiesta del proprietario ("voglio cambiare lo stile grafico, come da immagine allegata… più simile
possibile, meglio se perfettamente uguale", colore di base `#84a51c`, testi `#294922`, illustrazioni con fal.ai entro
5 €), ottimizzata con `docs/design/stile-dashboard.md` e con la regola del progetto sui dati non inventati. Eseguito
da un agente con il modello Opus 5.5.

```text
Rifai lo stile dell'interfaccia sulla nuova immagine di riferimento: deve essere il più possibile uguale.

Contesto: l'interfaccia oggi è scura e viola, con variabili e componenti condivisi. La nuova immagine è chiara: un
pannello con angoli ampi, schede bianche, una barra laterale di sole icone con il bordo curvo, un'intestazione con le
schede di navigazione, un saluto grande e, in alto a destra, i riquadri delle funzioni principali con
un'illustrazione. Guarda l'immagine prima di tutto, e riguardala a ogni passo.

Decisioni già prese:
- Colore di base #84a51c al posto del viola dell'immagine; testi #294922.
- Le funzioni principali nei riquadri: Scadenze, Fatture, CRM, più il riquadro «Nuovo».
- Ogni blocco dell'immagine si riempie con dati veri del sistema. Dove l'immagine ha un contenuto che da noi non
  esiste, il blocco prende il contenuto vero più vicino; nessun numero, nome o testo inventato.
- Un solo tema: il commutatore chiaro/scuro non si realizza.
- Le illustrazioni arrivano come file già pronti: non generarle e non sostituirle.
- Sul verde di base il testo bianco si legge male: misura i contrasti e usa testi abbastanza scuri.

Cosa fare:
1. Le variabili e i componenti condivisi: colori, raggi, ombre, caratteri, schede, pulsanti, etichette, tabelle,
   moduli, finestre di conferma.
2. La struttura: pannello, barra laterale di icone con il bordo curvo, intestazione con i tre gruppi di voci, ricerca
   e comandi.
3. La Home, blocco per blocco come nell'immagine.
4. Tutte le altre pagine con lo stesso stile, senza cambiare cosa mostrano né cosa fanno.
5. La pagina di anteprima dello stile e il documento che lo descrive.

Vincoli: nessuna modifica ad API, worker o database; nessuna logica nuova; nessuna libreria; testi in italiano;
leggibile anche da telefono e da tastiera.

Verifica: typecheck, build e prove; poi confronto nel browser, affiancando la pagina all'immagine, blocco per blocco.
Riferisci l'esito reale e ogni differenza rimasta.
```

### Prompt 2 — La linea nella fascia del menu

Origine: difetto segnalato dal proprietario con un'immagine ("correggi l'errore grafico del menu, c'è una linea in
basso"), diagnosticato in revisione sul foglio di stile. Eseguito da un agente con il modello Opus 5.5.

```text
Togli la linea chiara che compare nella fascia verde del menu, dove il corpo della fascia incontra la curva in basso.

Contesto: la fascia è un rettangolo verde con due estremità curve, disegnate come due elementi separati sopra e
sotto. Dove il rettangolo e la curva in basso si toccano, il browser lascia una fessura di meno di un punto: i due
elementi hanno bordi a metà punto e il fondo chiaro si vede attraverso. Quella in basso è anche ribaltata, e il bordo
ribaltato è arrotondato in modo diverso.

Cosa fare:
1. Fai sovrapporre le due curve al corpo della fascia quanto basta perché non resti nessuna fessura, sopra e sotto,
   senza cambiare la sagoma.
2. Controlla che la giunzione sia invisibile a più ingrandimenti del browser e a più altezze della finestra, non solo
   a quella in cui l'hai corretta.

Vincoli: solo il foglio di stile della fascia; nessun colore scritto a mano; la sagoma resta quella del riferimento.

Verifica: typecheck, build e prove; poi ingrandisci la giunzione nel browser e riferisci cosa vedi.
```

### Prompt 3 — Riquadri più piccoli

Origine: richiesta del proprietario ("i riquadri in alto a destra falli di un 25% più piccoli"). Eseguito da un
agente con il modello Opus 5.5.

```text
Rimpicciolisci del 25% i quattro riquadri in alto a destra della Home: «Nuovo» e le tre funzioni principali.

Contesto: i riquadri stanno nella riga del saluto, a destra. Oggi sono più grandi di come li vuole il proprietario.

Cosa fare:
1. Larghezza e altezza dei quattro riquadri ridotte di un quarto, con illustrazione, spazi interni e raggi in
   proporzione. I testi restano leggibili: non scendere sotto la dimensione minima già usata nell'interfaccia.
2. I riquadri restano allineati a destra e tra loro; lo spazio liberato va al saluto.
3. Su telefono controlla che la riga resti ordinata.

Vincoli: solo lo stile e, se serve, le dimensioni dichiarate delle illustrazioni; dimensioni da variabili.

Verifica: typecheck, build e prove; misura nel browser le dimensioni prima e dopo e riferiscile.
```

### Prompt 4 — Niente contorni

Origine: richiesta del proprietario ("inoltre i bordi non mi piacciono. toglili tutti"), aggiunta all'agente del
Prompt 3 mentre lavorava.

```text
Togli i contorni da tutte le superfici dell'interfaccia.

Contesto: nell'immagine di riferimento le schede non hanno una linea intorno: si staccano dal pannello con il bianco
e un'ombra morbida. Da noi schede, riquadri ed elementi incorniciati hanno un bordo sottile.

Cosa fare:
1. Togli le linee di contorno da schede, riquadri, elementi incorniciati, pannelli, etichette, pulsanti chiari,
   finestre di conferma.
2. Dopo, controlla che ogni superficie resti distinguibile dal suo sfondo: dove sparirebbe usa una tinta tenue o
   l'ombra, non un bordo.
3. Lascia ciò senza cui l'interfaccia non si usa: il confine dei campi dei moduli, l'anello di fuoco da tastiera, lo
   stato di errore, i separatori tra le righe. Dillo esplicitamente, così il proprietario può decidere.

Vincoli: dalle variabili, non regola per regola; nessun colore scritto a mano.

Verifica: guarda l'anteprima dello stile nel browser e riferisci dove hai tolto, cosa hai lasciato e perché.
```
