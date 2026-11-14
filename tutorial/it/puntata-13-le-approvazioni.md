# Puntata 13 — Il consenso del proprietario

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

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
