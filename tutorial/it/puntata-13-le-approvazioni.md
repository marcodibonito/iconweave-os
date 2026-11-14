# Puntata 13 — Il consenso del proprietario

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un'azione di livello L2 non parte più e basta: chiede il consenso, il proprietario lo dà o lo
nega dalla dashboard sul contenuto esatto, e l'azione approvata si esegue una volta sola.

## Prompt ottimizzati

### Prompt 1 — Il motore delle approvazioni

Origine: richiesta del proprietario ("procedi con il motore delle approvazioni"), ottimizzata con le sezioni 11–14 e
27 della baseline, con la regola 3 di `CLAUDE.md` e con le quattro risposte del proprietario su perimetro, conferma,
richieste in attesa e avviso. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci il motore delle approvazioni: oggi un'azione L2 riceve "serve il consenso" e si ferma lì.

Contesto: Governor e Tool Gateway esistono. Il Governor è puro e per un'azione L2 risponde sempre REQUIRE_APPROVAL;
il Gateway registra la decisione e non fa altro. Nel registro delle azioni una riga L2 può esistere solo con un
consenso collegato. Leggi `CLAUDE.md` (regole 1–4, 10, 11) e le sezioni 12–14 della baseline prima di iniziare.

Decisioni già prese:
- Stati del consenso: in attesa → approvato → consumato; in attesa → rifiutato; approvato → scaduto; approvato →
  revocato. Nient'altro. Rifiutato, scaduto, revocato e consumato non si riusano.
- Una richiesta in attesa resta finché il proprietario decide. Il consenso dato vale 48 ore.
- Il consenso riguarda il contenuto esatto: si approva un'impronta. Stessa azione logica con contenuto diverso è un
  conflitto, non un aggiornamento della richiesta.
- Decide solo il proprietario, dalla sessione della dashboard. Nessun agente e nessun input esterno può approvare.
- Approvare non esegue: accoda. L'azione riparte da un lavoro in coda e il Governor la rivaluta con la policy e i
  permessi di quel momento. Arresto di emergenza, permesso revocato o consenso scaduto: non parte.
- Consumo del consenso e prenotazione nel registro avvengono insieme o non avvengono. Un lavoro riconsegnato non
  consuma due volte e non richiama il fornitore.
- L3 non è mai approvabile.

Cosa fare:
1. Regole pure del consenso, accanto al Governor: stati, transizioni, controllo di un consenso contro un'azione.
2. Il Governor riceve il consenso insieme all'azione e decide: consentita, da approvare, negata con un motivo preciso.
3. Database: la tabella dei consensi con le transizioni imposte, il contenuto immutabile, nessuna cancellazione, un
   solo consumo. Ogni vincolo con la sua prova.
4. Tool Gateway: crea la richiesta, la consuma con la prenotazione, fa scadere i consensi vecchi.
5. Worker: il lavoro che fa ripartire un'azione approvata.
6. API del proprietario: elenco, scheda con il contenuto esatto, decisione con impronta e versione attese, revoca,
   conteggio delle richieste in attesa.

Vincoli: prove prima del codice, con gli identificativi T01, T02, T04, T05, T07 del catalogo; il Governor non si
simula; solo il fornitore finto, nessun servizio vero; non toccare l'interfaccia.

Verifica: typecheck, build, prove e prove su database, con l'esito reale e l'elenco di ciò che non è coperto.
```

### Prompt 2 — La pagina delle approvazioni

Origine: attività ricavata dalla sezione 25 della baseline («Vista di approvazione») e da
`docs/design/stile-dashboard.md`, dopo la consegna del Prompt 1. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Approvazioni dell'interfaccia: il proprietario deve vedere esattamente ciò che sta per
approvare.

Contesto: l'API espone l'elenco dei consensi, il conteggio, la scheda con il contenuto esatto, la decisione e la
revoca. L'interfaccia non ha logica di dominio: chiede all'API e mostra. Le pagine di governo in Impostazioni sono il
modello da seguire. Oggi nessuna funzione vera produce una richiesta: la pagina vuota deve dirlo con onestà.

Cosa fare:
1. Elenco: richieste in attesa in cima, poi approvate ancora valide, poi le altre; filtro per stato, pagine. Per
   ognuna: agente, operazione in parole, risorsa, costo massimo, quando è stata chiesta, stato, scadenza se approvata.
2. Scheda: il contenuto esatto che sarà eseguito, campo per campo e come testo semplice; impronta, livello, versione
   della policy, destinatari. Storia della richiesta e, se c'è, l'azione nel registro con il suo esito.
3. Decisione: approva o rifiuta, con conferma; il rifiuto chiede il motivo. La pagina invia l'impronta e la versione
   che il proprietario ha davanti: se nel frattempo sono cambiate, l'API rifiuta e la pagina lo dice e si ricarica.
4. Revoca di un consenso approvato e non ancora usato, con motivo e conferma.
5. Stati da spiegare in parole: approvato non vuol dire eseguito; scaduto, revocato e rifiutato non si riusano;
   consumato con azione annullata; approvato ma non partito per arresto o permesso mancante.
6. Menu e Home: voce Approvazioni con il numero delle richieste in attesa. Etichette dei nuovi eventi di audit e dei
   nuovi codici del Governor nelle pagine di governo.

Vincoli: nessun dato inventato; il contenuto dell'azione viene da un agente, quindi è un dato e si mostra come testo,
mai come markup o link attivi; niente ricalcoli di stato o scadenza; testi in italiano; nessuna libreria nuova; non
toccare API, worker o database.

Verifica: typecheck, build e prove; poi prova nel browser su porte libere con un database usa e getta e richieste
create con il fornitore finto. Riferisci l'esito reale e cosa non hai potuto provare.
```

### Prompt 3 — Far ripartire un'azione bloccata e dire tutto nell'elenco

Origine: limiti segnalati dai due agenti alla consegna dei Prompt 1 e 2 e decisi dal proprietario ("Sì, falle").
Eseguito da un agente con il modello Opus 5.5.

```text
Chiudi due limiti del motore delle approvazioni e una frase non più vera.

Contesto: un consenso approvato la cui azione viene negata alla rivalutazione (arresto di emergenza, permesso tolto,
fornitore non registrato) resta approvato e fermo fino alla scadenza: nulla lo fa ripartire, nemmeno quando la causa è
stata tolta. E l'elenco dei consensi non dice se un consenso usato ha prodotto un'azione annullata, né se un consenso
approvato è rimasto bloccato: si capisce solo aprendo la scheda.

Cosa fare:
1. Rilancio: il proprietario può riaccodare l'esecuzione di un consenso approvato, non scaduto e non usato. Non è una
   nuova approvazione e non cambia il consenso: accoda lo stesso lavoro, e il Governor rivaluta come sempre. Resta
   nell'audit chi l'ha chiesto e quando. Con il consenso scaduto, revocato o usato: rifiuto chiaro.
2. Elenco: per ogni consenso l'API riporta lo stato dell'azione nel registro, se c'è, e l'esito dell'ultima
   rivalutazione dopo l'approvazione. L'interfaccia li mostra nell'elenco con le stesse parole della scheda, e nella
   scheda compare «Riprova l'esecuzione» solo quando ha senso.
3. Audit: gli eventi dei consensi rimandano alla richiesta.
4. Nella pagina Impostazioni la frase su Gmail e Calendar che «non ricevono né inviano nulla» non è più vera:
   correggila con lo stato reale.

Vincoli: prove prima del codice; il rilancio non può mai eseguire un'azione senza passare dal Governor né consumare
due volte; solo il fornitore finto; nessun dato nel database di sviluppo.

Verifica: typecheck, build, prove e prove su database; prova nel browser del rilancio dopo un arresto di emergenza
tolto. Riferisci l'esito reale.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, un'azione L2 che oggi si ferma con "serve il consenso" | Mancava l'ultimo pezzo del governo delle azioni |
| 0:50–2:10 | Le quattro domande e le risposte, compresa quella contro il consiglio | Le decisioni sono del proprietario, e si scrivono |
| 2:10–3:40 | Prompt 1: gli stati del consenso, l'impronta | Si approva un contenuto esatto, non un'intenzione |
| 3:40–5:10 | Approvare non esegue: il lavoro in coda, la nuova valutazione | Tra il sì e l'azione il mondo può cambiare |
| 5:10–6:40 | La revisione: tre prove mancanti rimandate indietro | Chi decide non si fida sulla parola |
| 6:40–8:30 | Prompt 2: elenco, scheda, approva, rifiuta, revoca, due schede aperte | Il proprietario vede esattamente ciò che approva |
| 8:30–9:20 | Il contenuto con markup mostrato come testo | Ciò che scrive un agente è un dato |
| 9:20–10:00 | Cosa manca: nessuna azione vera, la pagina vuota | Il motore c'è, il primo caso reale no |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Nella puntata sette abbiamo costruito il Governor: decide se un'azione può partire. Tre livelli li
sapeva già gestire. Per il quarto, quello delle azioni che richiedono il mio consenso, rispondeva "serve il consenso"
e si fermava. Oggi costruiamo ciò che viene dopo quella frase.

**Quattro domande (0:50–2:10)**

Prima le decisioni. Con cosa lo provo? Solo il motore: oggi nessuna funzione vera chiede un consenso. Cosa serve per
approvare? L'assistente consigliava il codice a ogni decisione. Ho scelto solo la sessione: è più veloce, ed è
scritto nel registro delle decisioni come scelta fatta contro il consiglio. Una richiesta che non decido? Resta lì.
Come vengo avvisato? Dalla dashboard, per ora.

**Si approva un'impronta (2:10–3:40)**

Il primo prompt fissa gli stati: in attesa, approvato, consumato. Oppure rifiutato, scaduto, revocato. Nient'altro, e
nessuno di questi si riusa.

La parola chiave è impronta. Io non approvo "manda un'email a quel cliente". Approvo quel testo, a quel destinatario,
con quel costo: un contenuto esatto, ridotto a un'impronta. Se l'agente cambia una virgola, l'impronta cambia, e
serve un consenso nuovo.

**Approvare non esegue (3:40–5:10)**

Questa è la scelta più importante. Quando premo "Approva" non parte niente: si accoda un lavoro. Quando il lavoro
parte, il Governor rivaluta l'azione da capo, con i permessi di quel momento. Se nel frattempo ho premuto l'arresto di
emergenza, o ho tolto il permesso all'agente, l'azione non parte e il consenso non si consuma.

E quando parte, consumo e prenotazione nel registro avvengono insieme. Un lavoro consegnato due volte non consuma due
volte.

**La revisione (5:10–6:40)**

L'agente consegna e dichiara coperti cinque scenari del catalogo. L'assistente rilegge e ne trova uno che non è
coperto come chiesto: il guasto dopo l'effetto. Lo rimanda indietro, con altri due casi limite.

Il risultato è interessante: il codice era già giusto, non è cambiata una riga. Mancavano le prove. Ma senza la
prova, "è già giusto" è un'opinione.

**La pagina (6:40–8:30)**

Il secondo prompt costruisce la pagina. In cima le richieste in attesa. Nella scheda il contenuto esatto, campo per
campo, e l'impronta. Approvo: la scheda dice "approvata non vuol dire eseguita". Rifiuto senza motivo: non me lo
lascia fare.

Ora apro la stessa richiesta in due schede. Nella prima approvo. Nella seconda, rimasta indietro, provo a rifiutare:
la pagina mi dice che la richiesta è cambiata e che la mia scelta non è stata registrata. Invia sempre la versione
che ho davanti.

**Un dato, non un'istruzione (8:30–9:20)**

Guarda questa richiesta: il contenuto ha dentro un collegamento e uno script. La pagina li mostra come testo, lettera
per lettera. Quello che scrive un agente è un dato: non diventa mai una pagina, un collegamento, un comando.

**Chiusura (9:20–10:00)**

Un'ultima cosa, nata dalla consegna. Un'azione approvata e poi bloccata restava ferma fino alla scadenza. Il terzo
prompt aggiunge "Riprova l'esecuzione": non è un nuovo consenso, riaccoda lo stesso lavoro, e il Governor decide di
nuovo. Lo provo: approvo con l'arresto attivo, non parte; tolgo l'arresto, rilancio, eseguita.

Cosa manca, perché va detto. Oggi la pagina è vuota: nessuna funzione vera chiede un consenso. E l'avviso su Telegram
non c'è ancora.

Il motore c'è, con le sue prove. Il primo caso reale arriverà con l'invio delle email. Ci vediamo alla prossima.
