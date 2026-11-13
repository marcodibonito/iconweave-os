# Puntata 7 — Il Governor e il Tool Gateway

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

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

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
