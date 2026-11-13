# Puntata 2 — Il database: contabilità, CRM e scadenze

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata esiste un database PostgreSQL con tutte le tabelle di contabilità, clienti e scadenze, creato
da migrazioni ripetibili, e una serie di test che dimostrano che le regole più importanti le fa rispettare il
database stesso.

## Prompt ottimizzati

### Prompt 1 — Il database e le tabelle

Origine: richiesta del proprietario ("unisci e passa al database"), ottimizzata con
`docs/proposta-dati-contabile-crm.md` e con la sezione 9 della baseline. Stato: eseguito.

```text
Crea il database del progetto con le tabelle descritte in `docs/proposta-dati-contabile-crm.md`.

Contesto: repository pnpm con tre applicazioni minime, ancora senza dati. Il database è PostgreSQL 16, lo strumento
per schema e migrazioni è Drizzle. L'SQL dei tracciati è già scritto e rivisto nel documento.

Cosa fare:
1. Aggiungi un PostgreSQL locale con Docker Compose, su una porta configurabile.
2. Crea il pacchetto `packages/database` con le migrazioni: prima le tabelle di base (aziende e utenti), poi le
   tabelle di contabilità, CRM e scadenze prese dal documento, nell'ordine che rispetta i riferimenti tra tabelle.
3. Applica le migrazioni a un database vero e ricava da quello lo schema tipizzato per il codice.
4. Scrivi test che girano su PostgreSQL reale e provano i vincoli: niente doppioni, combinazioni non ammesse
   rifiutate, stato di pagamento calcolato dai movimenti, scadenza che non si chiude senza evidenza.
5. Aggiungi i comandi per avviare il database, applicare le migrazioni ed eseguire i test.

Vincoli:
- Nessuna credenziale reale nel repository: quelle del database locale sono valori di sviluppo in un file di esempio.
- I test creano un database usa e getta e lo eliminano: non toccano mai il database di sviluppo.
- Se l'SQL del documento contiene un errore, correggilo nella migrazione e anche nel documento, e dimmelo.

Verifica: esegui migrazioni e test e riporta l'esito reale. Riapplica le migrazioni una seconda volta per dimostrare
che non fanno danni.

Risultato atteso: database creato da zero con un comando, schema tipizzato disponibile per API e worker, test verdi.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Le tre applicazioni della puntata 1 | Oggi diamo loro un posto dove tenere i dati |
| 1:00–2:30 | Il documento dei tracciati | Le tabelle sono state decise prima, in un documento |
| 2:30–4:00 | Il prompt, letto riga per riga | Tre vincoli: niente credenziali vere, test usa e getta, correggere anche il documento |
| 4:00–5:30 | Docker Compose e le due migrazioni | Un database creato da zero con un comando |
| 5:30–6:30 | Lo schema ricavato dal database | L'SQL è la fonte, il codice tipizzato ne deriva |
| 6:30–8:30 | I test: partita IVA doppia, stato di pagamento, scadenza senza evidenza | Le regole le fa rispettare il database |
| 8:30–9:30 | L'imprevisto degli script di installazione | Autorizzare solo ciò che serve |
| 9:30–10:00 | Riepilogo e anticipo della puntata 3 | Abbiamo i dati, manca chi può entrarci |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Nella prima puntata abbiamo creato tre applicazioni che si avviano e si parlano, ma non sanno ancora
nulla: non hanno un posto dove tenere i dati. Oggi creiamo il database, con tutte le tabelle di contabilità, clienti
e scadenze.

**Le tabelle erano già decise (1:00–2:30)**

Prima di scrivere il prompt guarda questo documento. Contiene i tracciati: diciotto tabelle e una vista, con i campi
e le regole. Lo abbiamo scritto e discusso prima di toccare il codice. È lì che abbiamo deciso, per esempio, che le
fatture sono una copia di quelle del programma di fatturazione, che i pagamenti si leggono da lì, e che una scadenza
non si chiude da sola.

Questo cambia il lavoro dell'assistente: non deve inventare uno schema, deve realizzarne uno già rivisto.

**Il prompt (2:30–4:00)**

Il prompt chiede cinque cose: un PostgreSQL locale, le migrazioni, lo schema tipizzato, i test e i comandi.

Guarda i vincoli. Primo: nessuna credenziale reale nel repository. Secondo: i test creano un database usa e getta e
lo eliminano, così non toccano mai i dati di sviluppo. Terzo, il più interessante: se l'SQL del documento contiene
un errore, va corretto nella migrazione e anche nel documento. Altrimenti documento e codice cominciano a dire cose
diverse, e dopo un mese non sai più a quale credere.

**Database e migrazioni (4:00–5:30)**

Ecco il risultato. Un file di Docker Compose avvia PostgreSQL. Le migrazioni sono due: la prima crea aziende e
utenti, la seconda tutte le tabelle di contabilità. L'assistente ha preso l'SQL dal documento e ha cambiato solo
l'ordine, perché una tabella non può citarne una che non esiste ancora.

Un comando, e il database nasce da zero. Lo rilancio: non succede nulla, perché le migrazioni già applicate non si
ripetono.

**Lo schema tipizzato (5:30–6:30)**

Il codice ha bisogno di conoscere le tabelle. Invece di riscriverle a mano una seconda volta, lo schema viene ricavato
dal database appena creato. Così c'è una sola fonte: l'SQL delle migrazioni. Il resto ne deriva.

**I test (6:30–8:30)**

Questa è la parte che preferisco. Ci sono diciotto test, e girano su un PostgreSQL vero.

Primo esempio: inserisco due clienti con la stessa partita IVA. Il secondo viene rifiutato, e a rifiutarlo è il
database, non il codice. Secondo esempio: una fattura da mille euro. Senza pagamenti risulta non pagata. Registro una
rata da quattrocento: risulta parziale, con seicento ancora aperti. Pago la seconda: risulta pagata. Nessuno ha
scritto quello stato: lo calcola una vista, quindi non può essere sbagliato rispetto ai movimenti.

Terzo esempio: provo a chiudere una scadenza senza dire perché. Rifiutato. La chiudo indicando l'evidenza: accettato.

Mettere queste regole nel database vuol dire che valgono per chiunque scriva i dati, oggi e tra un anno, persone o
agenti che siano.

**Un imprevisto (8:30–9:30)**

Durante l'installazione il gestore dei pacchetti ha bloccato gli script di alcuni componenti. È una protezione: un
pacchetto non può eseguire codice sul tuo computer senza permesso. L'assistente non ha autorizzato tutto: ha
autorizzato soltanto il pacchetto che serviva. È un dettaglio, ma è il tipo di scelta che vuoi vedere.

**Chiusura (9:30–10:00)**

Ricapitoliamo: database, migrazioni, schema tipizzato e diciotto test verdi. I dati ora hanno una casa, ma chiunque
potrebbe entrarci. Nella prossima puntata costruiamo l'accesso del proprietario. A presto.
