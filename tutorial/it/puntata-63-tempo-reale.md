# Puntata 63 — Aggiornamenti in tempo reale

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la dashboard non ricarica più le pagine a intervalli: quando nel database cambia qualcosa che
interessa al proprietario (un consenso chiesto, un rapporto finito, un compito proposto dal CEO, un'azione incerta, una
lettura della posta conclusa), la pagina aperta e i numeri sulle icone si aggiornano da soli, senza perdere ciò che si
sta scrivendo in un modulo. Un piccolo indicatore nell'intestazione dice se il collegamento è attivo.

## Prompt ottimizzati

### Prompt 1 — Eventi di dominio, flusso SSE e pagine che si aggiornano da sole

Origine: piano dell'architettura in `CLAUDE.md` («Eventi di dominio: registro in sola aggiunta nel database, pubblicato
dopo il commit e inviato al browser in tempo reale (proposta: `pg_notify` e SSE)»), baseline sezione 25 (supervisione per
eccezione, task fermi ed esiti incerti visibili), proposta di proseguimento del 30/11/2026.

Scelte del proprietario del 30/11/2026:

- si aggiornano da sole le pagine che oggi ricaricano ogni 4 secondi, i numeri sulle icone e la Home;
- l'aggiornamento è silenzioso, con un indicatore di stato nell'intestazione.

> Il proprietario vuole vedere le novità appena accadono, senza ricaricare e senza che la dashboard interroghi l'API ogni
> pochi secondi. Gli eventi sono solo segnali «qualcosa è cambiato qui»: non portano contenuti, e la pagina rilegge i
> dati dall'API come sempre (l'API resta l'unica fonte).
>
> 1. **Registro degli eventi di dominio** (migrazione 0061).
>    - Tabella `domain_events` in sola aggiunta: identificativo crescente, `organization_id`, `topic` (insieme chiuso:
>      `approvals`, `reports`, `tasks`, `ledger`, `mail`, `imports`, `calendar`, `notifications`, `comparisons`,
>      `company`, `initiatives`), tipo dell'entità, identificativo dell'entità, ora. Nessun testo, nome, importo né
>      indirizzo.
>    - Gli eventi li scrivono i trigger del database sulle tabelle che contano (consensi, rapporti, compiti e proposte,
>      registro delle azioni, notifiche, esecuzioni di importazioni, posta e calendario, candidati e email in uscita,
>      confronti, arresto di emergenza, iniziative e diario), così ogni strada, API o worker, li produce nella stessa
>      transazione del cambiamento. Le tabelle a volume alto (movimenti, fatture, rate, scadenze) non generano un evento
>      per riga: le copre l'evento dell'esecuzione che le ha scritte.
>    - Lo stesso trigger chiama `pg_notify` con il solo identificativo dell'evento: PostgreSQL consegna la notifica solo
>      al commit, quindi un rollback non pubblica nulla.
>    - Nessuna modifica né cancellazione delle righe.
> 2. **Flusso nell'API.**
>    - `GET /api/v1/events/stream` (Server-Sent Events) sotto `OwnerSessionGuard`, azienda dalla sessione.
>    - Un solo ascolto `LISTEN` per processo dell'API, con un distributore che inoltra a ogni flusso aperto solo gli
>      eventi della sua azienda, letti da `domain_events` per identificativo.
>    - Ripresa con `Last-Event-ID`: al più 500 eventi persi, solo della stessa azienda; oltre, un evento `reset` che fa
>      rileggere la pagina intera.
>    - Al ritorno del collegamento al database il distributore recupera gli eventi persi dall'ultimo identificativo visto.
>    - Commento di mantenimento ogni 25 secondi; sessione ricontrollata periodicamente: scaduta o chiusa con «Esci» ⇒ il
>      flusso si chiude. Al più pochi flussi aperti per sessione, oltre ⇒ 429.
>    - Database non raggiungibile ⇒ 503 come ogni altro indirizzo.
> 3. **Interfaccia.**
>    - Route di solo inoltro `app/eventi/route.ts` (solo GET, cookie inoltrato, nessuna cache, nessuna logica di dominio),
>      come le route del PDF.
>    - Un solo `EventSource` per scheda del browser, aperto dalla struttura delle pagine riservate.
>    - Ogni pagina dichiara gli argomenti che le interessano; la struttura aggiunge quelli dei numeri sulle icone. All'arrivo
>      di un evento pertinente la pagina si rilegge (`router.refresh`) con un piccolo ritardo che raggruppa più eventi.
>    - Se il proprietario sta scrivendo in un modulo, l'aggiornamento aspetta che abbia finito.
>    - Indicatore nell'intestazione: «In tempo reale», «Novità in attesa» mentre si scrive, «Collegamento interrotto:
>      aggiorno ogni 30 secondi» con il ricaricamento a intervalli come riserva.
>    - `AutoRefresh` resta solo come riserva; le pagine che lo usano passano agli argomenti.
> 4. **Prove:** evento nella stessa transazione e nessun evento dopo un rollback, nessun evento di un'altra azienda,
>    ripresa con `Last-Event-ID` e `reset`, flusso senza sessione 401, chiusura all'uscita, attesa mentre si scrive,
>    indicatore e riserva a intervalli; demo in `/anteprima-stile`, anche a 375 px.
>
> Nessun dato personale negli eventi, nei log o nel browser oltre a ciò che la pagina mostra già. Nessuna notifica
> Telegram nuova.

## Scaletta

- **0:00 – 1:00** Dal ricaricamento ogni 4 secondi agli eventi: perché la dashboard deve accorgersi da sola delle novità.
- **1:00 – 3:00** Il registro `domain_events`: un segnale senza contenuto, scritto dai trigger nella stessa transazione,
  `pg_notify` che parte solo al commit; quali tabelle sì e quali no.
- **3:00 – 5:00** Il flusso nell'API: un solo ascolto per processo, solo gli eventi della propria azienda, ripresa con
  `Last-Event-ID` e `reset`, sessione ricontrollata, tetto di flussi.
- **5:00 – 7:00** Il browser: la route di solo inoltro, un `EventSource` per scheda, gli argomenti delle pagine e dei numeri
  sulle icone, il raggruppamento.
- **7:00 – 8:30** Non disturbare chi scrive: «Novità in attesa», e l'indicatore con la riserva ogni 30 secondi.
- **8:30 – 10:00** Le prove, la demo a 375 px e i punti aperti: conservazione degli eventi e ordine al commit.

## Testo completo

Fino a oggi le pagine che seguono qualcosa in corso, un'importazione, un rapporto, una lettura della posta, si
rileggevano da sole ogni quattro secondi. Funziona, ma è uno spreco, e le altre pagine non si accorgevano di nulla: il
numero delle approvazioni sull'icona restava fermo finché non si cambiava pagina. Oggi la dashboard impara ad accorgersi
delle novità appena accadono.

Il cuore è una tabella nuova, `domain_events`. Un evento è solo un segnale: in quale area è cambiato qualcosa, che tipo di
oggetto, il suo identificativo e l'ora. Nessun testo, nessun nome, nessun importo. A scriverlo non è l'API né il worker, ma
un trigger del database su diciotto tabelle: consensi, rapporti, compiti, registro delle azioni, posta, importazioni,
calendario, notifiche, confronti, arresto di emergenza, iniziative. Così ogni strada lo produce, nella stessa transazione
del cambiamento. E se la riga non cambia davvero, nessun evento. Lo stesso trigger chiama `pg_notify` con il solo numero
dell'evento, e qui c'è il dettaglio importante: PostgreSQL consegna la notifica solo al commit. Se la transazione torna
indietro, nessuno saprà mai nulla. Le tabelle che si riempiono a migliaia di righe, i movimenti, le fatture, le rate, non
hanno il trigger: le copre l'evento dell'importazione che le ha scritte.

Nell'API c'è un solo ascolto per processo. Quando arriva un numero, il distributore legge l'evento e lo manda solo ai
browser della stessa azienda, con i Server-Sent Events. Se il browser si stacca e si ricollega, dice da quale evento
riprendere: fino a cinquecento si recuperano, oltre arriva un «reset» e la pagina si rilegge per intero. La sessione si
ricontrolla ogni minuto: dopo «Esci» il flusso si chiude. E una sessione non può aprirne più di sei.

Il browser non parla direttamente con l'API: passa da una route di Next.js che inoltra e basta, come quelle del PDF. Ogni
scheda apre un solo collegamento. Ogni pagina dichiara gli argomenti che le interessano, la struttura aggiunge quelli dei
numeri sulle icone, e quando arriva un evento pertinente la pagina si rilegge, aspettando un attimo per raggruppare più
eventi insieme.

C'è una regola di buona educazione: se il proprietario sta scrivendo in un modulo, la pagina non si aggiorna sotto le sue
dita. L'indicatore nell'intestazione passa a «Novità in attesa», e si aggiorna quando ha finito, o quando ci clicca sopra.
Se invece il collegamento cade, l'indicatore lo dice e la pagina torna a rileggersi ogni trenta secondi, finché il flusso
non riparte.

Le prove coprono l'evento nella stessa transazione, il rollback che non pubblica nulla, l'altra azienda che non vede niente,
la ripresa e il reset, la chiusura all'uscita, il tetto dei flussi. Restano due punti aperti: la tabella degli eventi cresce
e servirà una regola di conservazione, e gli identificativi possono arrivare al commit fuori ordine, un caso attenuato ma
non escluso.
