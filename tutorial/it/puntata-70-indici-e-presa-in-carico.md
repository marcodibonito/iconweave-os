# Puntata 70 — Indici per i volumi alti e ora della presa in carico

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata tre letture che oggi scorrono tabelle intere usano un indice: la storia di un'azione logica
nell'audit, il registro delle azioni per data e l'ultimo giudizio di ogni rapporto. Il registro delle azioni ricorda
quando ogni riga è stata presa in carico l'ultima volta, così l'evidenza del gate G5 sulle chiamate in volo durante
l'arresto non è più una stima. I tempi si misurano prima e dopo, su un database usa e getta con un volume da anni di
lavoro.

## Prompt ottimizzati

### Prompt 1 — Indici e `claimed_at` nel registro delle azioni

Origine: punti aperti scritti in CLAUDE.md nella puntata 61 («A volumi alti servirà un indice `(organization_id,
logical_action_id)` su `audit_events`») e nella puntata 69 («l'ora della presa in carico non è salvata… a volumi alti
serviranno indici `(organization_id, created_at)` sul registro e sui verdetti per rapporto»); baseline sezioni 13
(ledger), 23 (capacità) e 28 (G5); scelta del proprietario del 3/12/2026, «Indici e ora di presa in carico».

> 1. **Migrazione 0065** (nessuna tabella nuova).
>    - Indice su `audit_events (organization_id, logical_action_id, created_at)` per le righe con l'azione logica, se
>      la colonna esiste; altrimenti sull'espressione che le letture delle azioni logiche usano davvero (va letto il
>      codice di `packages/database/src/logical-actions.ts`).
>    - Indice su `external_action_ledger (organization_id, created_at)`.
>    - Indice su `agent_report_verdicts (organization_id, report_id, version desc)` solo se le letture dell'ultimo giudizio
>      non sono già servite dall'unicità esistente; altrimenti nessun indice e il motivo nel resoconto.
>    - Colonna `external_action_ledger.claimed_at` (`timestamptz`, nulla): l'ora dell'ultima presa in carico, scritta
>      solo dal reclamo del Tool Gateway nella stessa istruzione che porta la riga in `EXECUTING`; mai all'indietro;
>      nulla per le righe mai prese in carico e per quelle nate prima della migrazione. Un trigger impedisce di
>      scriverla da altre strade o di cambiarla senza un nuovo reclamo.
>    - Indici creati in modo compatibile con le migrazioni di Drizzle (dentro una transazione: niente `concurrently`);
>      con i volumi di oggi è istantaneo, e lo diciamo.
> 2. **Evidenza G5** `KILL_SWITCH_IN_FLIGHT_RECONCILED`: per le righe con `claimed_at`, in volo vuol dire presa in carico
>    prima dell'attivazione e senza esito prima di essa; per quelle senza (nate prima della 0065) resta
>    l'approssimazione con `attempt_count`, e i conteggi le separano.
> 3. **Interfaccia**: nella scheda di una riga del registro, «Presa in carico» con l'ora; per le righe vecchie «non
>    registrata (riga precedente al 3/12/2026)».
> 4. **Misure**: su un database usa e getta con un volume sintetico (per esempio 200000 eventi d'audit, 50000 righe nel
>    registro, 20000 giudizi), `EXPLAIN (ANALYZE, BUFFERS)` delle letture interessate prima e dopo la migrazione, con i
>    tempi nel resoconto; una prova su PostgreSQL reale controlla che il piano usi gli indici nuovi su un volume piccolo
>    con le statistiche aggiornate.
> 5. **Prove**: il reclamo scrive `claimed_at`, una nuova presa in carico dopo il lease lo sposta in avanti, nessun'altra
>    strada lo cambia, l'evidenza G5 distingue le righe con e senza l'ora; nessuna regola di dominio cambia.

## Scaletta

- **0:00 – 1:00** Due punti aperti scritti nelle puntate 61 e 69: indici per i volumi alti e un'ora che il registro non
  salvava.
- **1:00 – 3:00** Prima misurare: un database usa e getta con duecentomila eventi d'audit e cinquantamila azioni.
- **3:00 – 5:00** Due indici sì, uno no: perché l'ultimo giudizio è già servito dall'unicità che c'era.
- **5:00 – 7:30** `claimed_at`: chi la scrive, con quale orologio, e il trigger che rifiuta ogni altra strada.
- **7:30 – 9:00** L'evidenza G5 senza stima per le righe nuove, e la scheda del registro.
- **9:00 – 10:00** Le misure dopo, la prova sotto carico rifatta e i punti che restano aperti.

## Testo completo

Nelle ultime puntate abbiamo lasciato due promesse scritte nei punti aperti. Nella 61, quando abbiamo costruito la storia
delle azioni logiche: a volumi alti servirà un indice sull'audit. Nella 69, quando il gate G5 ha cominciato a cercare le
chiamate in volo durante l'arresto: il registro non salva l'ora della presa in carico, quindi la stimiamo. Oggi le
manteniamo tutte e due.

Prima di aggiungere un indice bisogna misurare, altrimenti si aggiunge un costo a ogni scrittura senza sapere se serve.
Abbiamo creato un database usa e getta e l'abbiamo riempito come se avesse anni di lavoro: duecentomila eventi d'audit,
cinquantamila righe nel registro, ventimila giudizi. Poi abbiamo chiesto a PostgreSQL di spiegare, con i tempi veri, come
legge le pagine che ci interessano. La storia di un'azione logica leggeva tutto l'audit: dieci millisecondi e più di
cinquemila pagine per trovarne quattro. La prima pagina del registro, ventidue millisecondi per mostrare cinquanta righe.

Così la migrazione 0065 aggiunge due indici. Il primo sull'audit, per azienda, azione logica e ora: la storia di
un'azione scende a due centesimi di millisecondo. Il secondo sul registro, per azienda e data, con l'identificativo in
coda perché è esattamente l'ordine dell'elenco: la prima pagina scende a quattro centesimi. Il terzo indice proposto,
quello sull'ultimo giudizio di un rapporto, non lo facciamo: l'unicità che c'era già lo serve, il pianificatore non
sceglie quello nuovo e i tempi non cambiano. Un indice che non si usa è solo un costo, quindi niente.

Poi l'ora della presa in carico. La colonna nuova si chiama `claimed_at` e la scrive una sola istruzione: quella con cui
il Tool Gateway porta una riga da «prenotata» a «in esecuzione». Usa l'orologio del database, lo stesso dell'audit,
perché è con l'audit che verrà confrontata. Un trigger fa il resto: una prenotazione nasce senza ora, l'ora cambia solo
entrando in esecuzione, mai all'indietro, mai nel futuro, mai di nuovo vuota. Le righe nate prima della migrazione
restano senza: non inventiamo un'ora che non abbiamo.

Un dettaglio onesto: il prompt chiedeva di provare che una nuova presa in carico, dopo la scadenza del lease, sposta
l'ora in avanti. Ma nel nostro registro quella strada non esiste: quando il lease scade la riga diventa incerta e non si
riprende mai da sola. Non abbiamo cambiato questa regola per far passare una prova: abbiamo provato che resta così.

Con l'ora salvata, l'evidenza del gate G5 smette di stimare. Una riga è in volo se è stata presa in carico prima
dell'arresto e non aveva ancora un esito. Per le righe vecchie resta la stima di prima, e i conteggi le tengono separate,
così il verbale dice quante sono misurate e quante approssimate. Nella scheda di una riga del registro compare «Presa in
carico» con l'ora, o «non registrata» per le righe di prima.

Abbiamo rifatto la prova sotto carico, perché il Gateway è cambiato: trentanove controlli su trentanove. E due cose restano
aperte, scritte: un indice per trovare in fretta le attivazioni dell'arresto, e la paginazione nel database per l'elenco
delle azioni, quando i volumi saranno davvero alti.
