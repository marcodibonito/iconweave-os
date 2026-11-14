# Puntata 16 — Le fatture, mese per mese

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la pagina delle fatture ha una fascia con i dodici mesi dell'anno: per ogni mese quanti
documenti e per quale importo, e un clic per vedere solo quel mese.

## Prompt ottimizzati

### Prompt 1 — La fascia dei mesi

Origine: richiesta del proprietario, con un'immagine di esempio ("nelle fatture voglio inserire dopo le opzioni
emesse, ricevute e importazioni la sezione come l'immagine allegata: se clicco su un mese filtra le fatture di quel
mese e se clicco su seleziona tutto bisogna selezionare tutte le fatture dell'anno"). Eseguito da un agente con il
modello Opus 5.5.

```text
Aggiungi alla pagina delle fatture una fascia con i mesi dell'anno, come nell'immagine di esempio.

Contesto: la pagina ha due viste, emesse e ricevute, con ricerca, filtri e pagine. L'elenco sa già filtrare per
intervallo di date; non esiste invece un riepilogo per mese. L'interfaccia non fa calcoli: i numeri della fascia
devono arrivare dall'API.

Decisioni già prese:
- La fascia sta sotto le schede emesse, ricevute e importazioni, e vale per la vista scelta.
- Per ogni mese: numero di documenti e importo totale. Ai lati, l'anno precedente e il successivo, con i loro totali:
  un clic cambia anno.
- Un clic su un mese mostra solo le fatture di quel mese; «Seleziona tutto» mostra tutte quelle dell'anno. Il mese
  scelto resta evidenziato e sta nell'indirizzo della pagina, così si può tornare indietro e condividere.
- Il mese è quello della data del documento.
- La fascia rispetta gli altri filtri attivi (tipo di documento, stato di pagamento, ricerca), così i suoi numeri
  coincidono sempre con l'elenco che si vede.
- Gli importi sono totali dei documenti, esatti. Le note di credito contano come documenti e il loro importo si
  sottrae. Valute diverse non si sommano tra loro.
- Lo stile è il nostro, non quello dell'immagine: l'immagine dice cosa c'è e come si comporta.

Cosa fare:
1. API: il riepilogo per mese di un anno, con anno precedente e successivo, per verso e con gli stessi filtri
   dell'elenco.
2. Interfaccia: la fascia, con una barra tenue proporzionale all'importo del mese, il mese scelto evidenziato,
   «Seleziona tutto», e l'elenco filtrato di conseguenza. Leggibile da telefono e usabile da tastiera.

Vincoli: prove prima del codice; importi in decimali esatti; isolamento tra aziende; nessun dato inventato.

Verifica: typecheck, build, prove e prove su database; nel browser, il totale di un mese deve coincidere con la somma
dell'elenco filtrato su quel mese.
```

### Prompt 2 — Il totale sotto l'elenco

Origine: richiesta del proprietario ("sotto l'elenco delle fatture inserisci sempre il totale"). Eseguito dallo
stesso agente del Prompt 1, con il modello Opus 5.5.

```text
Sotto l'elenco delle fatture mostra sempre una riga di totale.

Contesto: l'elenco è a pagine e ha tre colonne di importi: totale, dovuto e residuo. Sopra c'è già una riga con il
numero dei documenti e il totale del periodo. Il proprietario vuole il totale in fondo alla tabella, sempre.

Decisioni già prese:
- Il totale riguarda tutti i documenti che corrispondono ai filtri, non solo quelli della pagina che si vede: la riga
  lo dice in parole.
- Una somma per ciascuna delle tre colonne di importi, calcolata dall'API con le stesse regole della fascia: decimali
  esatti, note di credito sottratte, valute mai sommate tra loro.
- La riga c'è sempre, anche con una sola pagina e anche quando l'elenco è vuoto, con gli zeri.

Cosa fare:
1. API: i totali dell'insieme filtrato insieme all'elenco, senza una seconda richiesta dalla pagina.
2. Interfaccia: la riga in fondo alla tabella, allineata alle colonne, distinta dalle righe dei documenti.

Vincoli: prove prima del codice; i totali devono coincidere con la fascia per lo stesso periodo.

Verifica: typecheck, build, prove e prove su database; nel browser, con un elenco su più pagine, il totale non cambia
passando da una pagina all'altra.
```

### Prompt 3 — Imponibile e IVA in ogni riga

Origine: richiesta del proprietario ("nelle righe inserisci anche Netto (I.V.A.) con l'importo senza IVA e tra
parentesi in grigio l'IVA", poi: "Imponibile invece di Netto"). Eseguito dallo stesso agente, con il modello Opus 5.5.

```text
Aggiungi all'elenco delle fatture la colonna «Imponibile (I.V.A.)».

Contesto: imponibile e IVA di ogni documento arrivano già da Fatture in Cloud e sono nel database. L'elenco oggi
mostra totale, dovuto e residuo.

Decisioni già prese:
- In ogni riga: l'importo senza IVA e, tra parentesi e in grigio, l'IVA. Sono i due valori letti da Fatture in Cloud,
  non una sottrazione fatta da noi.
- La colonna sta prima del totale, così si legge imponibile, IVA, totale.
- La riga di totale in fondo ha anche la somma dell'imponibile e dell'IVA, con le stesse regole delle altre somme.
- Il grigio dell'IVA deve restare leggibile: contrasto misurato.

Cosa fare:
1. API: imponibile e IVA nelle righe, se non ci sono già, e le due somme nei totali.
2. Interfaccia: la colonna nell'elenco e nella riga di totale, e gli stessi due valori nella scheda della fattura se
   mancano.

Vincoli: prove prima del codice; importi esatti; da telefono la riga resta leggibile.

Verifica: typecheck, build, prove e prove su database; nel browser, una fattura in cui imponibile più IVA non fa il
totale deve mostrare i tre valori come arrivano, senza correggerli.
```

### Prompt 4 — Le note di credito in rosso e con il meno

Origine: richiesta del proprietario ("le note di credito inseriscile color rosso e con segno negativo"), aggiunta
allo stesso agente mentre lavorava al Prompt 3.

```text
Nell'elenco delle fatture mostra le note di credito in rosso e con il segno meno.

Contesto: nella riga di totale le note di credito si sottraggono, ma nelle righe i loro importi compaiono positivi
come quelli delle fatture: sommando a occhio le righe non torna il totale.

Decisioni già prese:
- Tutti gli importi della riga di una nota di credito hanno il segno meno e sono rossi.
- L'API non cambia: il segno in pagina dipende dal tipo di documento, ed è deciso in un punto solo.
- Il colore non è l'unico segnale: c'è il segno, e resta l'etichetta «Nota di credito».
- Lo stesso nella scheda della nota di credito.

Cosa fare:
1. La funzione che decide segno e colore, con le sue prove: fattura, nota di credito, zero, importo già negativo.
2. Elenco, riga da telefono e scheda.

Vincoli: rosso da variabile con contrasto misurato; chi usa un lettore di schermo deve sentire il segno.

Verifica: in un mese con una nota di credito, la somma a occhio delle righe deve dare il totale in fondo.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | L'elenco delle fatture com'era, l'immagine di esempio | Una richiesta piccola, con dentro quattro decisioni |
| 0:50–2:20 | Prompt 1: cosa l'immagine non dice | Quale data, quale importo, e le note di credito |
| 2:20–3:50 | La fascia: clic su un mese, «Seleziona tutto», cambio anno | Il filtro sta nell'indirizzo della pagina |
| 3:50–5:00 | La prova che confronta fascia ed elenco | Due numeri che devono essere lo stesso numero |
| 5:00–6:20 | Prompt 2: il totale in fondo, su più pagine | Chi somma? L'API, su tutto l'insieme |
| 6:20–7:40 | Prompt 3: imponibile e IVA, la fattura con ritenuta | Si mostra ciò che arriva, non ciò che torna |
| 7:40–9:00 | Prompt 4: le note di credito in rosso con il meno | Le righe devono dare il totale, a occhio |
| 9:00–10:00 | Cosa resta da decidere: il residuo negativo | Una regola coerente può dare un numero strano |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Oggi una puntata di ritocchi, tutti sulla stessa pagina: l'elenco delle fatture. Parto da
un'immagine presa da un altro programma: una fascia con i dodici mesi, e per ogni mese quanti documenti e per quanto.
Clicco un mese, vedo quel mese. Sembra una cosa da dieci minuti. Dentro ci sono quattro decisioni.

**Cosa l'immagine non dice (0:50–2:20)**

L'immagine dice «febbraio, ventitré documenti, ventiduemila euro». Non dice: febbraio di quale data? Quella del
documento, della scadenza, dell'incasso? E ventiduemila di cosa: lordo o imponibile? E una nota di credito conta o si
sottrae?

L'assistente non ha tirato a indovinare e non mi ha fermato con dieci domande. Ha scelto: data del documento, totale
del documento, note di credito sottratte. E me lo ha scritto come scelta da confermare.

**La fascia (2:20–3:50)**

Eccola, sotto le schede. Clicco febbraio: l'elenco mostra febbraio e il titolo lo dice. «Seleziona tutto»: tutto
l'anno. Ai lati, l'anno prima e l'anno dopo.

Guarda l'indirizzo della pagina: anno e mese sono lì. Vuol dire che il tasto indietro funziona, e che ogni colonna è
un collegamento vero, che si può aprire anche senza programmi che girano nel browser.

E se filtro per «da incassare», i numeri della fascia cambiano: contano solo quelle.

**Lo stesso numero (3:50–5:00)**

Il totale di febbraio nella fascia e la somma delle fatture di febbraio nell'elenco sono calcolati in due punti
diversi. Possono divergere. Quindi c'è una prova che li confronta, mese per mese, per undici combinazioni di filtri.
E le condizioni dei filtri stanno in una funzione sola, usata da tutti e due.

**Il totale in fondo (5:00–6:20)**

Secondo ritocco: sotto l'elenco, sempre, il totale. Ma l'elenco è a pagine. Il totale è della pagina o di tutto?

Di tutto: e la riga lo dice, «compresi quelli delle altre pagine». Per questo non può sommarlo la pagina, che vede
solo venticinque righe: lo calcola l'API sull'intero insieme. Vado a pagina due: il totale non cambia.

**Imponibile e IVA (6:20–7:40)**

Terzo: una colonna con l'imponibile e, tra parentesi in grigio, l'IVA. I due valori arrivano già da Fatture in Cloud.

Guarda questa fattura: mille di imponibile, duecentoventi di IVA, totale milleventi. Non torna, perché c'è una
ritenuta. La tentazione è «correggere». Invece si mostra ciò che arriva: non ricaviamo un valore dall'altro.

**Rosso e meno (7:40–9:00)**

Quarto: le note di credito. Nel totale si sottraevano, ma nelle righe comparivano positive come le fatture. Sommando
a occhio non tornava. Ora hanno il segno meno e sono rosse.

I dati non sono cambiati: nel database la nota di credito è un numero positivo, come arriva. Il segno è il modo di
mostrarla, deciso in un punto solo. E non c'è solo il colore: c'è il meno, e l'etichetta.

**Chiusura (9:00–10:00)**

Una cosa resta aperta. Con questa regola una nota di credito abbassa anche il residuo da incassare. In questo mese
il residuo totale è meno quattromilanovecento euro. La regola è coerente, il numero è strano: nessuno deve incassare
una cifra negativa. L'assistente me l'ha segnalato invece di nasconderlo, e la scelta è mia.

Quattro ritocchi, quattro prompt brevi, e ogni volta una decisione detta ad alta voce. Ci vediamo alla prossima.
