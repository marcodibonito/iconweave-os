# Puntata 26 — Il modello lo scegli tu

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il software non dipende più da un modello AI preciso. Per ogni agente il proprietario sceglie
il modello da un catalogo, nelle Impostazioni. Il codice sa quali dati tocca ogni compito e dove ogni modello li
tratterebbe: se non combaciano, la scelta è respinta. Il proprietario può forzarla con un motivo, e la forzatura
resta scritta e scade dopo 30 giorni. Il primo fornitore collegato è Anthropic, con l'API diretta e con AWS Bedrock.
Nessun agente chiama ancora un modello: si costruiscono le fondamenta.

## Prompt ottimizzati

### Prompt 1 — Regole, database e adattatore Anthropic

Origine: richiesta del proprietario del 17/11/2026 («Inizia a realizzare il primo blocco dei modelli per agente»),
sulla proposta scritta nella scheda D03 (`docs/schede-decisione-D03-D06.md`), con due decisioni del proprietario: la
classe dei dati la fissa il codice, con «Forza» del proprietario; la forzatura scade dopo 30 giorni. Il progetto di
dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Prepara le fondamenta dei modelli per agente: regole pure, database e adattatore Anthropic. Nessuna chiamata vera a
un modello, nessun agente che ne usi uno.

1. Regole pure in packages/core: quattro classi di dati (pubblici, interni, riservati, personali), tre regioni
   (locale, UE, Stati Uniti) e quali regioni ammette ogni classe (riservati e personali solo locale o UE). Un elenco
   dei compiti, ognuno con il suo agente e la sua classe fissata nel codice. La regione di un modello la calcola il
   codice dalla strada usata (API diretta: Stati Uniti; Bedrock: UE solo con regione europea e profilo europeo),
   mai dichiarata a mano. La decisione su una chiamata è una funzione pura: ammessa, ammessa con forzatura o negata,
   con un codice.
2. Database: catalogo dei modelli (strada e identificativo immutabili, prezzi con la data), assegnazioni per agente a
   versioni in sola aggiunta, forzature (motivo obbligatorio, scadenza a 30 giorni imposta dal database, revoca),
   registro delle chiamate, nuovi tipi di evento d'audit, tre nuovi attori di sistema (CEO, CTO, Ricerca) senza
   permessi. Ogni vincolo ha la sua prova.
3. Adattatore: un'interfaccia comune per i fornitori e la prima realizzazione per Anthropic (API diretta e Bedrock)
   con l'SDK ufficiale, risposte controllate con uno schema, errori tradotti in codici nostri, rifiuti riconosciuti.
   Una porta d'ingresso unica per le chiamate che rilegge assegnazione e forzature, controlla arresto di emergenza e
   classe dei dati, registra la chiamata e non tiene transazioni aperte durante la chiamata di rete. Un fornitore
   finto per le prove. Le chiavi le legge solo il worker.

Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

### Prompt 2 — Contratti e API

Origine: stessa richiesta del proprietario del 17/11/2026; seconda parte del primo blocco. Eseguito da un agente con
il modello Opus 5.5.

```text
Esponi i modelli per agente nell'API del proprietario, sotto la sua sessione.

- Catalogo: elenco, inserimento, modifica dei soli campi ammessi; la strada e il modello non cambiano mai (se
  cambiano, è una voce nuova).
- Compiti: elenco con agente, classe dei dati e regioni ammesse.
- Assegnazioni: stato per agente con l'esito di ogni compito (ammesso, forzato, negato), storia, cambio con la
  versione attesa. Se un compito non ammette il modello, la risposta è un rifiuto con l'elenco esatto dei compiti in
  violazione e nulla cambia. Con «forza», motivo obbligatorio e l'elenco confermato deve coincidere con quello
  calcolato: assegnazione, forzature e audit nella stessa transazione.
- Forzature: elenco, revoca immediata, rinnovo con un motivo nuovo.
- Registro delle chiamate a pagine, e lo stato dei collegamenti dichiarato dal worker (mai valori delle chiavi).

Schemi Zod in packages/contracts. Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

### Prompt 3 — La pagina «Modelli»

Origine: stessa richiesta del proprietario del 17/11/2026; terza parte del primo blocco. Eseguito da un agente con il
modello Opus 5.5.

```text
Aggiungi alle Impostazioni l'ottava scheda, «Modelli».

- Per ogni agente: modello, modello di riserva, livello di ragionamento e i suoi compiti con la classe dei dati e
  l'esito in parole. Cambio del modello con la versione attesa.
- Se un compito non ammette il modello scelto, un messaggio dice quale compito, quali dati e dove li tratterebbe il
  modello, con due scelte: «Annulla» e «Forza». «Forza» chiede il motivo e una seconda conferma che ripete compito,
  dati, modello e regione.
- Forzature attive segnalate da una fascia, qui, nella scheda dell'agente e nel riepilogo delle Impostazioni, con la
  scadenza; revoca e rinnovo. In Home, in «Da guardare», le forzature scadute che oggi bloccano le chiamate.
- Catalogo con la regione calcolata, prezzi con la data e inserimento di una voce nuova; registro delle chiamate a
  pagine; stato dei collegamenti.

Testi in italiano, nessun dato inventato. Verifica: typecheck, build, prove; prova nel browser. Riferisci l'esito
reale.
```

## Scaletta

- **0:00–0:50** · Il problema: gli agenti avranno bisogno di un modello, ma quale? Oggi uno, domani un altro.
- **0:50–2:00** · L'idea: il software non sceglie il modello, lo sceglie il proprietario per ogni agente. Il codice
  controlla una cosa sola: dove finiscono i dati.
- **2:00–3:30** · Classi dei dati e regioni. Sei compiti con la classe fissata nel codice. La regione si calcola dalla
  strada, non si dichiara.
- **3:30–4:30** · Il database: catalogo, assegnazioni a versioni, forzature con scadenza imposta da PostgreSQL,
  registro delle chiamate.
- **4:30–5:45** · La porta delle chiamate: lettura breve, decisione pura, riga scritta prima della rete, riserva solo
  per errori transitori, arresto di emergenza.
- **5:45–6:45** · L'API: il rifiuto con l'elenco esatto dei compiti, la forzatura confermata sullo stesso elenco.
- **6:45–9:00** · Nel browser: la scheda «Modelli», il pannello «Annulla / Forza», il motivo, la seconda conferma, le
  fasce delle forzature. Il difetto trovato provando la demo.
- **9:00–10:00** · Che cosa manca: nessun agente chiama ancora un modello; il secondo blocco porterà altri fornitori,
  gli aggregatori e il budget.

## Testo completo

Fin qui il sistema ha letto fatture, posta e calendario, ha mandato email e notifiche. Ma nessun agente ha ancora
pensato. Per pensare serve un modello di intelligenza artificiale, e qui nasce una domanda scomoda: quale? Oggi ce n'è
uno che va bene per scrivere codice, uno che costa meno per smistare la posta, uno che tiene i dati in Europa. Fra sei
mesi la lista sarà diversa.

Per questo la scelta che facciamo oggi è di non sceglierlo nel codice. Il software non sa quale modello userà il CEO
o il CTO. Lo decide il proprietario, agente per agente, da una pagina delle Impostazioni. Il codice si occupa di una
cosa sola, che però non si può lasciare al caso: dove finiscono i dati.

Partiamo dalle regole, che stanno in `packages/core` e sono codice puro, senza database e senza rete. I dati hanno
quattro classi: pubblici, interni, riservati e personali. I modelli possono lavorare in tre posti: sul nostro
computer, in Europa o negli Stati Uniti. La regola è semplice: i dati riservati e quelli personali vanno solo in
locale o in Europa.

Poi ci sono i compiti. Sono sei, e ognuno ha la sua classe scritta nel codice: il briefing del CEO tocca dati
riservati, lo smistamento della posta del CMO tocca dati personali, la ricerca dell'R&D solo dati pubblici. Non è una
casella che si cambia dall'interfaccia: se un compito cambia natura, si cambia il codice, con una revisione.

E la regione del modello? Anche quella non si scrive a mano. La calcola il codice dalla strada usata. L'API diretta di
Anthropic è negli Stati Uniti. Bedrock di Amazon è in Europa solo se la regione AWS comincia con «eu» e l'identificativo
del modello è quello europeo; in ogni altro caso vale Stati Uniti. Se qualcosa non torna, il codice sceglie la risposta
più prudente.

Con questi tre ingredienti la decisione su una chiamata è una funzione pura: ammessa, ammessa perché forzata, oppure
negata con un codice. Nessun modello decide se un modello può essere usato: è la regola numero uno del progetto.

Il database ospita cinque tabelle nuove. Il catalogo dei modelli, dove strada e identificativo non cambiano mai: se
cambiano, è una voce nuova. Le assegnazioni per agente, in sola aggiunta, ognuna con la sua versione. Le forzature.
Il registro delle chiamate. E lo stato dei collegamenti, che dichiara il worker. Nascono anche tre attori di sistema,
CEO, CTO e Ricerca, senza alcun permesso.

Le forzature meritano un minuto. Il proprietario ha deciso così: se un compito non ammette il modello scelto, il
messaggio non dice solo «no». Offre due strade, «Annulla» e «Forza». Forzare chiede un motivo e una seconda conferma.
La forzatura vale per quell'agente, quel compito e quella voce del catalogo, resta nell'audit, e scade dopo trenta
giorni. Trenta giorni esatti, settecentoventi ore, e la scadenza la impone anche PostgreSQL, non solo il codice.
Si rinnova solo con un motivo nuovo. E soprattutto: forzare non rende lecito il trattamento. Servono comunque l'accordo
con il fornitore e la valutazione d'impatto. La forzatura dice soltanto: so cosa sto facendo, e me ne prendo la
responsabilità.

Poi l'adattatore. C'è un'interfaccia comune per tutti i fornitori e la prima realizzazione è per Anthropic, con l'SDK
ufficiale, sia diretta sia su Bedrock. Le risposte sono controllate con uno schema, gli errori tradotti nei nostri
codici, i rifiuti del modello riconosciuti.

Sopra c'è la porta d'ingresso, il `ModelGateway`. Ogni chiamata passa di lì. Prima legge in una transazione breve
l'arresto di emergenza, l'agente, l'assegnazione e le forzature. Poi decide con la funzione pura. Se la chiamata
parte, scrive la riga nel registro prima di andare in rete, e durante la chiamata non tiene aperta nessuna
transazione. Se il modello principale è sovraccarico, ha un limite o non risponde, prova la riserva. Se invece l'errore
è di altro tipo, si ferma: non riprova alla cieca. E il testo della richiesta e della risposta non viene salvato.

L'API espone tutto questo al proprietario. Il punto più interessante è il cambio del modello. Se un compito non lo
ammette, l'API risponde con un rifiuto che contiene l'elenco esatto dei compiti in violazione, e non cambia nulla.
Per forzare bisogna rimandare la richiesta con il motivo e con quello stesso elenco: se nel frattempo è cambiato,
la forzatura non passa. Assegnazione, forzature e audit si scrivono nella stessa transazione.

Vediamolo nel browser. Nelle Impostazioni c'è l'ottava scheda, «Modelli». Per ogni agente vediamo il modello, la
riserva, il livello di ragionamento e la tabella dei compiti, con la classe dei dati e l'esito in parole. Scelgo per il
CMO un modello sull'API diretta, cioè negli Stati Uniti, e salvo. Ecco il pannello: due compiti non lo ammettono, le
bozze delle offerte e lo smistamento della posta, perché toccano dati personali. Posso annullare. Oppure premo
«Forza»: compare il campo del motivo. Scrivo il motivo, e la seconda conferma ripete compito, dati, modello e regione,
prima di «Forza per 30 giorni».

Provando questa pagina ho trovato due difetti. Nella demo i modelli inventati non avevano identificativi validi, e il
salvataggio si fermava prima del pannello. E dopo la conferma il pannello restava aperto con il campo vuoto. Li hanno
corretti gli agenti, e ognuno ha la sua prova automatica, così non tornano. È il motivo per cui ogni consegna si guarda
anche con gli occhi, non solo con i test.

Le forzature attive si vedono in una fascia, qui, nella scheda dell'agente e nel riepilogo delle Impostazioni, con la
data di scadenza. Quelle scadute che oggi bloccano le chiamate compaiono anche in Home, in «Da guardare».

Che cosa manca? Molto, e va detto. Nessun agente chiama ancora un modello, e nessuna chiamata vera è stata fatta. Il
fornitore scelto, la decisione D03, resta aperto. Nel prossimo blocco arriveranno un adattatore compatibile con
OpenAI, che apre la porta anche agli aggregatori come OpenRouter, la prenotazione del budget, il confronto tra modelli
e un avviso su Telegram quando una forzatura sta per scadere. Ma da oggi, quando un agente penserà, sapremo con quale
modello, dove, e perché.
