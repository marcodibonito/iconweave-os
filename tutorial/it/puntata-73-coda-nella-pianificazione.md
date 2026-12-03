# Puntata 73 — La coda dei consensi nella pianificazione del CEO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CEO, quando propone i compiti agli agenti, sa anche quante richieste di consenso aspettano
in coda per il tetto giornaliero e in che giorno verrà presentata l'ultima. Le tratta come un limite di capacità dei
prossimi giorni, non come lavoro arretrato: non propone compiti che chiedono altri consensi a breve quando la coda già
arriva oltre oggi, e non propone mai compiti per «smaltire» la coda. I rapporti di pianificazione già salvati restano
leggibili con la forma di allora.

## Prompt ottimizzati

### Prompt 1 — Richieste in coda nei dati della pianificazione dei compiti

Origine: punto aperto scritto in CLAUDE.md nella puntata 68 («la pianificazione dei compiti del CEO
(`readTaskPlanningFacts`) tiene il blocco `approvals` di prima e non riceve la coda»); puntate 48 (tetto giornaliero
delle decisioni, regola 6, D11) e 62 (compiti e proposte del CEO); scelta del proprietario del 3/12/2026, «Coda nella
pianificazione».

> Oggi `readTaskPlanningFacts` (`packages/database/src/task-planning.ts`) copia dal briefing solo tre campi dei consensi
> (`pending` delle presentate, `oldestPendingHours`, `approvedExpiringWithin24h`) e lo schema
> `taskPlanningCompanySchema` (`packages/contracts/src/task-planning.ts`) usa `briefingApprovalsV1Schema`. Le richieste
> in coda per il tetto non arrivano al CEO.
>
> 1. **Dati.** I fatti della pianificazione passano a `schemaVersion` 2 e il blocco `company.approvals` usa la forma
>    del briefing v2 (`briefingApprovalsSchema`: `pending` e `oldestPendingHours` delle sole presentate, `queued`,
>    `oldestQueuedHours`, `lastQueuedExpectedDay`, `approvedExpiringWithin24h`), letta dalla stessa transazione con la
>    stessa regola (`readApprovalQueueFacts`, già usata da briefing, sera e CTO): un numero, una regola. Nessuna
>    migrazione, nessun nome, nessun testo nuovo verso il modello.
> 2. **Rapporti salvati.** `taskPlanningFactsV1Schema` e `taskPlanningStoredFactsSchema` (unione discriminata per
>    `schemaVersion`) come per i tre compiti della puntata 68: i rapporti v1 si rileggono e la pagina del rapporto lo
>    dice («Allora le richieste in coda non erano distinte», la frase di `queueNoteFor`). Ogni lettore dei dati salvati
>    (interfaccia, prove, controlli) usa lo schema salvato, mai quello nuovo.
> 3. **Istruzioni fisse** del compito `ceo.task_planning` (`apps/worker/src/agent-reports/task-planning.ts`): «da
>    decidere» sono solo le presentate; quelle in coda sono capacità già impegnata dei prossimi giorni, non arretrato né
>    lavoro da proporre; con `lastQueuedExpectedDay` oltre oggi non proporre compiti il cui passo successivo porta subito
>    a nuove richieste di consenso, e dirlo nelle ipotesi; mai proporre di aggirare, anticipare o smaltire la coda (la
>    presentazione anticipata è solo del proprietario). `INVENTED_NUMBER` ammette i nuovi valori e la data.
> 4. **Interfaccia.** Dove compaiono i dati inviati della pianificazione (`/rapporti/{id}`, demo in `/anteprima-stile`),
>    le righe nuove in parole come per il briefing; v1 con la nota.
> 5. **Prove**: dati v2 con presentate, in coda e decise su PostgreSQL reale (stessi numeri del briefing della stessa
>    azienda e dello stesso istante, altra azienda mai contata, giorno previsto col tetto della policy e col proposto);
>    rilettura di un rapporto v1; istruzioni; controllo dei numeri; pagina del rapporto v1 e v2. Il tetto e le proposte
>    del CEO non cambiano regola.

## Scaletta

- **0:00 – 1:00** Il punto aperto della puntata 68: il CEO che pianifica non vede la coda.
- **1:00 – 2:30** Perché conta: il tetto giornaliero delle decisioni è una capacità, e la coda la impegna.
- **2:30 – 4:30** I dati: lo stesso blocco del briefing, letto nella stessa transazione, un numero e una regola.
- **4:30 – 6:00** I rapporti già salvati: due versioni dei dati e una nota onesta, diversa da quella del briefing.
- **6:00 – 8:00** Le istruzioni fisse: capacità, non arretrato; niente compiti che chiedono subito altri consensi.
- **8:00 – 10:00** Le prove e che cosa non cambia: tetto delle proposte, regole, nessuna migrazione.

## Testo completo

Nella puntata 68 abbiamo insegnato al briefing, al rapporto della sera e al rapporto del CTO a distinguere due cose: le
richieste di consenso che il proprietario deve decidere oggi e quelle che aspettano in coda perché il tetto
giornaliero delle decisioni è già pieno. E avevamo lasciato un punto aperto: il CEO, quando propone i compiti agli
agenti, riceveva ancora la forma vecchia, tre numeri, senza la coda. Oggi lo chiudiamo.

Perché conta? Il tetto giornaliero dice quante decisioni ordinarie al giorno possono arrivare al proprietario. Se la
coda arriva già a dopodomani, ogni compito che porta subito a un'email da approvare o a una scrittura su un servizio
esterno allunga quella coda. Il CEO non decide nulla, è al grado A, ma propone: e una proposta che ignora la capacità
del proprietario è una proposta peggiore.

I dati prima di tutto. Non abbiamo scritto una lettura nuova. La pianificazione prende i numeri del briefing, letti
nella stessa transazione, e adesso prende anche il blocco intero dei consensi, così com'è: le richieste presentate da
decidere, la più vecchia, quante sono in coda, la più vecchia della coda e il giorno in cui verrà presentata l'ultima.
È lo stesso oggetto del briefing, calcolato con la stessa funzione, quindi i numeri coincidono per costruzione. Una
prova lo verifica comunque, su PostgreSQL vero, con richieste presentate, in coda e decise, un'altra azienda che non
deve mai spostare nulla, e il giorno previsto calcolato col tetto della policy e con quello proposto.

Poi i rapporti già salvati. I dati inviati al modello sono una fotografia, e una fotografia non si riscrive. Quindi la
forma dei dati sale alla versione 2, e la versione 1 resta leggibile con il suo schema. Qui c'era una sottigliezza: per
il briefing la nota sui rapporti vecchi dice che «in attesa della tua decisione» contava anche la coda. Per la
pianificazione è vero solo fino al 2 dicembre, perché dalla puntata 68 quel numero contava già solo le presentate.
L'agente se n'è accorto e ha scritto una nota sua, che dice esattamente questo. Meglio una frase in più che una frase
sbagliata.

Le istruzioni fisse del CEO dicono ora tre cose. Da decidere sono solo le richieste presentate. Quelle in coda sono
capacità già impegnata dei prossimi giorni: non sono arretrato, non sono un problema di oggi, non sono lavoro da
proporre. E se la coda arriva oltre oggi, il CEO non propone compiti il cui passo successivo porta subito a nuove
richieste di consenso, e lo scrive nelle note come ipotesi. In più, un divieto: mai proporre di aggirare, anticipare o
smaltire la coda. Presentare prima una richiesta lo decide solo il proprietario.

Il controllo dei numeri inventati non è cambiato: prende i numeri ammessi da tutti i dati inviati, quindi i conteggi
della coda e la data passano da soli. Una prova lo conferma, e conferma che un numero assente dai dati resta un errore
grave.

Che cosa non cambia: il tetto delle proposte del CEO, le regole con cui il codice crea o scarta le proposte, il
database. Nessuna migrazione. Le prove salgono a quattromilaquattrocentosessantadue senza database, e quelle su
PostgreSQL passano tutte. Il CEO vede un po' meglio il calendario del proprietario, e continua a proporre soltanto.
