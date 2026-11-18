# Puntata 29 — Il primo rapporto del CTO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un agente usa davvero un modello per la prima volta. Il proprietario preme «Chiedi un rapporto
tecnico»: il CTO riceve un riassunto dello stato del sistema (solo conteggi e codici, nessun dato personale) e scrive
un rapporto da leggere. Il pacchetto dei dati lo costruisce il codice, la chiamata passa dalla porta dei modelli, e la
scheda del rapporto mostra esattamente che cosa è stato inviato, a quale modello e dove. Il rapporto non può avviare
nessuna azione.

## Prompt ottimizzati

### Prompt 1 — Compito, dati, database e worker

Origine: richiesta del proprietario del 18/11/2026 («Proseguiamo»: primo agente che usa un modello, scelto il
«Rapporto tecnico del CTO»). Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello
Opus 5.5.

```text
Fai usare un modello a un agente per la prima volta: il rapporto tecnico del CTO.

1. Un compito nuovo nel codice, cto.system_report, dati interni, risposta strutturata.
2. Una funzione che legge lo stato del sistema in una sola transazione di sola lettura e restituisce solo conteggi,
   stati e codici (collegamenti, importazioni, letture della posta, sincronizzazioni, azioni incerte, notifiche,
   chiamate ai modelli, arresto di emergenza). Mai nomi, email, oggetti, importi o testi liberi: lo garantisce un elenco
   chiuso di campi, provato.
3. Una tabella dei rapporti degli agenti: richiesta, dati inviati, rapporto, chiamate, esito; un solo rapporto in corso
   per azienda e compito; il rapporto concluso non cambia più.
4. Un lavoro del worker che prende in carico il rapporto con compare-and-set, chiama la porta dei modelli senza
   transazioni aperte, controlla la risposta con uno schema e la salva; mai un secondo tentativo automatico.
5. Istruzioni del modello fisse nel codice, in italiano. La risposta è un dato: non decide e non avvia nulla.

Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

### Prompt 2 — API e pagina dei rapporti

Origine: stessa richiesta del proprietario del 18/11/2026; seconda parte. Eseguito da un agente con il modello
Opus 5.5.

```text
Porta i rapporti degli agenti nell'API e nell'interfaccia.

- API: richiesta di un rapporto (accodata nella stessa transazione della riga), elenco a pagine, scheda.
- Pagina: «Chiedi un rapporto tecnico» con una conferma che dice quale modello lo scriverà, dove tratta i dati e che
  cosa verrà inviato; aggiornamento automatico finché il rapporto è in corso; scheda con il rapporto come testo
  semplice, i dati inviati campo per campo, modello, regione, costo stimato e rimando alla chiamata nel registro.
- Spiegazioni oneste quando il rapporto non parte: modello non assegnato, accesso da rifare, arresto di emergenza,
  uso del piano esaurito.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il momento atteso: un agente usa davvero un modello. Perché si parte dal rapporto tecnico del CTO.
- **1:00–3:00** · Il pacchetto dei dati: lo costruisce il codice, solo conteggi e codici, forma chiusa che rifiuta
  ogni campo in più. Che cosa non parte mai.
- **3:00–4:30** · La tabella dei rapporti: un solo rapporto in corso, dati inviati e impronta salvati, rapporto
  finito immutabile.
- **4:30–6:00** · Il worker: presa in carico, chiamata senza transazioni aperte, risposta controllata con lo schema,
  nessun secondo tentativo.
- **6:00–8:30** · Nel browser: la conferma con modello, regione e dati; il rapporto come testo semplice; i dati
  inviati campo per campo e l'impronta; il rapporto negato con l'arresto di emergenza.
- **8:30–10:00** · Che cosa resta: il primo rapporto vero, il tetto di spesa, il briefing del CEO.

## Testo completo

Fin qui abbiamo costruito tutto quello che serve per scegliere un modello: il catalogo, le regioni, le forzature, sei
strade diverse. Ma nessun agente aveva ancora parlato con un modello. Oggi succede, e si comincia dal caso meno
rischioso: il rapporto tecnico del CTO.

Perché proprio questo? Perché lavora su dati interni, non tocca clienti né fornitori, e non può fare nulla nel mondo:
produce un testo da leggere. È il modo giusto di provare la catena intera senza rischiare niente.

La prima regola è che i dati non li sceglie il modello. Li prepara il codice, in una sola lettura del database, e sono
solo conteggi, stati e codici: quante azioni sono incerte, quali collegamenti funzionano, quante chiamate ai modelli
sono andate bene, quante scadenze sono aperte. Niente nomi, niente email, niente oggetti, niente importi. E non è una
promessa: la forma dei dati è chiusa, uno schema rifiuta qualunque campo in più, e un codice che il sistema non
conosce diventa semplicemente «altro».

Poi la tabella dei rapporti. Ogni richiesta nasce in coda, insieme al lavoro per il worker, nella stessa transazione.
Per ogni compito ce n'è al massimo uno in corso. Quando il worker lo prende in carico, salva esattamente i dati che sta
per inviare e la loro impronta. Da lì il rapporto può solo finire: completato, non riuscito o negato. E un rapporto
finito non cambia più, lo impone il database.

Il worker chiama la porta dei modelli senza tenere transazioni aperte, come sempre quando si va in rete. Le istruzioni
sono fisse nel codice, in italiano. La risposta torna e viene controllata con uno schema: un riassunto, uno stato, le
osservazioni e i suggerimenti, ognuno con un tetto di lunghezza. Se la risposta non rispetta lo schema, il rapporto non
riesce. E non si riprova da soli: se qualcosa va storto, decide il proprietario se chiederne un altro.

Una cosa importante: la risposta è un dato. Nessun codice la interpreta, non cambia permessi, non avvia azioni. Se il
modello scrivesse «spegni l'arresto di emergenza», resterebbe una frase in una pagina.

Vediamolo nel browser. In «Rapporti» c'è il pulsante «Chiedi un rapporto tecnico». Prima di partire, la pagina dice
quale modello lo scriverà, dove tratta i dati, se c'è una riserva, che cosa verrà inviato e quanto costa secondo i
prezzi della voce. Se c'è già un rapporto in preparazione, il pulsante è spento e lo dice. Nella scheda di un rapporto
completato c'è il testo, mostrato come testo semplice con l'avvertenza che lo ha scritto un modello; sotto, i dati
inviati campo per campo, il JSON esatto e la sua impronta, da copiare. E se l'arresto di emergenza era attivo, il
rapporto risulta negato: nessuna chiamata è partita, e la pagina spiega perché.

Che cosa resta? Il primo rapporto vero lo chiederà il proprietario, con il modello che ha assegnato al CTO. Poi
servirà un tetto di spesa, prima di far partire qualunque cosa da sola. E la stessa tabella è pronta per il prossimo
passo: il briefing del mattino del CEO.
