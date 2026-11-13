# Puntata 1 — Le fondamenta: struttura e applicazioni

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il progetto ha la sua struttura e tre applicazioni che si avviano e si parlano: l'interfaccia
in Next.js, l'API in NestJS e il worker per i lavori in background.

## Prompt ottimizzati

### Prompt 1 — Lo scheletro del progetto

Origine: attività ricavata da `docs/progetto-baseline-v3.2.md`, sezione 8. Stato: eseguito.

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
- Non installare dipendenze e non creare ancora le applicazioni.
- Nessuna scelta che i documenti lasciano aperta va chiusa di nascosto: se ne incontri una, segnalala.

Risultato atteso: un repository che si apre e si legge, con la struttura pronta e nessun codice applicativo.
```

### Prompt 2 — Le tre applicazioni

Origine: richiesta del proprietario ("Procedi con la creazione delle tre applicazioni"), ottimizzata con la sezione 8
della baseline. Stato: eseguito.

```text
Crea le tre applicazioni del progetto dentro `apps/`, nella forma più piccola che si avvia e si può provare.

Contesto: repository pnpm con lo scheletro già pronto. Stack deciso: Next.js per l'interfaccia, NestJS 12 per il
backend, in TypeScript e con moduli ESM. Non c'è ancora il database.

Cosa fare:
1. `apps/api`: applicazione NestJS con un solo endpoint, `GET /api/v1/health`, che risponde con lo stato del
   servizio. Il controller deve usare un servizio iniettato, così si prova anche l'iniezione delle dipendenze.
2. `apps/worker`: applicazione NestJS senza server HTTP, che si avvia, scrive un messaggio e si chiude in modo
   pulito quando riceve il segnale di arresto. La coda arriverà con il database.
3. `apps/web`: applicazione Next.js con una sola pagina, che chiama l'endpoint di stato dell'API dal server e mostra
   se l'API risponde. Next.js non contiene logica di dominio: chiama l'API.
4. Aggiungi alla radice i comandi per compilare, controllare i tipi e avviare le tre applicazioni.
5. Scrivi almeno un test automatico per l'API.

Vincoli:
- Usa le versioni correnti dei pacchetti e dimmi quali sono.
- Nessun segreto nel repository: le impostazioni passano da variabili d'ambiente, con un file di esempio.
- Lavora su un ramo, non su `main`.

Verifica: installa, compila, avvia API e interfaccia e dimostra che la pagina riceve la risposta dell'API; avvia e
ferma il worker. Riporta l'esito reale di ogni comando, anche se fallisce.

Risultato atteso: tre applicazioni che si avviano, un test che passa e i comandi documentati in `CLAUDE.md`.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Titolo e repository con i soli documenti | Cosa costruiamo e da dove partiamo |
| 1:00–2:30 | Prompt 1 e i file dello scheletro | Un solo repository per più applicazioni |
| 2:30–4:30 | Prompt 2, letto riga per riga | Contesto, passi, vincoli, verifica, risultato atteso |
| 4:30–6:00 | `apps/api`: controller e servizio | L'API più piccola che si può provare |
| 6:00–7:00 | `apps/worker`: avvio e arresto | Un'applicazione senza server |
| 7:00–8:30 | `apps/web`: la pagina con API accesa e spenta | L'interfaccia non contiene logica: chiede all'API |
| 8:30–9:30 | I due imprevisti: pacchetti troppo recenti e porte occupate | Chiedere l'esito reale dei comandi |
| 9:30–10:00 | Riepilogo e anticipo della puntata 2 | Cosa esiste ora, cosa arriva dopo |

## Testo completo

**Apertura (0:00–1:00)**

Ciao, e benvenuto nella prima puntata. In questa serie costruiamo un prodotto vero, un passo alla volta, insieme a un
assistente AI. Si chiama Iconweave OS. Partiamo dalla parte più concreta: contabilità, clienti, scadenze, fatture e
pagamenti. Oggi mettiamo le fondamenta: la struttura del progetto e tre applicazioni che si avviano e si parlano.

Nel repository ci sono già i documenti: la specifica del prodotto e le regole per l'assistente. Tutto quello che
facciamo parte da lì.

**Lo scheletro (1:00–2:30)**

Il primo prompt non l'ho scritto io: l'assistente lo ha ricavato dalla specifica. Chiede lo scheletro del progetto,
senza applicazioni. Nasce un solo repository che ne conterrà tre: l'interfaccia, il backend e un worker. Il vantaggio
è che le tre parti potranno condividere gli stessi tipi e le stesse regole di validazione.

Nota il vincolo: non installare nulla e non creare ancora le applicazioni. Passi piccoli, che si controllano a occhio.

**Come è fatto il secondo prompt (2:30–4:30)**

Il secondo prompt è il cuore della puntata. La mia richiesta era una riga: crea le tre applicazioni. La versione
ottimizzata ha cinque parti. Il contesto: cosa esiste già e quale stack abbiamo scelto. I passi, uno per
applicazione. I vincoli: versioni correnti, nessun segreto, lavoro su un ramo. La verifica: come dimostrare che
funziona. E il risultato atteso.

La parte che fa la differenza è la verifica. Non chiedo "controlla che funzioni". Chiedo di avviare l'API e
l'interfaccia, di dimostrare che la pagina riceve la risposta, e di riportare l'esito reale di ogni comando, anche
se fallisce.

**L'API (4:30–6:00)**

Ecco l'API in NestJS. C'è un solo indirizzo, che risponde con lo stato del servizio. È volutamente minima, ma ha due
pezzi: un controller, che riceve la richiesta, e un servizio, che prepara la risposta. Il controller riceve il
servizio dall'esterno. Così proviamo subito il meccanismo su cui si reggerà tutto il backend.

C'è anche un primo test automatico: piccolo, ma da oggi ogni modifica può essere controllata con un comando.

**Il worker (6:00–7:00)**

Il worker è un'applicazione senza server: non risponde a richieste, eseguirà lavori in background. Per ora si avvia,
scrive un messaggio e, quando gli chiediamo di fermarsi, si chiude in modo pulito. La coda dei lavori arriverà con
il database.

**L'interfaccia (7:00–8:30)**

L'interfaccia è in Next.js e ha una pagina sola. Non contiene logica: chiede all'API come sta e lo mostra. Guarda:
con l'API accesa scrive "attiva". Ora spengo l'API e ricarico: scrive "non disponibile", senza andare in errore.
È una regola che ci porteremo dietro: l'interfaccia mostra, il backend decide.

**Due imprevisti (8:30–9:30)**

Durante il lavoro sono successe due cose che vale la pena raccontare. La prima: il gestore dei pacchetti ha
segnalato che l'ultima versione di NestJS era uscita da troppo poco tempo. Invece di aggirare il controllo,
l'assistente ha installato la versione precedente, già collaudata. La seconda: le porte predefinite erano occupate
da altri programmi. Non li ha chiusi: ha reso le porte configurabili e ha provato su porte libere.

In entrambi i casi l'ho saputo perché avevo chiesto l'esito reale dei comandi.

**Chiusura (9:30–10:00)**

Ricapitoliamo: abbiamo la struttura, tre applicazioni che partono, un test e i comandi per lavorare. Non c'è ancora
nessun dato. Nella prossima puntata creiamo il database e le tabelle di contabilità e clienti. A presto.
