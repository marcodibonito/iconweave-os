# Puntata 7 — Il Governor e il Tool Gateway

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata esiste il passaggio obbligato per ogni azione verso l'esterno: un controllore che decide con
regole fisse se un'azione può partire, e un registro che impedisce di eseguirla due volte. Nessun servizio esterno è
ancora collegato: si prova tutto con un fornitore finto.

## Prompt ottimizzati

### Prompt 1 — Governor, registro delle azioni e Tool Gateway

Origine: attività ricavata dal passo 4 dell'ordine di sviluppo in `CLAUDE.md` e dalle sezioni 11–14 e 27 della
baseline. Eseguito da un agente con il modello Opus 5.5; le decisioni di progetto sono prese prima e riportate nel
prompt.

```text
Costruisci il Governor, il registro delle azioni esterne e il Tool Gateway, in versione minima ma con le garanzie
complete. Nessun servizio esterno reale: si prova con un fornitore simulato.

Contesto: finora tutto è inserito a mano e nulla esce dal sistema. Prima di collegare fatture, posta e calendario
serve il punto unico da cui passa ogni azione esterna. Leggi `CLAUDE.md` (regole non negoziabili 1–12) e le sezioni
11–14 e 27 della baseline.

Decisioni già prese:
- Il Governor è codice puro e deterministico: nessun modello AI decide un livello di rischio o se un'azione parte.
- Ogni operazione ha un livello da L0 a L3 e dichiara se legge o se produce un effetto. Operazione sconosciuta o
  attributo obbligatorio mancante: negata.
- L3 è sempre negato agli agenti. L2 richiede il consenso del proprietario: finché il motore delle approvazioni non
  esiste, un'azione L2 resta in attesa e non parte.
- Senza una capability per agente e operazione l'azione è negata, anche se è una lettura. Concedere una capability
  è un atto del proprietario, con motivazione; la policy è a versioni e non si riscrive.
- Arresto di emergenza: con l'arresto attivo il Governor nega tutto tranne la notifica.
- Ogni azione con un effetto passa dal registro: una chiave per azione logica, una sola esecuzione. Stessa chiave
  con contenuto diverso: conflitto. Esito incerto: stato UNKNOWN, nessun nuovo tentativo automatico.
- Nessuna transazione aperta sul database durante la chiamata esterna.
- Ogni rifiuto viene registrato.

Cosa fare:
1. Il Governor come pacchetto puro, con le sue prove senza database.
2. Le tabelle per agenti, versioni della policy, registro delle azioni, eventi di audit e arresto di emergenza.
3. Il Tool Gateway con l'interfaccia dei fornitori e un fornitore simulato che può fallire, andare in timeout o
   rispondere due volte.
4. Gli indirizzi per il proprietario: arresto e ripresa, lettura e modifica della policy, lettura dell'audit.
5. Le prove del catalogo della baseline: T01, T03, T04, T05, T06, T07 e l'arresto di emergenza.

Vincoli: test prima del codice; prove di concorrenza su PostgreSQL reale; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ogni scelta fatta da solo.
```

### Prompt 2 — La pagina di governo e i controlli automatici

Origine: attività ricavata dalla sezione 25 della baseline (sezione Governance della dashboard) e dalla decisione D02
(CI con GitHub Actions). Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la pagina da cui il proprietario governa il sistema, e aggiungi i controlli automatici su GitHub.

Contesto: Governor, registro delle azioni e arresto di emergenza esistono nell'API ma non hanno una pagina. Nel
repository non c'è ancora la CI che i documenti descrivono.

Decisioni già prese:
- L'arresto di emergenza è l'azione più importante della pagina: sempre visibile, con conferma e motivo. Lo stato
  dell'arresto si vede da ogni pagina.
- Concedere un permesso a un agente richiede motivazione ed evidenze; sospendere e revocare richiedono un motivo.
- Audit e registro delle azioni sono in sola lettura. Le azioni con esito incerto sono in evidenza.
- La pagina dice con chiarezza che oggi nessun servizio esterno è collegato.

Cosa fare:
1. Pagina Impostazioni: stato e comando dell'arresto, agenti e permessi con concessione, sospensione e revoca,
   storia delle versioni della policy, audit e registro delle azioni con filtri.
2. Un avviso in tutte le pagine quando l'arresto è attivo.
3. CI su GitHub Actions per ogni pull request e per main: controllo dei tipi, compilazione, test e test su
   PostgreSQL reale.

Vincoli: non cambiare l'API; nessun segreto nella configurazione della CI.

Verifica: typecheck, build e test; percorso dal vivo su un database di prova; la CI deve risultare verde sulla pull
request.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Le pagine fatte finora, tutte inserite a mano | Prima di collegare il mondo esterno serve un guardiano |
| 1:00–3:00 | Il prompt: le regole del Governor | Regole fisse, non un modello che decide |
| 3:00–4:30 | Il registro delle azioni e lo stato incerto | Meglio fermarsi che fare la stessa cosa due volte |
| 4:30–6:00 | Le prove: due esecutori insieme, il crash, il timeout | Come si prova che una cosa succede una volta sola |
| 6:00–7:00 | Le prove a mutazione | Togliere un controllo per vedere se qualcuno se ne accorge |
| 7:00–8:30 | La pagina di governo: permessi, storia, arresto | Il proprietario vede e decide |
| 8:30–9:30 | La CI e quello che ancora manca | Dire cosa non c'è è parte del lavoro |
| 9:30–10:00 | Riepilogo e anticipo della puntata 8 | Arriva il primo collegamento reale |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Abbiamo clienti, contratti e scadenze, e ogni dato è stato inserito a mano. Il passo successivo è
collegare il mondo esterno: le fatture, la posta, il calendario. Ma prima serve un guardiano. Oggi lo costruiamo, e
non colleghiamo ancora niente.

**Il Governor (1:00–3:00)**

Il guardiano si chiama Governor. La decisione più importante è nella prima riga: è codice puro, deterministico.
Nessun modello di intelligenza artificiale decide se un'azione è rischiosa o se può partire. Lo decide un elenco di
regole, sempre nello stesso ordine.

Ogni operazione è dichiarata in anticipo, con un livello. Leggere le fatture è livello zero. Creare un evento in
calendario è livello uno. Inviare un'email è livello due: serve il consenso del proprietario. Un pagamento è livello
tre: un agente non lo esegue mai.

Poi ci sono i permessi. Senza un permesso esplicito per quell'agente e quell'operazione, l'azione è negata. Anche
una lettura. E i permessi li concede solo il proprietario, con una motivazione che resta scritta.

Nota la conseguenza: appena finito questo passo, nessun agente può fare nulla. È il punto di partenza giusto.

**Una volta sola (3:00–4:30)**

Il secondo pezzo è il registro delle azioni. Risolve un problema noioso e serio: i sistemi a volte ripetono le cose.
Una richiesta va in timeout, qualcuno riprova, e il cliente riceve due email.

Qui ogni azione ha una chiave. Stessa chiave, una sola esecuzione. Stessa azione con un contenuto diverso:
conflitto.

E il caso più delicato: ho chiamato il servizio esterno e non so com'è andata. Ha funzionato o no? Il sistema non
tira a indovinare e non riprova: segna l'azione come incerta e si ferma, finché non c'è una prova. Meglio un'azione
ferma che un'azione doppia.

**Le prove (4:30–6:00)**

Come si prova tutto questo senza un servizio vero? Con un fornitore finto, che a comando fallisce, va in timeout o
risponde due volte.

Due esecutori partono insieme sulla stessa azione, cinquanta volte di fila: sempre un solo effetto. Il programma
"cade" subito dopo aver agito: al riavvio l'azione è incerta, non viene ripetuta. Un agente prova ad alzarsi i
permessi: rifiutato, e la policy è identica a prima.

Queste prove hanno un nome nella specifica: sono quelle che il progetto deve superare prima di collegare qualsiasi
servizio reale.

**Togliere un controllo (6:00–7:00)**

C'è una tecnica che l'agente ha usato e che ti consiglio. Ha tolto apposta un controllo, per esempio quello che
vieta di riprovare un'azione incerta, e ha rilanciato le prove. Sei sono fallite. Poi ha rimesso il controllo.

Se togli una protezione e nessuna prova fallisce, quella protezione non è provata. In due casi è successa una cosa
interessante: tolto il controllo nel codice, a fermare l'errore è stato il database. Due difese invece di una.

**La pagina di governo (7:00–8:30)**

Tutto questo ha bisogno di una pagina. In cima c'è l'arresto di emergenza: un pulsante rosso, un motivo
obbligatorio. Quando è attivo, una fascia compare in ogni pagina.

Sotto ci sono gli agenti e i loro permessi. Concedo al responsabile amministrativo la lettura delle fatture emesse.
Senza motivazione: rifiutato. Con la motivazione: la policy passa alla versione uno. La sospendo: versione due. Ogni
versione resta nella storia, con chi l'ha fatta e perché.

E c'è l'audit: ogni decisione, ogni rifiuto, con la regola spiegata in italiano.

**Quello che manca (8:30–9:30)**

Due cose prima di chiudere. La prima: il repository ora ha i controlli automatici. A ogni proposta di modifica
partono da soli il controllo dei tipi, la compilazione e tutte le prove.

La seconda: l'agente ha scritto un elenco di quello che non c'è. Manca il motore delle approvazioni, quindi oggi
un'email non può partire. Manca il modo di chiudere a mano un'azione incerta. E nella pagina c'è un riquadro che lo
dice all'utente, invece di mostrare pulsanti che non funzionano.

**Chiusura (9:30–10:00)**

Ricapitoliamo: un guardiano con regole fisse, un registro che impedisce i doppioni, permessi a versioni e un arresto
di emergenza. Niente è ancora collegato. Nella prossima puntata arriva il primo servizio reale, in sola lettura: le
fatture. A presto.
