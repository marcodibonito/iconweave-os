# Puntata 15 — Un vestito nuovo

Durata prevista: circa 10 minuti.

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

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | L'interfaccia scura accanto alla nuova immagine | Cambia tutto ciò che si vede, niente di ciò che fa |
| 0:50–2:10 | L'immagine, i due colori, la tabella «nell'immagine / da noi» | Un'immagine non è una specifica: va tradotta |
| 2:10–3:30 | Prompt 1: le decisioni, il bianco sul verde | Uguale non vuol dire illeggibile |
| 3:30–4:40 | Le quattro illustrazioni generate, il costo | Un tetto di spesa, e si resta molto sotto |
| 4:40–6:30 | La Home nuova accanto all'immagine, blocco per blocco; le altre pagine | Variabili e componenti condivisi: si cambia in un punto |
| 6:30–7:40 | Prompt 2: la linea nella fascia, l'ingrandimento prima e dopo | Un difetto di mezzo punto ha una causa precisa |
| 7:40–9:10 | Prompt 3 e 4: riquadri più piccoli, niente contorni, cosa resta | «Tutti» va capito, e le eccezioni vanno dette |
| 9:10–10:00 | Le differenze rimaste, la prova dei contrasti | Lo stile ha le sue prove, come il resto |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Per quattordici puntate l'interfaccia è stata scura e viola. Oggi cambia vestito: chiara, verde,
con un'impaginazione diversa. È una puntata diversa dalle altre, perché non cambia una sola regola del sistema.
Cambia tutto quello che si vede.

**Tradurre un'immagine (0:50–2:10)**

Parto da un'immagine che mi piace e da due colori. La richiesta è: uguale. Ma l'immagine è di un altro prodotto: ha
notifiche, incarichi, un invito a passare alla versione a pagamento. Noi abbiamo scadenze, fatture, approvazioni.

Quindi il primo lavoro è una tabella: a sinistra cosa c'è nell'immagine, a destra cosa ci mettiamo noi. Le tre schede
in alto diventano i tre gruppi del menu. Il blocco pubblicitario diventa quello delle approvazioni in attesa. E dove
l'immagine ha un contenuto che non abbiamo, non si inventa niente: è una regola del progetto dalla prima puntata.

**Uguale, ma leggibile (2:10–3:30)**

Nel prompt c'è una decisione che va contro la richiesta. Nell'immagine i testi sul colore pieno sono bianchi. Sul mio
verde, il bianco ha un contrasto di meno di tre a uno: troppo poco. Quindi sui fondi verdi i testi sono verde molto
scuro. E non è un'opinione: c'è una prova che calcola il contrasto di ogni coppia di colori usata per i testi, e
fallisce se una scende sotto la soglia.

Anche il commutatore tra chiaro e scuro dell'immagine non c'è: il tema è uno, e un comando finto non serve a niente.

**Le illustrazioni (3:30–4:40)**

I riquadri delle funzioni principali hanno un'illustrazione. Le ho fatte generare: quattro immagini nello stesso
stile a contorno, con i miei due colori. Avevo dato un tetto di cinque euro. Sono costate una sessantina di
centesimi.

Un dettaglio: quella della scheda verde è fatta di soli contorni scuri su bianco. In pagina il bianco prende il
colore della scheda, e restano le linee.

**Blocco per blocco (4:40–6:30)**

Ecco la Home, accanto all'immagine. Il pannello chiaro, la fascia curva con le icone, il saluto grande, i riquadri,
le tre righe di schede. I dati sono veri: quante scadenze, quali trattative, quante fatture pagate.

E le altre pagine? Hanno cambiato aspetto senza essere riscritte, perché colori, angoli e ombre stanno in poche
variabili e in componenti condivisi. È il lavoro noioso della puntata quattro che torna utile oggi.

**Mezzo punto (6:30–7:40)**

Guardo il risultato e vedo una linea chiara nella fascia del menu. Mando una foto. La causa è precisa: la fascia è
fatta di tre pezzi dello stesso colore, e dove due pezzi si toccano il browser lascia una fessura di mezzo punto.

Il prompt non dice "togli la linea": dice perché c'è. E chiede di controllare a più ingrandimenti, non solo a quello
in cui si vedeva. La soluzione è far sovrapporre i pezzi di due punti.

**«Tutti» (7:40–9:10)**

Due ritocchi ancora. I riquadri un quarto più piccoli: facile, se la misura sta in una variabile. E poi: "i bordi non
mi piacciono, toglili tutti".

Tutti quali? L'assistente lo ha inteso come tutti i contorni dell'interfaccia, e li ha tolti. Ma ne ha lasciati
quattro, e me lo ha detto: il confine dei campi dove si scrive, il segno del fuoco da tastiera, l'errore, le linee
tra le righe. Senza quelli l'interfaccia si usa male. Anzi: il confine dei campi era quasi invisibile, e ora è più
scuro. Decido io se toglierli, ma sapendolo.

**Chiusura (9:10–10:00)**

Uguale all'immagine? Quasi. La fascia è più corta, perché ho meno icone. Non ci sono barre di avanzamento, perché
non ho un avanzamento vero da mostrare. Le differenze sono scritte, una per una, nel documento dello stile.

Il sistema fa esattamente quello che faceva ieri. Però adesso ho voglia di aprirlo. Ci vediamo alla prossima.
