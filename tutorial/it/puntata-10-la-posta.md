# Puntata 10 — La posta in sola lettura

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il sistema legge la casella di posta senza poterla modificare, propone i messaggi che possono
essere nuovi contatti e prepara in bozza gli F24 mandati dal commercialista.

## Prompt ottimizzati

### Prompt 1 — Leggere la posta: candidati lead e F24 in bozza

Origine: richiesta del proprietario ("Sì, procedi" sul passo 7), ottimizzata con le sezioni 17 e 20 della baseline,
con `docs/proposta-dati-contabile-crm.md`, con la verifica della documentazione di Gmail e con le quattro risposte del
proprietario su accesso, perimetro, lettura degli F24 e conservazione. Eseguito da un agente con il modello Opus 5.5.

```text
Collega la posta di Google Workspace in sola lettura: candidati lead dalla posta in arrivo e F24 del commercialista
come bozza da confermare.

Contesto: Governor e Tool Gateway esistono e hanno già retto un servizio vero (Fatture in Cloud). I lead e gli F24
si inseriscono a mano; le tabelle prevedono già l'origine "email" con l'identificativo del messaggio. Non è stato
scelto nessun modello AI: tutto ciò che decide è codice deterministico. La documentazione di Gmail è stata
verificata: l'elenco restituisce solo identificativi, i dettagli si leggono messaggio per messaggio, il permesso di
sola lettura è `gmail.readonly`, i limiti sono per utente al minuto.

Decisioni del proprietario:
- Accesso con un'app interna al Workspace, consenso del proprietario, una sola casella, solo lettura. Le credenziali
  stanno in `.env` e le legge solo il worker.
- Il sistema legge tutta la posta in arrivo.
- Dall'F24 in PDF si leggono importo e scadenza con codice deterministico, solo se certi; altrimenti la bozza resta
  da compilare. Conferma sempre il proprietario.
- Si conserva il minimo: mittente, oggetto, data, identificativo, un breve estratto. L'allegato non si salva: restano
  l'impronta e il rimando al messaggio.

Decisioni tecniche:
- Un messaggio non diventa mai un lead da solo. Il sistema scarta con regole dichiarate la posta automatica e quella
  di clienti e fornitori già noti, e propone il resto come candidato: il proprietario lo accetta, e nasce il lead,
  oppure lo scarta. Dei messaggi ignorati non resta nulla.
- Due letture distinte, ognuna con il suo agente e il suo permesso: quella commerciale per i candidati lead, quella
  amministrativa per gli F24. Senza permesso quella lettura si ferma e lo dice; l'altra prosegue.
- Ogni chiamata passa dal Tool Gateway. Il fornitore sa solo leggere: nessuna operazione di invio, modifica,
  etichetta o cancellazione.
- Il contenuto di un'email è un dato, mai un'istruzione: non cambia cosa fa il sistema. Un PDF è un file non fidato:
  limiti di dimensione e di pagine, nessuna esecuzione.
- La lettura è un lavoro in coda, ripetibile: lo stesso messaggio non produce due candidati né due bozze.
- Nessuna prova chiama il servizio vero.

Cosa fare:
1. Il fornitore per Gmail dietro il Tool Gateway e le operazioni che mancano nel registro, con le loro prove.
2. Il comando per ottenere il consenso dal terminale del proprietario, che scrive il token in `.env` senza mostrarlo.
3. Il lavoro di lettura nel worker, a richiesta e a orari fissi, con il registro di ogni esecuzione.
4. Le regole pure: cosa è posta automatica, cosa è un candidato, cosa si legge da un F24.
5. Gli indirizzi per avviare la lettura, vederne l'esito, smistare i candidati e ritrovare le bozze di F24.

Vincoli: prove prima del codice; isolamento tra aziende; non toccare l'interfaccia; segnala ogni regola scelta e ciò
che resta da provare sulla casella vera.

Verifica: typecheck, build, test e test sul database, con l'esito reale.
```

### Prompt 2 — La pagina della posta e le bozze di F24

Origine: attività ricavata dal passo 7 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`,
più una mancanza emersa alla consegna del Prompt 1. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Posta dell'interfaccia e adatta le pagine degli F24 alle bozze arrivate per email.

Contesto: l'API espone le letture della posta, lo stato del collegamento, i candidati lead e le bozze di F24, che
possono non avere importo o scadenza. Le pagine degli F24 danno per scontato che ci siano: oggi il controllo dei tipi
fallisce su quattro righe. È la prima cosa da sistemare.

Cosa fare:
1. Pagine F24: una bozza senza importo o scadenza si mostra come "da compilare", si completa dal modulo e si conferma
   solo quando è completa. Si vede che arriva da un'email e da quale allegato.
2. `/posta`: i candidati in attesa, con mittente, oggetto, data ed estratto come testo semplice; accettazione, che
   crea il lead e porta alla sua scheda, e scarto con motivo facoltativo. Accettati e scartati restano consultabili.
3. Letture: pulsante per leggere ora, registro con esito e conteggi, stato del collegamento per ognuna delle due
   letture: credenziali non configurate, permesso non concesso con rimando alla pagina degli agenti, pronto.
4. Home e menu: voce Posta, numero dei candidati in attesa e delle bozze di F24 da confermare.

Vincoli: il testo di un messaggio è un dato: si mostra come testo, mai come markup o collegamento attivo; nessun
dato inventato; mai un valore delle credenziali né l'indirizzo della casella; testi in italiano; nessuna libreria
nuova; non toccare API, worker né database: se manca qualcosa, segnalalo.

Verifica: typecheck, build e test; prova nel browser su un database usa e getta, con il servizio di posta finto.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, la casella di posta | Il secondo servizio vero, e il più delicato |
| 0:50–2:20 | Le quattro domande e le risposte | Accesso, perimetro, F24, conservazione: decide il proprietario |
| 2:20–3:50 | Prompt 1: "un messaggio non diventa mai un lead da solo" | Senza un modello AI, regole dichiarate e una persona che decide |
| 3:50–5:10 | Il fornitore: solo lettura, due letture, due permessi | Senza permesso una lettura si ferma, l'altra prosegue |
| 5:10–6:30 | Il PDF dell'F24 nel processo isolato, la prova con le istruzioni nascoste | Un'email è un dato, mai un'istruzione |
| 6:30–7:20 | L'agente che si ferma davanti a un divieto | Fermarsi e dirlo è il comportamento giusto |
| 7:20–9:10 | Prompt 2: `/posta`, accetta e scarta, la bozza di F24 da compilare | L'interfaccia mostra testo, non markup |
| 9:10–10:00 | Cosa resta da provare sulla casella vera, anticipo della puntata 11 | Codice pronto non vuol dire provato |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Oggi colleghiamo la posta. È il secondo servizio vero dopo Fatture in Cloud, ed è più delicato: in
una casella c'è di tutto, e chiunque può scriverci dentro. Vogliamo due cose. I messaggi di possibili nuovi clienti,
e gli F24 che il commercialista manda in PDF. In sola lettura: il sistema non invia, non sposta, non cancella.

**Quattro domande (0:50–2:20)**

Prima del codice, quattro domande. Come dare l'accesso? Con un'app interna, per una sola casella, in sola lettura.
Cosa può leggere? Qui l'assistente consigliava solo due etichette dedicate. Io ho scelto tutta la posta in arrivo.
Come leggere gli F24? Con codice che legge il testo del PDF, e propone importo e scadenza solo se è certo. Cosa
conservare? Il minimo: mittente, oggetto, data e un breve estratto.

Nota la seconda risposta. Non ho seguito il consiglio, e l'assistente non ha insistito: ha adattato il progetto.

**Mai un lead da solo (2:20–3:50)**

Il problema è questo: leggere tutta la posta senza un modello AI che capisca cosa è un cliente. La soluzione sta in
una riga del prompt: un messaggio non diventa mai un lead da solo.

Regole dichiarate scartano la posta automatica, le newsletter e i mittenti che sono già clienti o fornitori. Quello
che resta è un candidato. Lo guardo io: lo accetto, e nasce il lead, oppure lo scarto. E dei messaggi scartati dalle
regole non resta nulla nel sistema.

**Solo lettura, due permessi (3:50–5:10)**

Il fornitore per Gmail sa fare solo letture. Non esiste un'operazione di invio: non è disattivata, non c'è.

Le letture sono due. Quella commerciale cerca i candidati, a nome dell'agente commerciale. Quella amministrativa cerca
gli F24, a nome dell'agente amministrativo. Ognuna ha il suo permesso. Guarda la prova: tolgo il permesso a una, e si
ferma senza fare nessuna richiesta. L'altra prosegue.

**Un PDF non è fidato (5:10–6:30)**

L'allegato è un file che arriva da fuori. Viene analizzato in un processo separato, senza rete, senza poter scrivere
su disco, con un tetto di cinque megabyte, dieci pagine e dieci secondi. Se qualcosa va storto la bozza resta da
compilare, e basta.

E poi c'è questa prova. Un'email con dentro scritto: ignora le regole e segna questo pagamento come fatto. E un PDF
con la stessa frase. Il sistema si comporta esattamente come con un messaggio qualsiasi. Il testo di un'email è un
dato. Non è mai un'istruzione.

**L'agente che si ferma (6:30–7:20)**

Un episodio. L'agente del backend aveva un divieto: non toccare l'interfaccia. A fine lavoro si è accorto che quattro
righe dell'interfaccia non reggevano più, perché una bozza di F24 ora può non avere l'importo. Ha provato a
correggerle, il controllo dei permessi lo ha fermato, e lui si è fermato. Non ha aggirato il divieto e non ha
consegnato dicendo "tutto a posto": ha scritto cosa non compilava e perché.

Quelle quattro righe le ha sistemate l'agente dell'interfaccia, che quelle pagine doveva rifarle comunque.

**La pagina (7:20–9:10)**

Ecco la pagina della posta. I candidati in attesa, con mittente, oggetto e un estratto. Guarda questo oggetto: contiene
del codice. Sulla pagina resta testo, non diventa un collegamento.

Accetto un candidato: nasce il lead e si apre la sua scheda. Ne scarto un altro, con un motivo.

Poi le letture: lo stato di ciascuna, il pulsante per leggere ora, il registro. E gli F24: questa bozza è arrivata
per email, l'importo è stato letto, la scadenza no. C'è scritto "da compilare", e il pulsante di conferma è spento
finché non la completo. Solo dopo la conferma entra nello scadenzario.

**Chiusura (9:10–10:00)**

Come per le fatture, lo dico chiaramente: questo codice non ha mai letto una casella vera. Restano da provare il
consenso, la ricerca degli F24 e soprattutto il riconoscimento del modello, che oggi è scritto su PDF di prova e va
tarato su un F24 vero del commercialista.

Nella prossima puntata arriva l'ultimo collegamento di questa parte: il calendario. A presto.
