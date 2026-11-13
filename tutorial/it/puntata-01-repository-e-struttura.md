# Puntata 1 — Il repository, le regole e la struttura

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata esiste un repository Git con dentro i documenti di progetto, le regole che l'assistente AI
deve seguire, la cartella del tutorial e lo scheletro vuoto del progetto, pronto a ricevere le applicazioni.
Non c'è ancora una riga di codice applicativo: è una scelta, e la puntata spiega perché.

## Prompt ottimizzati

### Prompt 1 — Creare il repository e salvare i documenti

Origine: richiesta del proprietario.

```text
Trasforma questa cartella in un repository Git e collegalo al repository remoto `iconweave-os` su GitHub.

Contesto: la cartella contiene solo `CLAUDE.md` e la cartella `docs/` con la specifica del progetto. Il codice
precedente non viene riutilizzato: si parte da zero.

Cosa fare:
1. Controlla che il repository remoto esista, che sia vuoto e se è pubblico o privato.
2. Crea un `.gitignore` che escluda dipendenze, file di build, file di ambiente con segreti e file locali
   dell'editor e del sistema operativo.
3. Fai un primo commit con i documenti esistenti, con un messaggio in italiano.
4. Collega il repository remoto.

Vincoli:
- Non pubblicare nulla se il repository remoto è pubblico o non è vuoto: fermati e dimmelo.
- Nessun segreto nel repository.

Risultato atteso: un repository locale con un commit iniziale e il remoto configurato; dimmi cosa hai trovato sul
remoto e se hai pubblicato oppure no.
```

### Prompt 2 — La cartella del tutorial e la regola di lavoro

Origine: richiesta del proprietario.

```text
Voglio documentare lo sviluppo per una serie di video YouTube.

Cosa fare:
1. Crea la cartella `tutorial/` con due sottocartelle, `it/` e `en/`: ogni puntata esiste in italiano e in inglese.
2. Ogni puntata dura circa dieci minuti, quindi raggruppa più prompt. Per ogni puntata scrivi: obiettivo, prompt
   ottimizzati, scaletta a punti con i tempi e testo completo da leggere.
3. Scrivi in `CLAUDE.md` una regola permanente: prima di eseguire qualsiasi operazione, scrivi nel tutorial il
   prompt ottimizzato di ciò che stai per fare. Vale per i prompt che ti mando io, che vanno riscritti in forma
   ottimizzata, e per le attività che ricavi dai documenti in `docs/`.
4. Dopo aver scritto il prompt procedi da solo, senza aspettare la mia approvazione.

Risultato atteso: la cartella `tutorial/` con un indice delle puntate, la prima puntata scritta nelle due lingue e
la regola aggiunta a `CLAUDE.md`.
```

### Prompt 3 — Lo scheletro del progetto

Origine: attività ricavata da `docs/progetto-baseline-v3.2.md`, sezione 8.

```text
Crea lo scheletro del repository secondo la sezione 8 della baseline, senza ancora nessuna applicazione.

Contesto: lo stack deciso è TypeScript, con frontend Next.js e backend NestJS come applicazioni distinte, in un solo
repository gestito con pnpm workspaces.

Cosa fare:
1. Crea `package.json` alla radice, `pnpm-workspace.yaml` e un `tsconfig.base.json` in modalità strict.
2. Crea le cartelle `apps/` e `packages/`, vuote.
3. Indica la versione minima di Node richiesta da NestJS 12.
4. Scrivi un `README.md` breve che spieghi cos'è il progetto e dove sono i documenti.

Vincoli:
- Non installare dipendenze e non creare ancora le applicazioni: arrivano nella prossima puntata.
- Nessuna scelta che i documenti lasciano aperta va chiusa di nascosto: se ne incontri una, segnalala.

Risultato atteso: un repository che si apre e si legge, con la struttura pronta e nessun codice applicativo.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Titolo e cartella con i soli documenti | Di cosa parla la serie e cosa si costruisce |
| 1:00–2:30 | `docs/` e `CLAUDE.md` | Prima i documenti, poi il codice: la specifica guida l'AI |
| 2:30–4:30 | Prompt 1 ed esecuzione | Come si scrive un prompt con contesto, vincoli e risultato atteso |
| 4:30–5:30 | Il controllo sul repository remoto | L'AI si ferma: il repository è pubblico. Perché è il comportamento giusto |
| 5:30–7:30 | Prompt 2, cartella `tutorial/`, regola in `CLAUDE.md` | Rendere permanente una regola di lavoro |
| 7:30–9:00 | Prompt 3 e struttura del progetto | Perché un solo repository con più applicazioni |
| 9:00–10:00 | Riepilogo e anticipo della puntata 2 | Cosa esiste ora, cosa arriva dopo |

## Testo completo

**Apertura (0:00–1:00)**

Ciao, e benvenuto nella prima puntata di questa serie. Qui costruiamo, un passo alla volta, un prodotto vero:
si chiama Iconweave OS ed è una piattaforma in cui degli agenti di intelligenza artificiale lavorano come i reparti di
un'azienda, sotto regole precise e con una persona che approva le decisioni importanti. Non partiremo dagli agenti.
Partiremo dalla parte più concreta: contabilità, clienti, scadenze, fatture e pagamenti.

Lo sviluppo lo facciamo insieme a un assistente AI. In ogni puntata ti mostro i prompt che uso, e soprattutto come
sono scritti.

**Prima i documenti (1:00–2:30)**

Guarda cosa c'è in questa cartella: nessun codice. Ci sono solo documenti. C'è una specifica, che chiamiamo baseline,
e descrive cosa deve fare il prodotto, quali regole non si possono violare e quali decisioni sono ancora aperte. Poi
c'è un registro delle decisioni, e un file che si chiama CLAUDE.md, con le istruzioni per l'assistente.

Questo è il primo consiglio della serie: un assistente AI lavora bene quanto è chiaro quello che gli dai da leggere.
Se le regole sono scritte, le rispetta. Se sono solo nella tua testa, le indovina.

**Il primo prompt (2:30–4:30)**

Ora creiamo il repository. Guarda come è fatto il prompt. Non scrivo "crea un repository". Scrivo quattro cose.
Primo, il contesto: cosa c'è nella cartella e da dove si parte. Secondo, i passi che mi aspetto. Terzo, i vincoli:
cosa non deve fare. Quarto, il risultato atteso, cioè come capisco che ha finito.

I vincoli sono la parte che di solito si dimentica. Qui ne ho messi due: niente segreti nel repository, e non
pubblicare nulla se il repository remoto è pubblico o contiene già qualcosa.

**L'assistente si ferma (4:30–5:30)**

Ed ecco perché quel vincolo serviva. L'assistente controlla il repository remoto e scopre che è pubblico. I nostri
documenti contengono informazioni dell'azienda, quindi non pubblica: crea il repository in locale, collega il remoto
e si ferma a chiedere. È esattamente quello che voglio. Un'azione che non si può annullare, come rendere pubblico
qualcosa, non va fatta per iniziativa.

**Una regola che resta (5:30–7:30)**

Secondo prompt. Voglio che questo lavoro diventi una serie di video, quindi chiedo una cartella per il tutorial, in
italiano e in inglese. Ma soprattutto chiedo una regola: prima di fare qualsiasi cosa, l'assistente deve scrivere il
prompt ottimizzato di quello che sta per fare.

Nota dove finisce questa regola: nel file CLAUDE.md. Se la dicessi solo in chat, varrebbe per questa conversazione.
Scritta nel file, vale per tutte le prossime.

**Lo scheletro (7:30–9:00)**

Terzo prompt. Questo non l'ho scritto io: l'assistente lo ha ricavato dalla specifica. La sezione otto dice com'è
fatto il progetto: un'interfaccia in Next.js, un backend in NestJS e un worker per i lavori in background, tutti nello
stesso repository. Un solo repository vuol dire che le tre parti condividono gli stessi tipi e le stesse regole di
validazione.

Per ora creiamo solo lo scheletro: le cartelle, la configurazione di base, un file che spiega cos'è il progetto.
Niente applicazioni e niente dipendenze. Un passo piccolo, che si può controllare a occhio.

**Chiusura (9:00–10:00)**

Ricapitoliamo. Abbiamo un repository con i documenti, una regola di lavoro scritta, la cartella del tutorial e la
struttura del progetto. Non abbiamo scritto codice, e va bene così: abbiamo preparato il terreno perché ogni passo
successivo sia verificabile.

Nella prossima puntata creiamo le tre applicazioni e le facciamo parlare tra loro. A presto.
