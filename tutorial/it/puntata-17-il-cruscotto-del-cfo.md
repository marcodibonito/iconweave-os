# Puntata 17 — Il cruscotto del CFO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la sezione Amministrazione si apre con un cruscotto che dice come sta l'azienda, come sta
andando e dove conviene guardare, con numeri calcolati dal sistema e mai da un modello.

## Prompt ottimizzati

### Prompt 1 — I numeri del cruscotto

Origine: richiesta del proprietario ("nella sezione amministrativa inserisci una dashboard, ed ora comportandoti come
CFO, decidi cosa è più utile mostrare per valutare la situazione e l'andamento della società e dove magari si
potrebbe migliorare"), ottimizzata con i dati che il sistema ha davvero e con la regola che provvigioni, residui e
riconciliazioni li calcola codice deterministico. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci i numeri del cruscotto dell'amministrazione: regole pure e un indirizzo dell'API.

Contesto: il sistema ha fatture emesse e ricevute con imponibile, IVA, rate, scadenze e pagamenti; F24; abbonamenti
venduti e acquistati; contratti; provvigioni; trattative. Non ha il saldo di banca, né i costi che non passano da
fatture. Un cruscotto che promette più di quello che i dati sanno è peggio di nessun cruscotto.

Decisioni già prese:
- Nove blocchi: andamento di ricavi e costi; crediti; debiti; cassa attesa; stima dell'IVA; concentrazione di clienti
  e fornitori; ricorrente; vendite in arrivo; segnali.
- Ricavi e costi sono imponibili, per data del documento, con le note di credito sottratte. Il margine è la loro
  differenza e si chiama «da fatture».
- Crediti e debiti si leggono dalle rate valide: scaduto, fasce di anzianità, tempi medi di incasso e di pagamento.
  Un tempo medio con pochi dati non si mostra: si dice che i dati non bastano.
- La cassa attesa somma ciò che scade nei prossimi 30, 60 e 90 giorni. Non è un saldo.
- La stima dell'IVA è indicativa e lo dice.
- I segnali sono regole con soglie dichiarate, non opinioni: ogni segnale porta il numero e la soglia.
- Solo euro negli aggregati; il resto si conta a parte, senza conversioni. «Oggi» è nel fuso di Roma.
- Nessun modello AI, in nessun punto.

Cosa fare:
1. Le regole pure: fasce, tempi medi, variazioni, quote, segnali, con le soglie come costanti nominate.
2. La lettura dal database, con poche letture aggregate.
3. L'indirizzo dell'API per un anno scelto, con ogni numero accompagnato da ciò che serve per capirlo: periodo,
   quanti documenti, cosa è escluso.

Vincoli: prove prima del codice; importi esatti; isolamento tra aziende; ogni numero del cruscotto deve potersi
ritrovare negli elenchi che già esistono.

Verifica: typecheck, build, prove e prove su database, con l'esito reale e ciò che i dati non permettono di dire.
```

### Prompt 2 — La pagina del cruscotto

Origine: attività ricavata dalla stessa richiesta del proprietario e da `docs/design/stile-dashboard.md`, dopo la
consegna del Prompt 1. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la pagina del cruscotto dell'amministrazione sui numeri che l'API già calcola.

Contesto: l'API risponde con nove blocchi, ognuno con la sua base di calcolo, ciò che esclude e i rimandi agli
elenchi. La pagina non calcola: mostra. Chi la guarda è il proprietario, che in un minuto deve capire come sta
l'azienda, come sta andando e dove guardare.

Decisioni già prese:
- Il cruscotto è la prima voce del gruppo Amministrazione.
- In cima i segnali, poi i numeri principali, poi il dettaglio: l'ordine segue le domande, non l'ordine dell'API.
- Ogni numero porta all'elenco da cui viene. Ogni blocco dice in piccolo cosa conta e cosa esclude.
- Un dato che manca si dice: «dati insufficienti», con il motivo, mai uno zero al suo posto.
- I limiti si leggono dove servono: il margine è «da fatture», la cassa attesa non è un saldo, l'IVA è una stima.
- I grafici si disegnano a mano, senza librerie, e si capiscono anche senza colore; ogni grafico ha i suoi numeri in
  tabella per chi non lo vede.
- Un segnale mostra il valore misurato e la soglia, non un giudizio.

Cosa fare:
1. La pagina con la scelta dell'anno nell'indirizzo.
2. I segnali, e ciò che non è stato valutato con il motivo.
3. I blocchi: andamento con il confronto sull'anno prima, crediti e debiti con le fasce, cassa attesa, IVA per
   trimestre, concentrazione, ricorrente, vendite in arrivo.
4. La voce nel menu e una riga nella Home.

Vincoli: nessun calcolo nell'interfaccia oltre alle proporzioni dei grafici; stile e variabili esistenti; leggibile
da telefono e da tastiera; testi in italiano.

Verifica: typecheck, build e prove; nel browser con dati di prova ricchi e con un'azienda vuota. Riferisci l'esito
reale e cosa non hai potuto provare.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | La richiesta: «comportati come CFO, decidi tu» | Delegare una scelta non vuol dire delegarla a un modello |
| 0:50–2:20 | Le tre domande, i nove blocchi | Come stiamo, come andiamo, dove guardare |
| 2:20–3:40 | Cosa i dati non sanno: banca, stipendi, IVA vera | Un cruscotto che promette troppo è peggio di niente |
| 3:40–5:10 | Prompt 1: regole pure, soglie con un nome | Un segnale è una regola, non un'opinione |
| 5:10–6:20 | Il dato mancante: «dati insufficienti» | Zero e «non lo so» sono cose diverse |
| 6:20–8:00 | Prompt 2: la pagina, dall'alto in basso; un numero e il suo elenco | Ogni numero si deve poter ritrovare |
| 8:00–9:10 | Il caso reale: incassi non registrati | Il cruscotto dice anche quando non fidarsi di sé |
| 9:10–10:00 | La lettura negata, le soglie da confermare | Un no del sistema non si aggira |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Oggi ho fatto una richiesta diversa dal solito. Non ho detto cosa volevo: ho detto «comportati come
un direttore finanziario e decidi tu cosa mostrare». Un cruscotto per capire come sta l'azienda, come sta andando e
dove si potrebbe migliorare.

È una delega vera. Ma attenzione a cosa ho delegato: la scelta dei contenuti. Non i calcoli. Quelli non li fa nessun
modello.

**Tre domande, nove blocchi (0:50–2:20)**

La risposta è partita da tre domande. Come stiamo: crediti, debiti, cassa attesa. Come stiamo andando: ricavi e costi
mese per mese contro l'anno prima, quanto del fatturato è ricorrente, cosa c'è in arrivo dalle trattative. Dove
guardare: i segnali.

In tutto nove blocchi. Ognuno costruito solo con i dati che il sistema ha davvero.

**Cosa i dati non sanno (2:20–3:40)**

Ed è la parte che mi è piaciuta di più. Prima di promettere, l'elenco di ciò che non si può dire. Il sistema non
conosce il conto in banca: quindi «cassa attesa», non «saldo». Non vede stipendi e imposte: quindi «margine da
fatture», non utile. Non conosce le regole dell'IVA di ogni documento: quindi «stima».

Questi limiti non stanno in una nota in fondo: stanno scritti accanto al numero.

**Una regola, non un'opinione (3:40–5:10)**

«Dove migliorare» è la domanda più facile da sbagliare. Un modello direbbe frasi sensate e non verificabili. Qui
invece un segnale è una regola: lo scaduto supera il venti per cento dei crediti. Il primo cliente pesa più del
trenta per cento. I costi crescono più dei ricavi di oltre dieci punti.

Ogni soglia è una costante con un nome, nel codice. E il segnale porta con sé il valore misurato e la soglia: non «la
situazione è preoccupante», ma «ottantadue virgola cinque, soglia venti».

Le soglie le ha proposte l'assistente. Le confermo o le cambio io.

**Zero non è «non lo so» (5:10–6:20)**

Un dettaglio che vale la puntata. Il tempo medio di incasso si calcola sulle rate pagate. E se di rate pagate ce ne
sono due? Una media su due casi è un numero falso con l'aria di un numero vero.

Quindi sotto le cinque rate il valore non c'è: c'è scritto «dati insufficienti», con il motivo. E un segnale che
dipende da quel valore non scatta: finisce tra i «non valutati».

**La pagina (6:20–8:00)**

Il secondo prompt costruisce la pagina. In cima i segnali. Poi quattro numeri. Poi il dettaglio, con i grafici
disegnati a mano e gli stessi numeri in tabella.

Clicco sui ricavi di marzo: mi porta all'elenco delle fatture di marzo, e la somma è la stessa. È una regola del
prompt: ogni numero del cruscotto si deve poter ritrovare in un elenco. Dove il rimando non filtra esattamente, la
pagina lo dice.

E la pagina non calcola niente: l'unica operazione che fa è la proporzione per disegnare una barra.

**Quando non fidarsi (8:00–9:10)**

Ora il mio caso vero. Io gli incassi non li ho ancora registrati: per il sistema nessuno mi ha mai pagato. Un
cruscotto ingenuo mi direbbe che ho tutto scaduto e che incasso in tempi infiniti.

Questo invece ha un segnale apposta: «incassi non registrati». E sopra il blocco dei crediti scrive «dati non
affidabili». Un cruscotto che sa dire quando non fidarsi di sé stesso.

**Chiusura (9:10–10:00)**

Due cose in chiusura. Avevo chiesto di leggere i miei dati veri per vedere i numeri di oggi. Il sistema dei permessi
ha detto no, perché il comando passava dal file dei segreti. L'agente si è fermato, e l'assistente non l'ha fatto al
suo posto. Un no non si aggira: i numeri li vedo io, aprendo la pagina.

E le soglie restano «valori proposti», finché non le confermo. Il cruscotto mi dice dove guardare. Decidere resta a
me. Ci vediamo alla prossima.
