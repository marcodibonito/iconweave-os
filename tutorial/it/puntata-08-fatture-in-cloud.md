# Puntata 8 — Il primo collegamento reale: Fatture in Cloud

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata fatture emesse, fatture ricevute e pagamenti arrivano da Fatture in Cloud in sola lettura,
passando dal Tool Gateway, e le rate non pagate compaiono da sole nello scadenzario.

## Prompt ottimizzati

### Prompt 1 — Leggere fatture e pagamenti da Fatture in Cloud

Origine: attività ricavata dal passo 5 dell'ordine di sviluppo in `CLAUDE.md`, dalla sezione 20 della baseline e da
`docs/proposta-dati-contabile-crm.md`, dopo la verifica della documentazione del servizio e il via libera del
proprietario. Eseguito da un agente con il modello Opus 5.5.

```text
Collega Fatture in Cloud in sola lettura: importa fatture emesse, fatture ricevute e pagamenti.

Contesto: Governor e Tool Gateway esistono e sono provati con un fornitore simulato. Le tabelle `invoices` e
`invoice_payments` sono una copia di ciò che sta in Fatture in Cloud. La documentazione del servizio è stata
verificata: ogni fattura espone le rate con identificativo, importo, scadenza, stato e data di pagamento. Leggi
`CLAUDE.md` e il documento dei tracciati prima di iniziare.

Decisioni già prese:
- Sola lettura: il sistema non scrive mai in Fatture in Cloud.
- Ogni chiamata passa dal Tool Gateway, a nome dell'agente amministrativo, che deve avere il permesso concesso dal
  proprietario. Senza permesso l'importazione si ferma e lo dice.
- La chiave del servizio sta in `.env` e la legge solo il worker. Non compare nei log né nell'interfaccia.
- L'importazione è un lavoro in coda, ripetibile: rifarla non crea doppioni. Un documento già importato si aggiorna;
  una rata sparita dal servizio si marca come rimossa, non si cancella.
- Gli importi diventano decimali esatti. Nessun arrotondamento silenzioso.
- Le rate non pagate generano scadenze di incasso o di pagamento; una rata pagata chiude la sua scadenza.
- Nessuna prova chiama il servizio vero: si usa un servizio finto che risponde come la documentazione descrive.
- Si rispettano i limiti di utilizzo del servizio, con le attese che esso indica.

Cosa fare:
1. Il fornitore per Fatture in Cloud, dietro l'interfaccia del Tool Gateway.
2. La coda dei lavori nel worker e il lavoro di importazione, avviabile dal proprietario e a orari fissi.
3. L'abbinamento di clienti e fornitori, l'aggiornamento di fatture e rate, la generazione delle scadenze.
4. Il registro di ogni importazione: quando, cosa ha letto, cosa ha cambiato, eventuali errori.
5. Gli indirizzi per avviare un'importazione, vederne l'esito e consultare fatture e rate.

Vincoli: test prima del codice; nessuna chiamata reale nelle prove; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ciò che resta da provare sull'account
vero.
```

### Prompt 2 — Lo stato di pagamento si calcola dalle rate

Origine: difetto segnalato dall'agente alla consegna del Prompt 1 e deciso in revisione. Eseguito da un agente con il
modello Opus 5.5.

```text
Correggi il calcolo dello stato di pagamento delle fatture: deve nascere dalle rate, non dal totale del documento.

Contesto: la vista `invoice_balances` confronta il pagato con il totale lordo della fattura. Con la ritenuta
d'acconto o lo split payment il cliente paga meno del lordo, per legge: quelle fatture resterebbero "parziali" per
sempre, anche a saldo avvenuto. Le rate che arrivano da Fatture in Cloud dicono invece quanto va davvero incassato o
pagato.

Regola decisa (rate valide = non rimosse e non stornate):
- pagato = somma delle rate pagate; residuo = somma delle rate non pagate;
- "pagata" se c'è almeno una rata pagata e nessun residuo;
- "parziale" se c'è almeno una rata pagata e resta un residuo;
- "non pagata" negli altri casi;
- senza nessuna rata valida la fattura è "non pagata" e il residuo è il totale del documento;
- la vista espone anche il dovuto (somma delle rate valide, oppure il totale se non ce ne sono).

Cosa fare:
1. Una migrazione nuova che ridefinisce la vista. Non modificare le migrazioni già scritte.
2. Rigenera lo schema tipizzato e adegua API e contratti che leggono la vista.
3. Prove, scritte prima: fattura con ritenuta saldata, split payment saldato, due rate di cui una pagata, rata
   stornata, rata rimossa, fattura senza rate, importi con i centesimi.

Vincoli: codice deterministico, importi esatti, nessuna cancellazione. Le note di credito restano fuori: non
compensarle con le fatture, segnala soltanto come si comportano con la regola nuova.

Verifica: typecheck, build, test e test sul database, con l'esito reale.
```

### Prompt 3 — La pagina delle fatture e delle importazioni

Origine: attività ricavata dal passo 5 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Fatture dell'interfaccia: oggi mostra "In arrivo", deve mostrare ciò che l'importazione ha letto.

Contesto: l'API espone fatture, rate, saldo calcolato, importazioni e stato del collegamento. L'interfaccia non
contiene logica di dominio: chiede all'API e mostra. Stile e componenti condivisi esistono già; le altre pagine
(scadenze, contratti) sono il modello da seguire.

Cosa fare:
1. `/fatture`: due viste, emesse e ricevute, con ricerca, filtro per stato di pagamento e pagine. Per ogni fattura:
   numero, data, controparte, totale, dovuto, residuo, stato, prossima scadenza.
2. Scheda della fattura: dati del documento, rate con stato e date, saldo, collegamento a un contratto o a un
   abbonamento (l'unica modifica ammessa), rimando alle scadenze generate e alla scheda di cliente o fornitore.
3. Importazioni: pulsante "Importa ora", elenco delle importazioni con esito, conteggi ed errori, dettaglio di una
   importazione. Mentre un'importazione è in corso il pulsante è spento e lo stato si aggiorna.
4. Stato del collegamento, detto in modo onesto: chiave non configurata, permesso non concesso (con rimando alla
   pagina degli agenti in Impostazioni), pronto. Mai un valore della chiave, nemmeno in parte.
5. Home: la scheda delle fatture con dati veri, se ce ne sono.

Vincoli: nessun dato inventato; stato di pagamento sempre dall'API, mai ricalcolato; documenti non più presenti nel
servizio segnalati, non nascosti; importi mostrati come arrivano, senza arrotondare; testi in italiano; nessuna
libreria nuova; non toccare API, worker né database: se manca qualcosa, segnalalo.

Verifica: typecheck, build e test; poi prova nel browser con API e interfaccia su porte libere e dati di prova
caricati nel database di sviluppo solo se li togli alla fine. Riporta l'esito reale.
```

### Prompt 4 — Dalla scadenza alla fattura

Origine: mancanze segnalate dall'agente alla consegna del Prompt 3 e decise in revisione. Eseguito da un agente con
il modello Opus 5.5.

```text
Chiudi tre mancanze emerse costruendo la pagina delle fatture.

Contesto: la regola è che ogni scadenza porta al record da cui nasce. Le scadenze nate dalle rate hanno come origine
la rata, non la fattura, quindi dallo scadenzario non si arriva al documento.

Cosa fare:
1. L'API delle scadenze restituisce, per quelle nate da una rata, anche l'identificativo della fattura; lo
   scadenzario, la Home e il calendario portano alla scheda della fattura. Nessuna modifica allo schema se basta una
   lettura in più.
2. Nel titolo di queste scadenze una nota di credito si chiama nota di credito, non fattura. Vale per le scadenze
   nuove e per quelle rigenerate dall'importazione; non riscrivere a mano quelle esistenti.
3. La ricerca delle fatture trova anche per nome della controparte, non solo per numero.

Vincoli: prove prima del codice; isolamento tra aziende invariato; nessuna chiamata al servizio vero.

Verifica: typecheck, build, test e test sul database, con l'esito reale.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
