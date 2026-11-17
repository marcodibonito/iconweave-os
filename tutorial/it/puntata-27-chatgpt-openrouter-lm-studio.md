# Puntata 27 — ChatGPT, OpenRouter e LM Studio

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il catalogo dei modelli non è più solo Anthropic. Si aggiungono tre strade che parlano la
stessa lingua, quella dell'API di OpenAI:
- **OpenAI**, cioè i modelli di ChatGPT usati dall'API;
- **OpenRouter**, un aggregatore che dà accesso a centinaia di modelli;
- **LM Studio**, che fa girare un modello sul computer, senza che i dati escano.

Per ogni strada il codice calcola dove finiscono i dati:
- OpenAI e OpenRouter sono negli Stati Uniti, salvo l'indirizzo europeo dichiarato nella voce;
- LM Studio è locale, solo su un indirizzo del computer stesso.

Le regole della puntata precedente valgono così come sono. Nessun agente chiama ancora un modello.

## Prompt ottimizzati

### Prompt 1 — Regole, adattatore compatibile OpenAI e worker

Origine: richiesta del proprietario del 17/11/2026 («voglio inserire anche la possibilità di utilizzare sia ChatGPT,
Openrouter e LLM Studio»). Il progetto di dettaglio, con le regioni ricavate dalla documentazione dei fornitori, lo ha
scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi tre strade al catalogo dei modelli: openai, openrouter, lmstudio, con un solo adattatore «compatibile
OpenAI» (SDK ufficiale openai, Chat Completions). Nessuna chiamata vera.

1. Regole pure: la configurazione di ogni strada è fissa nella voce e non contiene mai un indirizzo libero.
   - openai: endpoint «globale» (Stati Uniti) o «europeo» (eu.api.openai.com, UE).
   - openrouter: endpoint «globale» (Stati Uniti, instrada ovunque) o «europeo» (eu.openrouter.ai, UE).
   - lmstudio: regione locale. Il worker accetta come indirizzo solo un loopback (127.0.0.1, localhost, ::1).
   Moltiplicatori della cache per ogni strada, mai presi in prestito da Anthropic.
2. Database: una migrazione che ammette le nuove strade con le loro configurazioni, ognuna con la sua prova.
3. Adattatore: risposta vincolata a uno schema (json_schema) e controllata di nuovo con Zod; errori e rifiuti
   tradotti nei nostri codici; nessun nuovo tentativo dell'SDK. Su OpenRouter si chiede di non conservare i dati e
   nessun ripiego verso altri fornitori. Un fornitore finto per le prove.
4. Worker: registra una strada solo se trova la sua chiave (OPENAI_API_KEY, chiave del progetto europeo a parte,
   OPENROUTER_API_KEY; per LM Studio LMSTUDIO_BASE_URL, che deve essere un loopback, e la chiave facoltativa). Dichiara
   quali strade sono configurate, mai i valori.

Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

### Prompt 2 — API e pagina «Modelli»

Origine: stessa richiesta del proprietario del 17/11/2026; seconda parte. Eseguito da un agente con il modello
Opus 5.5.

```text
Porta le tre strade nuove nell'API e nella pagina «Modelli».

- Catalogo: inserimento di una voce con strada OpenAI, OpenRouter o LM Studio, campi che cambiano con la strada,
  errori accanto al campo; regione calcolata e mostrata in parole, con la sua spiegazione. Per l'endpoint europeo,
  spiega che servono il progetto europeo di OpenAI o il piano Business di OpenRouter.
- Collegamenti: stato delle tre strade nuove dichiarato dal worker, con i passi da fare e mai i valori.
- Nota fissa: l'abbonamento a ChatGPT non serve agli agenti, serve l'API di OpenAI.
- Demo in /anteprima-stile con una voce per strada.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · La richiesta: non solo Anthropic, anche ChatGPT, OpenRouter e LM Studio. Che cosa vuol dire
  davvero «ChatGPT» per un agente.
- **1:00–2:30** · Un solo adattatore per tre fornitori: parlano tutti la lingua dell'API di OpenAI.
- **2:30–4:30** · Dove finiscono i dati: indirizzo globale ed europeo, perché OpenRouter globale vale Stati Uniti,
  perché LM Studio è locale solo su un indirizzo del computer. Nessun indirizzo scritto nella voce.
- **4:30–6:00** · Le chiavi: una per l'endpoint globale e una per quello europeo; cosa succede se manca. Niente
  conservazione dei dati su OpenRouter.
- **6:00–8:30** · Nel browser: il catalogo con la regione e il perché, lo stato del collegamento per voce, il modulo
  che cambia con la strada, la nota su ChatGPT.
- **8:30–10:00** · Che cosa resta: nessuna chiamata vera, il budget e il confronto tra modelli.

## Testo completo

Nella puntata precedente il proprietario ha ottenuto di scegliere il modello di ogni agente. Ma il catalogo
conosceva un solo fornitore, Anthropic. La richiesta di oggi è chiara: voglio poter usare anche ChatGPT, OpenRouter
e LM Studio.

Prima una precisazione, perché è la domanda che fanno tutti. «ChatGPT» per un agente non è l'abbonamento che usiamo
nel browser. Plus, Pro o Business danno accesso all'app, non all'API. Un programma che parla con un modello ha bisogno
di una chiave dell'API di OpenAI, pagata a consumo. Lo scriviamo anche nella pagina, in modo che nessuno ci provi.

La buona notizia è che i tre fornitori parlano la stessa lingua. OpenAI ha inventato il formato delle sue
richieste, OpenRouter lo ha adottato per tutti i suoi modelli, e LM Studio lo imita sul nostro computer. Quindi basta
un solo adattatore: stesso codice, tre strade. Usa l'SDK ufficiale di OpenAI, chiede una risposta vincolata a uno
schema e poi la ricontrolla con il nostro schema, perché un modello locale può sbagliare. Gli errori diventano i
nostri codici, come per Anthropic, e l'SDK non riprova da solo.

Ora la parte che conta: dove finiscono i dati. Ogni voce del catalogo dice solo «endpoint globale» oppure
«europeo». L'indirizzo vero non si scrive mai: sta in una tabella di costanti nel codice. È una scelta di sicurezza:
se la voce potesse contenere un indirizzo, qualcuno potrebbe mandare i nostri dati dove vuole.

OpenAI con l'indirizzo globale tratta i dati negli Stati Uniti. Con l'indirizzo europeo li tratta in Europa, ma
serve un progetto creato con regione Europa, riservato ai clienti idonei e un po' più caro. OpenRouter con
l'indirizzo globale instrada verso fornitori di tutto il mondo: non sappiamo dove finisce la richiesta, quindi il
codice sceglie la risposta più prudente, Stati Uniti. Con l'indirizzo europeo resta in Europa, ma solo con i piani
Business o Enterprise. E LM Studio? Il modello gira sul Mac, i dati non escono: regione locale. Ma solo se
l'indirizzo è quello del computer stesso. Il worker rifiuta qualunque altro indirizzo, anche uno della rete di casa.

Le conseguenze si vedono subito con le regole della puntata scorsa. Un modello su OpenRouter globale va bene per il
codice del CTO e per la ricerca, ma non per lo smistamento della posta, che tocca dati personali. Lo stesso modello
sull'indirizzo europeo invece sì. E un modello in LM Studio va bene per tutto.

Le chiavi. Per OpenAI ce ne sono due, perché il progetto europeo ha la sua: una voce europea non usa mai la chiave
globale. Se la chiave europea manca, la chiamata non parte, finisce nel registro come «fornitore non configurato» e
si passa alla riserva. Su OpenRouter chiediamo esplicitamente di non conservare i dati e di non ripiegare su altri
fornitori. LM Studio non ha bisogno di chiave. Come sempre, le chiavi stanno nel file dell'ambiente e le legge solo
il worker, che dichiara quali strade funzionano, mai i valori.

Vediamolo nel browser. Nel catalogo ogni voce ha la regione e, sotto, il perché in parole. Accanto c'è lo stato del
collegamento della voce: qui la voce europea di OpenAI dice «strada configurata, endpoint europeo no», perché manca la
chiave del progetto europeo. Nel modulo di una voce nuova, se scelgo OpenAI compare il campo «Endpoint» con la
spiegazione di cosa serve, e la nota sull'abbonamento a ChatGPT. Se scelgo LM Studio non ci sono campi da compilare,
i prezzi partono da zero, e non c'è nessun posto dove scrivere un indirizzo.

Che cosa resta? Anche oggi, nessuna chiamata vera: abbiamo solo collegato i fili. Mancano il tetto di spesa e il
confronto tra modelli. Ma il proprietario adesso può scegliere tra Anthropic, OpenAI, centinaia di modelli tramite
OpenRouter e un modello sul proprio Mac, e il sistema gli dice sempre dove andrebbero i dati.
