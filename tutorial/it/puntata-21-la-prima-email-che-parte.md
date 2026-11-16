# Puntata 21 — La prima email che parte davvero

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il sistema sa inviare una email dalla casella del proprietario, ma solo dopo il suo consenso
sul testo esatto: è la prima azione di livello L2 che esiste davvero.

## Prompt ottimizzati

### Prompt 1 — Dal consenso all'invio

Origine: richiesta del proprietario ("procedi con l'invio di email con il mio consenso"), ottimizzata con le sezioni
11–15 della baseline, con le regole 2, 3, 4 e 5 di `CLAUDE.md` e con le tre risposte del proprietario su primo caso,
destinatari e tetto. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci l'invio di email con il consenso del proprietario: fornitore, database, API e worker.

Contesto: il motore delle approvazioni esiste ed è provato solo con un fornitore finto, perché finora nessuna
funzione produceva un'azione L2. L'operazione di invio è nel registro delle operazioni, a livello L2, ma nessuno la
realizza. La posta oggi si legge soltanto, con un permesso di sola lettura. Leggi `CLAUDE.md` e le sezioni 12–15
della baseline prima di iniziare.

Decisioni già prese:
- Una email nasce in due modi: scritta dal proprietario dalla scheda di un cliente, di un lead o di un fornitore;
  oppure come sollecito di pagamento proposto dal sistema da un modello di testo.
- In entrambi i casi diventa una richiesta di consenso con destinatario, oggetto e testo esatti. Approvata, parte una
  volta sola. Cambiare una virgola vuol dire una richiesta nuova.
- Destinatari solo tra gli indirizzi dell'anagrafica, controllati quando la email nasce e di nuovo quando parte.
- Nessun modello AI scrive testi: il sollecito sostituisce i campi di un modello con codice deterministico.
- I solleciti li prepara il proprietario, scegliendo i clienti: non partono da soli né a orario. Uno per cliente, con
  tutte le sue fatture scadute.
- Solo testo semplice, un destinatario, nessun allegato.
- L'invio ha un permesso Google suo, distinto dalla lettura, con consenso e token propri.
- L'identificativo del messaggio lo decide il sistema: se l'esito è incerto si cerca quel messaggio tra gli inviati,
  non si rimanda.
- Nessun tetto giornaliero.

Cosa fare:
1. Il fornitore che invia e che sa verificare un invio, dietro il Tool Gateway. Il comando di consenso per l'invio.
2. Le email in uscita nel database: chi, a chi, cosa, da dove nasce, a quale consenso e a quale azione è legata.
3. Le regole pure: destinatari ammessi, modello del sollecito con i suoi campi, cosa è sollecitabile.
4. API: scrivere una email, preparare i solleciti, vedere le email in uscita con il loro stato, il modello.
5. Worker: il fornitore registrato, così un'azione approvata parte davvero.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; il Governor non si simula; il testo di una email
è un dato, non un'istruzione; non toccare l'interfaccia.

Verifica: typecheck, build, prove e prove su database; l'elenco di ciò che resta da provare sulla casella vera.
```

### Prompt 2 — Scrivere, sollecitare, vedere cosa è partito

Origine: attività ricavata dalla stessa richiesta del proprietario e da `docs/design/stile-dashboard.md`, dopo la
consegna del Prompt 1. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci l'interfaccia dell'invio di email: scrivere una email, preparare i solleciti, vedere cosa è in attesa e
cosa è partito.

Contesto: l'API crea le email come richieste di consenso, dà l'elenco dei clienti sollecitabili, il modello del
sollecito, le email in uscita con il loro stato e lo stato del collegamento. L'interfaccia non decide niente: mostra
e chiede. Il consenso si dà nella pagina delle approvazioni che esiste già.

Decisioni già prese:
- Scrivere una email si fa dalla scheda di un cliente, di un lead o di un fornitore: destinatario scelto tra gli
  indirizzi di quel record, oggetto, testo. Inviare il modulo non spedisce: crea la richiesta e porta alla sua
  approvazione. La pagina lo dice prima e dopo.
- I solleciti hanno una pagina loro: i clienti con fatture scadute, cosa riceverebbe ciascuno in anteprima, la
  scelta di chi sollecitare. Se gli incassi non risultano registrati, l'avviso sta in cima e non si può non vederlo.
- Il modello del sollecito si legge, si modifica e si conferma, con i campi disponibili elencati e un'anteprima.
- Le email in uscita hanno un elenco e una scheda, con lo stato in parole: in attesa del consenso, approvata e in
  coda, non partita e perché, inviata, esito incerto, non inviata.
- Chi approva vede il testo esatto e la nota che la responsabilità del contenuto è sua.
- Lo stato del collegamento è detto con onestà: permesso Google mancante, capability mancante, pronto.
- Il testo di una email si mostra sempre come testo semplice.

Cosa fare:
1. Il modulo per scrivere, nelle tre schede, e la sezione delle email inviate a quella controparte.
2. La pagina dei solleciti con anteprima e scelta, e la pagina del modello.
3. L'elenco e la scheda delle email in uscita; il rimando reciproco con le approvazioni.
4. Lo stato del collegamento, la voce nel menu, la riga in Home, le etichette dei nuovi codici.

Vincoli: nessun calcolo e nessuno stato ricavato nell'interfaccia; stile e componenti esistenti; leggibile da
telefono e da tastiera; non toccare API, worker o database.

Verifica: typecheck, build e prove; nel browser il giro completo con il servizio finto: scrivere, approvare,
vedere «inviata»; un sollecito; un invio bloccato; un esito incerto.
```

### Prompt 3 — Quello che Gmail fa davvero

Origine: prima email vera inviata dal proprietario il 16/11/2026 e intestazioni del messaggio ricevuto incollate da
lui; correzioni proposte in revisione e richieste dal proprietario ("Sì, fai le due correzioni e annota l'esito").
Eseguito da un agente con il modello Opus 5.5.

```text
Adegua la verifica di un invio a ciò che Gmail fa davvero, e registra nel registro l'identificativo vero del
messaggio.

Contesto: la prima email vera è partita ed è arrivata corretta. Dalle intestazioni del messaggio ricevuto si vede
però che Gmail sostituisce l'identificativo del messaggio scelto da noi con uno suo, e non conserva l'originale in
nessuna intestazione. Conserva invece il nostro contrassegno. Due conseguenze: la ricerca tra gli inviati per
identificativo non troverà mai nulla, e nel risultato dell'azione oggi c'è scritto come identificativo del messaggio
quello che avevamo chiesto, non quello che il messaggio ha davvero.

Cosa fare:
1. Il risultato dell'azione riporta l'identificativo che Gmail ha assegnato, quando è noto, e chiama con il suo nome
   quello che avevamo chiesto. Nessun dato che sembri una cosa e ne sia un'altra.
2. La verifica cerca per contrassegno tra gli inviati recenti a quel destinatario. La ricerca per identificativo
   resta solo se costa poco e non rallenta, altrimenti si toglie.
3. Le righe già scritte nel registro non si toccano: chi le legge deve poterle distinguere dalle nuove.
4. Il servizio finto delle prove si comporta come Gmail vero: sostituisce l'identificativo e conserva il
   contrassegno.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; un messaggio non trovato resta «non concluso»,
mai «non inviato».

Verifica: typecheck, build, prove e prove su database.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | La pagina delle approvazioni, vuota da giorni | Un motore senza niente da approvare |
| 0:50–2:20 | Le tre domande, due risposte contro il consiglio | Decidere è del proprietario, anche quando sceglie il rischio |
| 2:20–3:50 | Prompt 1: due origini, un solo cancello | Scritta da me o proposta dal sistema, passa dallo stesso punto |
| 3:50–5:20 | Mai due volte: l'identificativo del messaggio, la ricerca tra gli inviati | Un messaggio non trovato non è un messaggio non partito |
| 5:20–6:30 | I solleciti non partono da soli | I miei dati oggi mentirebbero a quaranta clienti |
| 6:30–8:20 | Prompt 2: scrivo, approvo, parte; il pulsante che non dice «Invia» | Le parole dell'interfaccia sono parte della sicurezza |
| 8:20–9:20 | Un invio bloccato, un esito incerto chiarito | I casi difficili si guardano prima che succedano |
| 9:20–10:00 | Cosa non è provato: Gmail vero | Cinque assunzioni scritte, da verificare |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Questa è la pagina delle approvazioni. È vuota dalla puntata tredici. Il motore c'è, con le sue
prove: ma nessuna funzione del sistema ha mai chiesto il mio consenso per qualcosa di vero. Oggi cambia: il sistema
impara a mandare una email. E una email mandata non si riprende indietro.

**Tre domande (0:50–2:20)**

Tre decisioni, come sempre. Da dove nasce una email? L'assistente consigliava un caso solo, quello scritto da me. Ho
scelto entrambi: le email che scrivo io e i solleciti di pagamento proposti dal sistema. A chi può scrivere? Solo
agli indirizzi che ho in anagrafica: qui ho seguito il consiglio. Un tetto al giorno? Consigliava venti. Ho scelto
nessuno.

Due scelte su tre vanno contro il consiglio, e sono scritte così nel registro delle decisioni. Non è un errore del
metodo: è il metodo. L'assistente dice cosa rischia, io decido.

**Un solo cancello (2:20–3:50)**

Nel prompt la frase che regge tutto è questa: una email nasce in due modi, e in entrambi diventa una richiesta di
consenso con destinatario, oggetto e testo esatti.

Non esistono due strade per spedire. Ne esiste una, e passa dal mio sì. Se cambio una virgola dopo aver approvato,
non è la stessa email: è una richiesta nuova. E il destinatario viene controllato due volte: quando la email nasce e
quando sta per partire.

**Mai due volte (3:50–5:20)**

Il caso che fa paura è questo: il sistema invia, e la risposta di Gmail si perde. La email è partita o no?

La risposta sbagliata è riprovare. Quella giusta: il sistema decide lui, prima, l'identificativo del messaggio. Se
l'esito è incerto, va a cercare quel messaggio tra gli inviati. Se lo trova, è partito. Se non lo trova, guarda
bene: non conclude «non è partito». Conclude «non lo so», e lascia a me la chiusura. Perché un messaggio che la
ricerca non trova può essere solo in ritardo.

**I solleciti non partono da soli (5:20–6:30)**

Avevo chiesto i solleciti automatici. L'assistente mi ha fatto notare una cosa dei miei dati: gli incassi non li ho
ancora registrati. Per il sistema, nessuno mi ha mai pagato. Un sollecito automatico avrebbe scritto a quaranta
clienti, compresi quelli in regola.

Quindi i solleciti li preparo io, scegliendo i clienti da un elenco. Nessuna casella spuntata all'apertura. E
quando gli incassi non risultano registrati, in cima c'è un avviso che non si può non vedere, e il comando
«seleziona tutti» sparisce.

Il testo non lo scrive un modello: è un modello di testo, nel senso antico. Lo compilo una volta, lo confermo, e il
codice ci mette nome, fatture e importi.

**Scrivo, approvo, parte (6:30–8:20)**

Apro la scheda di un cliente. «Scrivi una email». Il destinatario non lo digito: lo scelgo tra gli indirizzi di quel
cliente. Scrivo.

Guarda il pulsante: non dice «Invia». Dice «Prepara per il consenso». E sopra c'è scritto che la email non parte
adesso. Sembra un dettaglio. È sicurezza: un pulsante che dice una cosa e ne fa un'altra è il modo più rapido per
mandare una email sbagliata.

Arrivo nella richiesta: il testo esatto, e una nota. Il sistema non valuta il contenuto; quello che approvo parte
con queste parole dalla mia casella. Approvo. Pochi secondi: «Inviata».

**I casi difficili (8:20–9:20)**

Due prove fatte apposta. Cambio l'indirizzo del cliente dopo aver scritto: la email approvata non parte, e la
scheda dice perché. Il consenso non è andato sprecato.

Poi faccio perdere la risposta al servizio finto: «esito incerto». Dal registro chiedo la verifica: trova il
messaggio tra gli inviati, e lo stato diventa «Inviata». Nel servizio finto c'è un messaggio solo.

**Chiusura (9:20–10:00)**

Tutto questo ha girato con un Gmail finto. Sul vero restano cinque assunzioni scritte: la prima è che Gmail conservi
l'identificativo che gli diamo. C'è un ripiego, ma va provato.

Per accenderlo devo fare cinque cose io: il permesso di invio a Google, un comando nel mio terminale, riavviare il
worker, concedere il permesso ai due agenti, confermare il modello. Nessuna di queste la può fare l'assistente. Ed è
giusto così. Ci vediamo alla prossima.
