# Puntata 19 — Le fatture dentro l'anagrafica

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la scheda di un cliente e quella di un fornitore mostrano le loro fatture, con i totali, e
dall'elenco delle fatture si può filtrare per controparte.

## Prompt ottimizzati

### Prompt 1 — Le fatture nella scheda di clienti e fornitori

Origine: richiesta del proprietario ("nell'area anagrafica, nella scheda dei clienti e fornitori, inserire anche le
fatture relative"). Eseguito da un agente con il modello Opus 5.5.

```text
Mostra nella scheda di un cliente e in quella di un fornitore le fatture che li riguardano.

Contesto: le fatture arrivano da Fatture in Cloud già collegate al cliente o al fornitore. L'API dell'elenco sa
filtrare per controparte e restituisce i totali dell'insieme filtrato; la pagina delle fatture invece quel filtro non
lo offre, e per questo alcuni rimandi del cruscotto oggi portano a un elenco approssimato, cercato per nome.

Decisioni già prese:
- Nella scheda del cliente le fatture emesse a lui; in quella del fornitore le fatture ricevute da lui. Per un agente
  di vendita, che è un fornitore, le sue fatture ricevute come per gli altri.
- Si vedono le più recenti, con le stesse colonne e le stesse regole dell'elenco delle fatture: imponibile e IVA,
  totale, dovuto, residuo, stato, note di credito in rosso con il meno. E la riga di totale su tutte le fatture della
  controparte, non solo su quelle mostrate.
- Un rimando porta all'elenco completo delle fatture già filtrato su quella controparte, per identificativo e non per
  nome. Lì restano disponibili la fascia dei mesi e gli altri filtri.
- La scheda non calcola: totali e stati vengono dall'API.
- Chi non ha fatture lo dice in parole, senza una tabella vuota.

Cosa fare:
1. La pagina delle fatture accetta il filtro per cliente o fornitore, lo mostra in chiaro con il nome e lo si può
   togliere; fascia dei mesi, totali ed elenco lo rispettano.
2. La sezione delle fatture nelle due schede, con il rimando all'elenco filtrato.
3. I rimandi del cruscotto verso le fatture di un cliente o di un fornitore usano il filtro esatto.

Vincoli: riusa i componenti dell'elenco, non una seconda tabella scritta da capo; nessuna modifica all'API se quello
che serve c'è già; isolamento tra aziende; leggibile da telefono.

Verifica: typecheck, build, prove e prove su database se tocchi l'API; nel browser, il totale nella scheda di un
cliente uguale a quello dell'elenco filtrato su di lui.
```

### Prompt 2 — Trattative e contratti affiancati

Origine: richiesta del proprietario ("in anagrafiche trattative e contratti sullo stesso rigo"). Eseguito da un
agente con il modello Opus 5.5.

```text
Nella scheda del cliente metti le sezioni Trattative e Contratti sulla stessa riga, affiancate.

Contesto: oggi stanno una sotto l'altra, ognuna a tutta larghezza, e la scheda è lunga. Sono due elenchi brevi.

Cosa fare:
1. Su schermo largo le due sezioni stanno affiancate, alla stessa altezza; su schermi stretti tornano una sotto
   l'altra.
2. Il contenuto di ciascuna resta leggibile in mezza larghezza: se una tabella non ci sta, stringi le colonne meno
   importanti o passa alla forma a schede, senza scorrimento orizzontale.
3. Le altre sezioni della scheda non cambiano.

Vincoli: solo impaginazione, nessun cambio a ciò che le sezioni mostrano o fanno; classi e variabili esistenti.

Verifica: typecheck, build e prove; nel browser a più larghezze, con liste vuote e piene.
```

### Prompt 3 — Da fornitore ad agente di vendita, e ritorno

Origine: richiesta del proprietario ("nella modifica del fornitore o dell'agente di vendita inserisci anche il tipo,
in modo da cambiare da fornitore ad agente di vendita e viceversa"). Eseguito da un agente con il modello Opus 5.5.

```text
Nella modifica di un fornitore permetti di cambiarne il tipo: fornitore o agente di vendita.

Contesto: gli agenti di vendita sono fornitori di un tipo particolare, e solo loro possono avere accordi di
provvigione e trattative seguite. Le fatture importate da Fatture in Cloud creano i fornitori sempre come fornitori
semplici: se uno di loro è in realtà un agente, oggi non c'è modo di dirlo dall'interfaccia. Il contratto dell'API
accetta già il tipo nella modifica; il modulo non lo mostra.

Decisioni già prese:
- Da fornitore ad agente si può sempre: non toglie nulla.
- Da agente a fornitore solo se non restano cose che appartengono a un agente: accordi di provvigione, provvigioni
  maturate o pagate, trattative seguite. Altrimenti il cambio è rifiutato e il messaggio dice cosa lo impedisce e
  dove guardare. Nulla viene cancellato o scollegato per far passare il cambio.
- La regola sta nell'API e, dove ha senso, nel database: non solo nel modulo.
- Il cambio di tipo chiede conferma, perché cambia ciò che la scheda mostra e ciò che si può fare con quel
  fornitore.

Cosa fare:
1. Verifica cosa succede oggi cambiando tipo dall'API, e quali vincoli esistono già.
2. La regola e le sue prove: i due versi, ogni impedimento, l'isolamento tra aziende.
3. Il campo nel modulo di modifica, con la spiegazione e l'errore accanto al campo.

Vincoli: prove prima del codice; nessuna cancellazione; se serve un vincolo nel database è una migrazione nuova con
la sua prova.

Verifica: typecheck, build, prove e prove su database; nel browser i due versi e un cambio rifiutato.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | La scheda di un cliente: referenti, trattative, contratti, e nessuna fattura | Il dato c'era, mancava la strada per arrivarci |
| 0:50–2:10 | Un imprevisto: il database spento dopo il riavvio | Leggere l'errore prima di cercare il difetto |
| 2:10–3:40 | Prompt 1: cosa c'è già nell'API, cosa manca alla pagina | La richiesta piccola ne nasconde una più utile |
| 3:40–5:10 | La tabella estratta e riusata | Una seconda tabella sarebbe stata una seconda regola |
| 5:10–6:40 | La scheda: dieci righe, il totale su tutte | Il totale dice la verità anche se la tabella è corta |
| 6:40–8:20 | «Vedi tutte»: l'elenco filtrato, e la questione dell'anno | Due numeri che devono combaciare decidono il comportamento |
| 8:20–9:20 | Il cruscotto: i rimandi che ora sono esatti | Un limite dichiarato ieri, chiuso oggi |
| 9:20–10:00 | Cosa resta da confermare | L'isolamento tra aziende ha una prova in più |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Apro la scheda di un cliente. Vedo i referenti, le trattative, i contratti. Le sue fatture no. Per
vederle devo andare nell'elenco delle fatture e cercarlo per nome. Il dato c'è, da quando importiamo da Fatture in
Cloud ogni fattura sa di chi è. Mancava solo la strada.

**Un imprevisto (0:50–2:10)**

Prima però una parentesi, perché è successa davvero. Stamattina non riuscivo a entrare. Nel terminale, un errore
lungo e minaccioso, con dentro una query.

L'ho incollato all'assistente. Non ha cercato un difetto nel codice: ha letto l'ultima riga. Connessione rifiutata
sulla porta del database. Dopo il riavvio del computer, il programma che fa girare il database non era ripartito.
Due comandi, e i dati erano tutti lì.

E ha notato una cosa che io non avevo visto: quell'errore scrive nel registro il mio indirizzo email. Non è grave,
ma non dovrebbe. È annotato.

**Cosa c'è già (2:10–3:40)**

Torniamo alle fatture. Prima di scrivere il prompt, una verifica: l'API dell'elenco sa già filtrare per cliente e
per fornitore, e restituisce i totali dell'insieme filtrato. È la pagina a non offrire quel filtro.

Quindi la mia richiesta, «metti le fatture nella scheda», ne nascondeva una più utile: dare alla pagina delle fatture
il filtro per controparte. Senza, il rimando «vedi tutte» non avrebbe avuto dove portare.

**Una tabella sola (3:40–5:10)**

La strada veloce era copiare la tabella dell'elenco dentro la scheda. Il prompt la vieta: riusa i componenti.

Perché quella tabella non è solo colonne. È il segno meno delle note di credito, l'IVA tra parentesi, la riga di
totale. Regole decise nelle puntate scorse. Copiarla voleva dire avere due posti da correggere la prossima volta.
L'agente l'ha estratta dalla pagina e ora la usano in tre: l'elenco, la scheda del cliente, quella del fornitore.

**La scheda (5:10–6:40)**

Eccola. Le dieci fatture più recenti, con la nota di credito in rosso. E in fondo: «Totale di ventitré documenti,
compresi quelli non mostrati qui».

Dieci righe, ma il totale è su ventitré. Lo calcola l'API su tutte le fatture del cliente. Un totale delle sole
righe visibili sarebbe stato più facile e sbagliato.

Un cliente senza fatture non ha una tabella vuota: ha una frase.

**La questione dell'anno (6:40–8:20)**

Clicco «Vedi tutte le fatture». E qui c'era un problema che non avevo previsto. L'elenco delle fatture si apre
sull'anno in corso. La scheda mi ha appena detto ventitré documenti. Se arrivo e ne vedo diciassette, penso che
qualcosa sia rotto.

Ho lasciato la scelta all'agente, con un vincolo: i due numeri devono combaciare. Ha scelto così: quando c'è il
filtro per controparte, il periodo è «tutti gli anni». La fascia dei mesi mostra l'anno dell'ultima fattura, e un
pulsante dice in che periodo sono. Ventitré documenti di là, ventitré di qua.

**Il cruscotto (8:20–9:20)**

C'è un effetto collaterale buono. Nella puntata diciassette avevo detto un limite: alcuni rimandi del cruscotto
portavano a un elenco cercato per nome, e la pagina lo dichiarava. Ora che il filtro esiste, quei rimandi sono
esatti e la dicitura è sparita. Dove il filtro non è ancora preciso, è rimasta.

**Chiusura (9:20–10:00)**

All'API non è stata toccata una riga. Ma ha tre prove in più, e una mi interessa: il cliente di un'altra azienda,
usato come filtro, non restituisce niente. Quella prova mancava.

Resta da confermare dove sta la sezione nella scheda, e se il rimando all'elenco debba comparire sempre o solo
quando le fatture sono più di dieci. Ci vediamo alla prossima.
