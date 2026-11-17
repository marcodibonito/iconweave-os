# Puntata 28 — ChatGPT con l'abbonamento

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata, sul computer del proprietario, gli agenti possono usare il piano ChatGPT invece di una
chiave a consumo. L'accesso si fa dal browser con «Sign in with ChatGPT», la strada ufficiale di OpenAI per le app
ospitate in locale: un comando apre la pagina di OpenAI, il proprietario acconsente e l'app si registra da sola, senza
chiedere un codice a nessuno. Per l'abbonamento a Claude si spiega perché no: i termini di Anthropic lo vietano.
Nessun agente chiama ancora un modello.

## Prompt ottimizzati

### Prompt 1 — Accesso con il piano ChatGPT, adattatore e worker

Origine: richieste del proprietario del 17/11/2026 («inserisci anche la possibilità di collegare OpenAI e Anthropic
con gli abbonamenti in autenticazione tramite OAuth»; «verrà utilizzato in locale … realizza l'autenticazione»). La
parte Anthropic è esclusa perché i termini d'uso di Anthropic non ammettono l'abbonamento in applicazioni di terzi. Il
progetto di dettaglio, dalla documentazione ufficiale di OpenAI, lo ha scritto l'assistente. Eseguito da un agente
con il modello Opus 5.5.

```text
Aggiungi la strada «ChatGPT con l'abbonamento» (openai_chatgpt), solo con il flusso ufficiale «Sign in with ChatGPT»
per app ospitate in locale. Nessuna chiamata vera durante lo sviluppo.

1. Comando di accesso, da eseguire solo nel terminale del proprietario: in ascolto su 127.0.0.1 prima di aprire il
   browser, registrazione dinamica dell'app, PKCE, state e nonce nuovi, verifica del token d'identità con le chiavi
   pubblicate da OpenAI e del permesso di usare il piano. Salva le credenziali in un file fuori dal repository, con
   permessi 600 e scrittura atomica; non mostra mai un token.
2. Worker: legge il file, rinnova il token prima che scada sostituendo insieme token e refresh token, segnala «da
   riautorizzare» quando il rinnovo è definitivamente rifiutato, mai cancellare le credenziali per un errore di rete.
3. Adattatore: Responses API con stream attivo e store disattivato, istruzioni al posto del messaggio di sistema,
   risposta ricontrollata con lo schema; errori del piano tradotti nei nostri codici (limite d'uso: nessun nuovo
   tentativo con ChatGPT, si passa al modello di riserva dell'agente se c'è, altrimenti la chiamata non riesce).
4. Regole e database: regione Stati Uniti, nessuna configurazione nella voce, la nuova strada ammessa dai vincoli.

Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

### Prompt 2 — API e pagina «Modelli»

Origine: stesse richieste del proprietario del 17/11/2026; seconda parte. Eseguito da un agente con il modello
Opus 5.5.

```text
Porta la strada «ChatGPT con l'abbonamento» nell'API e nella pagina «Modelli».

- Catalogo: la voce non ha campi di configurazione; regione Stati Uniti con il perché; nota sulla privacy (con Plus e
  Pro nessun accordo sul trattamento dei dati, con Business sì).
- Collegamenti: autorizzato, da riautorizzare o non configurato, con il comando da eseguire nel proprio terminale.
- Spiegazione fissa: l'abbonamento a Claude non si collega, perché Anthropic lo vieta nelle applicazioni di terzi.
- Demo in /anteprima-stile.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:30** · La richiesta: usare gli abbonamenti invece delle chiavi a consumo. Perché per Claude la risposta è
  no: i termini di Anthropic.
- **1:30–3:00** · Per ChatGPT c'è una porta ufficiale: «Sign in with ChatGPT» per app locali, con registrazione
  dinamica. Niente codici chiesti a mano, niente identità prese in prestito.
- **3:00–5:00** · Il comando di accesso: ascolto su 127.0.0.1, browser, PKCE, state e nonce, verifica del token
  d'identità, permesso di usare il piano. Nessun token sullo schermo.
- **5:00–6:30** · Dove stanno le credenziali e perché non nel `.env`: file fuori dal progetto, permessi 600, rinnovo
  ogni ora, «da riautorizzare».
- **6:30–7:30** · L'adattatore: Responses API, stream sì e store no, limite d'uso del piano e modello di riserva.
- **7:30–9:15** · Nel browser: la voce nel catalogo, le note, lo stato «da riautorizzare», la riga in Home.
- **9:15–10:00** · Che cosa resta: il primo accesso vero lo fa il proprietario; privacy e piani.

## Testo completo

Oggi il proprietario ha chiesto una cosa molto pratica: invece di pagare i modelli a consumo con una chiave, usare gli
abbonamenti che già ha, ChatGPT e Claude, con l'accesso dal browser, come fanno alcuni programmi open source.

La prima risposta è stata un no, e va spiegata. Per Claude, Anthropic ha scritto nei suoi termini che l'accesso con
l'abbonamento, che sia Free, Pro o Max, vale solo per Claude.ai e Claude Code. Un'applicazione di terzi non può usarlo,
e da gennaio questi accessi vengono bloccati. Alcuni programmi lo facevano lo stesso, prendendo in prestito l'identità
di Claude Code: per un'azienda che vuole stare nelle regole non è una strada. Per Claude restano l'API diretta e
Bedrock, che abbiamo già. E la pagina lo dice, così la domanda non torna.

Per ChatGPT invece c'è una porta ufficiale. OpenAI la chiama «Sign in with ChatGPT» e la offre alle app open source o
ospitate in locale, come la nostra oggi. La cosa interessante è la registrazione dinamica: l'app non deve chiedere
prima un codice a OpenAI. Si presenta con un identificativo generico, il proprietario acconsente nel browser e OpenAI
le rilascia un identificativo tutto suo. Niente identità prese in prestito da altre app.

Il comando si chiama `pnpm chatgpt:setup` e si lancia solo nel proprio terminale. Prima si mette in ascolto su
127.0.0.1, poi apre il browser. Ogni tentativo ha uno state e un nonce nuovi, e il codice è protetto con PKCE. Quando
il browser torna, il comando scambia il codice, verifica la firma del token d'identità con le chiavi pubblicate da
OpenAI e controlla una cosa precisa: che tra i permessi concessi ci sia quello di usare il piano. Alla fine stampa
solo con quale account è entrato e dove ha salvato le credenziali. Nessun token sullo schermo.

Dove vanno quelle credenziali? Fin qui la regola era: i segreti stanno nel file `.env`. Ma questi token durano un'ora
e ogni rinnovo ne porta uno nuovo, anche per il rinnovo stesso. Riscrivere il `.env` ogni ora non ha senso, e il
database non è il posto per un token. Quindi un file a parte, fuori dal progetto, leggibile solo dall'utente, scritto
in modo che un'interruzione non lo rovini mai. È un'eccezione dichiarata nel registro delle decisioni, in attesa del
gestore dei segreti.

Il worker rinnova il token prima che scada, uno alla volta anche se i processi sono più di uno. Se OpenAI rifiuta il
rinnovo per sempre, il worker toglie i token e segna «da riautorizzare»: le chiamate si fermano senza nemmeno contattare
OpenAI. Se invece il problema è la rete, non tocca nulla e riprova più tardi.

L'adattatore parla con la Responses API, sempre in streaming e senza conservare nulla sui server di OpenAI, come
chiede la documentazione. La risposta si ricontrolla con il nostro schema. E quando l'uso incluso nel piano finisce,
non si riprova con ChatGPT: si passa al modello di riserva dell'agente, se c'è, con le solite regole sui dati.

Vediamolo nel browser. Nel catalogo la voce «ChatGPT con l'abbonamento» non ha campi da compilare, ma un elenco di
note: i prezzi partono da zero, è un'anteprima per app locali, con Plus e Pro non c'è un accordo sul trattamento dei
dati, i dati vanno negli Stati Uniti. Nei collegamenti lo stato è chiaro: autorizzato, da riautorizzare o non
configurato, con il comando da lanciare. E se la strada è da riautorizzare e un agente la usa, la Home lo segnala in
«Da guardare».

Che cosa resta? Il primo accesso vero lo farà il proprietario, nel suo terminale. E una cosa da tenere a mente: con
la regione Stati Uniti, il piano ChatGPT va bene per il codice e la ricerca; per i dati personali serve una forzatura,
oppure un modello europeo o locale.
