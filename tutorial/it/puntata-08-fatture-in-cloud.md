# Puntata 8 — Il primo collegamento reale: Fatture in Cloud

Durata prevista: circa 10 minuti.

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

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, pagina Fatture con "In arrivo" | Il primo servizio vero: solo lettura |
| 0:50–2:10 | Prompt 1, le "decisioni già prese" | Prima si legge la documentazione, poi si decide, poi si scrive |
| 2:10–3:40 | Il fornitore e il Tool Gateway, la prova senza permesso | Senza permesso non parte nessuna richiesta |
| 3:40–5:00 | Il lavoro in coda, due importazioni di fila | Ripetibile: nessun doppione, niente si cancella |
| 5:00–6:30 | Prompt 2, la fattura con ritenuta | Il difetto trovato dall'agente e la regola delle rate |
| 6:30–8:10 | Prompt 3: `/fatture`, scheda, importazioni, stato del collegamento | L'interfaccia mostra, non calcola |
| 8:10–9:10 | Prompt 4: dalla scadenza alla fattura | Chi costruisce la pagina trova i buchi dell'API |
| 9:10–10:00 | Cosa resta da fare sull'account vero, anticipo della puntata 9 | Codice pronto non vuol dire provato |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Fino a oggi tutti i dati li abbiamo inseriti a mano. In questa puntata il sistema si collega per la
prima volta a un servizio vero: Fatture in Cloud, dove stanno le fatture emesse e ricevute. Solo in lettura: il
sistema guarda, non scrive. Ed è il primo banco di prova per il Governor e il Tool Gateway della puntata scorsa.

**Prima le decisioni (0:50–2:10)**

Guarda com'è fatto il primo prompt. Prima di scriverlo l'assistente ha letto la documentazione del servizio e mi ha
riferito cosa espone: ogni fattura porta le sue rate, con importo, scadenza, stato e data di pagamento. Solo dopo
abbiamo scritto il prompt, e la parte più lunga non è "cosa fare": è "decisioni già prese". Sola lettura. Ogni
chiamata passa dal Tool Gateway. La chiave la legge solo il worker. Rifare un'importazione non crea doppioni. Gli
importi sono decimali esatti. Nessuna prova chiama il servizio vero.

Chi scrive il codice è un agente; le decisioni restano a monte, scritte.

**Il fornitore e il permesso (2:10–3:40)**

Il fornitore è il pezzo che parla con Fatture in Cloud. Sa fare due sole operazioni: elencare i documenti emessi ed
elencare quelli ricevuti. Non c'è un comando generico, e non legge campi che non servono: niente IBAN.

Ogni pagina di risultati è un'azione dell'agente amministrativo, valutata dal Governor. Guarda questa prova: l'agente
non ha il permesso. L'importazione si ferma, scrive "permesso mancante" e non parte nessuna richiesta verso il
servizio. Il permesso lo concede solo il proprietario, dalla pagina Impostazioni.

**Un lavoro ripetibile (3:40–5:00)**

L'importazione è un lavoro in coda. Può essere eseguito due volte, perché una coda non garantisce il contrario.
Quindi deve dare lo stesso risultato. Lancio l'importazione due volte: la seconda non cambia nulla. Ogni documento
viene confrontato con un'impronta di quello già salvato.

E niente si cancella. Una rata sparita dal servizio viene segnata come rimossa. Un documento che non c'è più viene
segnato come non più presente. Le rate non pagate, invece, generano da sole una scadenza: di incasso per le fatture
emesse, di pagamento per quelle ricevute.

**Il difetto della ritenuta (5:00–6:30)**

Alla consegna l'agente ha segnalato un problema che non gli avevo chiesto di cercare. Lo stato di pagamento
confrontava il pagato con il totale della fattura. Ma con la ritenuta d'acconto il cliente paga meno del totale, per
legge. Questa fattura da 1.220 euro, con una rata da 1.020 pagata, sarebbe rimasta "parziale" per sempre.

L'agente proponeva una colonna nuova. Io ho scelto diversamente: lo stato si calcola dalle rate. Almeno una rata
pagata e nessuna aperta: pagata. Una pagata e una aperta: parziale. Il secondo prompt è questa regola, con i casi di
prova scritti prima del codice.

**La pagina (6:30–8:10)**

Il terzo prompt costruisce la pagina. Due viste, emesse e ricevute. Per ogni documento: totale, dovuto, residuo e
stato. Quando dovuto e totale sono diversi la pagina li mostra entrambi e non prova a spiegare perché.

Le note di credito hanno un'etichetta loro e non sembrano un credito da incassare. Nella scheda le rate rimosse
restano visibili, barrate. L'unica cosa che si può modificare è il collegamento a un contratto o a un abbonamento.

E poi le importazioni: il pulsante "Importa ora", il registro con esito e conteggi, e lo stato del collegamento detto
in modo onesto. Chiave non configurata, permesso non concesso, pronto. La chiave non compare mai.

**Dalla scadenza alla fattura (8:10–9:10)**

Costruendo la pagina, il secondo agente ha trovato tre buchi nell'API. Il più importante: una scadenza nata da una
rata non portava alla fattura. Avevamo una regola, ogni scadenza porta al record da cui nasce, e qui non valeva. Il
quarto prompt la ripristina, e intanto corregge il titolo delle note di credito e la ricerca per nome.

È un buon motivo per far costruire l'interfaccia a un agente diverso da quello che ha scritto l'API: guarda il lavoro
con occhi nuovi.

**Chiusura (9:10–10:00)**

Una cosa va detta chiaramente: questo codice non ha mai parlato con l'account vero. Tutte le prove usano un servizio
finto che risponde come la documentazione descrive. Per la prima importazione reale mancano tre passi miei: creare
una chiave di sola lettura, scriverla nel file delle impostazioni dal mio terminale e concedere il permesso
all'agente. Poi una finestra breve, per guardare cosa arriva.

Nella prossima puntata passiamo alle provvigioni. A presto.
