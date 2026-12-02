# Puntata 68 — Consensi in coda, contati a parte

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il briefing del mattino, il rapporto della sera e il rapporto tecnico del CTO non mescolano più
due cose diverse: le richieste di consenso già presentate al proprietario, che aspettano la sua decisione, e quelle
ancora in coda per il tetto giornaliero, che oggi non deve guardare. Le due cifre arrivano separate nei dati inviati al
modello, le istruzioni dicono come leggerle, i controlli dei numeri le conoscono e la pagina del rapporto le mostra in
parole. I rapporti già scritti restano leggibili.

## Prompt ottimizzati

### Prompt 1 — Richieste presentate e richieste in coda nei dati dei rapporti

Origine: punto aperto scritto in CLAUDE.md nella puntata 48 («I dati del briefing e del rapporto della sera contano
ancora tutte le `PENDING`, anche in coda»); regola 6 e decisione D11 (al più 5 decisioni ordinarie al giorno al
proprietario); scelta del proprietario del 2/12/2026, «Consensi in coda separati».

> Dalla puntata 48 una richiesta di consenso può nascere in coda: resta `PENDING`, ma non è ancora presentata
> (`presented_at` nullo) e il proprietario la vedrà in un giorno successivo. Il numero sull'icona, la Home, `/approvazioni`
> e gli avvisi Telegram contano già solo le presentate. I dati dei rapporti degli agenti invece contano tutte le
> `PENDING`: un briefing può dire «dodici consensi da decidere» quando oggi ne vanno decisi cinque.
>
> 1. **Dati** (nessuna migrazione).
>    - `readBriefingFacts`, `readEveningReportFacts` e `readSystemReportFacts`: `approvals.pending` diventa il numero
>      delle sole richieste presentate e in attesa, e la richiesta più vecchia si misura solo tra quelle. Si aggiunge
>      `approvals.queued` (in coda, non ancora presentate), con l'ora della più vecchia in coda e il giorno previsto per
>      l'ultima, calcolati con la stessa regola di `/approvazioni` (tetto della policy in uso, valore proposto se manca).
>      Mai identificativi, agenti od operazioni: solo conteggi, ore e date.
>    - Gli schemi chiusi dei tre compiti passano a `schemaVersion` 2. Un rapporto già salvato con la versione 1 si legge
>      ancora: la pagina lo mostra come prima e dice che allora le richieste in coda non erano distinte.
> 2. **Istruzioni fisse** del briefing, della sera e del CTO: «da decidere» sono solo le presentate; quelle in coda si
>    citano come in coda, mai come arretrato del proprietario né come un problema da risolvere oggi.
> 3. **Controlli**: i numeri in coda sono dati veri per `INVENTED_NUMBER`.
> 4. **Interfaccia**: in `/rapporti/{id}` i dati inviati dicono «in attesa della tua decisione» e «in coda per il tetto
>    giornaliero» con il giorno previsto; demo in `/anteprima-stile`, anche a 375 px.
> 5. **Prove**: senza database per gli schemi (versioni 1 e 2) e le etichette; su PostgreSQL reale per i fatti, con
>    richieste presentate, in coda e decise, anche con un tetto cambiato nella policy.

## Scaletta

- **0:00 – 1:30** Il problema: un briefing che dice «dodici consensi da decidere» quando oggi se ne decidono cinque.
- **1:30 – 3:30** Presentate e in coda: che cosa conta `pending` adesso e i tre campi nuovi.
- **3:30 – 5:00** Il giorno previsto con la stessa regola di `/approvazioni`, spostata in un posto solo.
- **5:00 – 6:30** Le istruzioni degli agenti: la coda non è un arretrato.
- **6:30 – 8:30** I rapporti già scritti: versione 1 e versione 2, e la nota nella pagina.
- **8:30 – 10:00** Le prove, la demo sul telefono e il punto aperto della pianificazione dei compiti.

## Testo completo

Nella puntata 48 abbiamo messo un tetto alle decisioni che il sistema chiede al proprietario ogni giorno: cinque,
proposte. Una richiesta oltre il tetto non sparisce e non si approva da sola: resta in attesa, ma in coda, e verrà
presentata in un giorno successivo. L'icona, la Home, la pagina delle approvazioni e gli avvisi Telegram lo sapevano già.
I rapporti degli agenti no: il briefing del mattino, il rapporto della sera e quello tecnico del CTO contavano tutte le
richieste in attesa, in coda comprese. Così il CEO poteva scrivere «dodici consensi da decidere» in un giorno in cui il
proprietario ne doveva decidere cinque. Era un numero vero, ma raccontato male.

La correzione parte dai dati. Nel briefing, nella sera e nel CTO il campo `pending` adesso conta solo le richieste
presentate, quelle che aspettano davvero una decisione, e la più vecchia si misura solo fra quelle. Accanto arrivano tre
campi nuovi: quante sono in coda, da quante ore aspetta la più vecchia in coda, e in che giorno è prevista l'ultima. Solo
conteggi, ore e date: mai identificativi, agenti od operazioni, come sempre nei dati che partono verso un modello.

Il giorno previsto non lo inventiamo: è la stessa regola che la pagina delle approvazioni usa per dire «prevista per
giovedì». Tetto della policy in uso, o il valore proposto se manca; richieste già presentate oggi entro il tetto;
posizione in coda. Prima quella regola viveva in due posti. L'abbiamo spostata in uno solo, nel pacchetto delle regole
pure, e il resto la riesporta: una sola funzione, un solo giorno previsto in tutto il sistema.

Poi le istruzioni fisse degli agenti. Il briefing, la sera e il CTO sanno adesso che «da decidere» vuol dire solo le
presentate. Le richieste in coda si possono citare, ma come in coda per il tetto giornaliero: mai come arretrato del
proprietario, mai come un problema da risolvere oggi. Il controllo che cerca numeri inventati le conosce già, perché
ammette solo i numeri presenti nei dati, e ora ci sono anche quelli della coda.

Resta una questione di onestà verso il passato. I rapporti già scritti hanno i dati della versione 1, dove `pending`
contava tutto. Non li riscriviamo: gli schemi diventano a versioni, la nuova è la 2, e la pagina di un rapporto di prima
lo mostra com'era, con una nota: allora le richieste in coda non erano distinte.

Le prove guardano richieste presentate entro e fuori dal tetto, in coda e già decise, con il tetto proposto e con un
tetto cambiato nella policy, e un'altra azienda che non deve comparire. La demo sul telefono, a 375 pixel, non scorre di
lato. Un punto resta aperto e lo diciamo: la pianificazione dei compiti del CEO usa ancora il blocco di prima, quindi
vede solo le presentate e non la coda. Se servirà, sarà una piccola puntata a sé.
