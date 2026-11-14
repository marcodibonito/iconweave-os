# Puntata 16 — Le fatture, mese per mese

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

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
