# Puntata 10 — La posta in sola lettura

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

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

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
