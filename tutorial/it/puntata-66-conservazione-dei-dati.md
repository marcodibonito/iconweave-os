# Puntata 66 — Conservazione dei dati

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il registro degli eventi di dominio, che alimenta gli aggiornamenti in tempo reale e cresce a
ogni cambiamento, non cresce più senza limite: il proprietario sceglie per quanti giorni tenerlo, e il worker toglie
ogni notte solo ciò che è più vecchio, a piccoli lotti, lasciando una riga per ogni pulizia. Le istanze del worker ormai
chiuse e non più citate da nessuna esecuzione si tolgono con una regola tecnica fissa. I registri che fanno da prova
(audit, registro delle azioni, consensi, chiamate ai modelli, rapporti, notifiche) non si toccano mai, e il database lo
impone.

## Prompt ottimizzati

### Prompt 1 — Conservazione degli eventi di dominio e delle istanze del worker

Origine: punti aperti scritti in CLAUDE.md nelle puntate 63 («`domain_events` non ha ancora una regola di
conservazione») e 65 («`worker_instances` … conservazione punto aperto»); baseline sezione 23 («Disponibilità e
ripristino») e sezione 25; scelta del proprietario dell'1/12/2026: «Conservazione dei dati».

> Due tabelle crescono senza limite: `domain_events` (una riga per ogni cambiamento di 18 tabelle) e `worker_instances`
> (una riga per ogni avvio del worker). Nessuna delle due è una prova: gli eventi servono solo a dire al browser «è
> cambiato qualcosa», le istanze solo a capire se un lavoro è stato interrotto. Vanno potate, ma con regole strette,
> scelte dal proprietario e imposte anche dal database.
>
> 1. **Impostazioni di conservazione** (migrazione 0064).
>    - Tabella `retention_settings_versions`: per azienda, versioni in sola aggiunta con la versione in fila dal
>      trigger; `domain_events_days` intero tra 1 e 365, motivo facoltativo, autore della stessa azienda.
>    - Senza versione nessuna pulizia: nulla si cancella finché il proprietario non sceglie. Valore proposto 30 giorni,
>      mostrato come «proposto, non approvato» e mai applicato da solo.
>    - Tipo d'audit `retention_settings_changed` (del proprietario, nella stessa transazione).
> 2. **Cancellazione ammessa solo così.**
>    - Il divieto di cancellare righe di `domain_events` (migrazione 0061) resta per ogni strada tranne una: la funzione
>      di pulizia, che imposta per la sola transazione un'impostazione locale. Il trigger, anche con quella, ammette
>      solo righe più vecchie dei giorni della versione in uso della stessa azienda; senza versione, niente. `TRUNCATE`
>      resta vietato.
>    - `worker_instances` si cancella solo se l'istanza è chiusa (arresto registrato, oppure battito più vecchio della
>      soglia del worker perso), più vecchia di `WORKER_INSTANCE_RETENTION_DAYS` = 90 giorni (regola tecnica, nessun dato
>      d'azienda) e non citata da nessuna esecuzione (rapporti, righe dei confronti, backup, importazioni, posta,
>      calendario): le chiavi esterne restano e il trigger lo ricontrolla.
>    - Tutte le altre tabelle restano come sono. Un elenco chiuso `RETENTION_TABLES` nel codice dice quali tabelle la
>      pulizia può toccare; una prova fallisce se il codice della pulizia ne nomina un'altra.
> 3. **Pulizia del worker.**
>    - Tabella `retention_runs`: azienda (nulla per la parte di sistema), origine `scheduled|manual`, stati
>      `queued → running → completed|failed`, data limite usata, versione delle impostazioni, righe tolte per tabella,
>      se ne restano altre, codice d'errore chiuso, istanza del worker; righe finite immutabili, nessuna cancellazione;
>      una sola esecuzione in coda o in corso per azienda.
>    - Coda `retention-tick` ogni ora (`stately`): una pulizia al giorno dopo le 03:30 nel fuso Europe/Rome, solo per le
>      aziende con una versione; coda `retention-run` con `retryLimit: 0`, presa in carico con compare-and-set e lease,
>      istanza registrata come nella puntata 65.
>    - Cancellazione a lotti di 5000 righe, ognuno in una transazione breve sotto un lock consultivo per azienda, al più
>      200000 righe per esecuzione (il resto la notte dopo, detto nella riga); mai una transazione aperta a lungo.
>    - Il flusso degli eventi (SSE) non deve perdere nulla di nascosto: un `Last-Event-ID` più vecchio del primo evento
>      ancora conservato per l'azienda risponde `event: reset`, come oggi oltre i 500 eventi.
>    - L'arresto di emergenza non ferma la pulizia: non è un'azione degli agenti.
> 4. **API** (sotto `OwnerSessionGuard`): `GET /retention` (impostazione in uso o assente, conteggio, evento più vecchio
>    e dimensione delle tabelle, ultima pulizia, prossima prevista), `GET|PUT /retention/settings` (`expectedVersion`,
>    409 di versione, 422 col campo), `GET /retention/settings/versions`, `GET /retention/runs` e `GET
>    /retention/runs/{id}`, `POST /retention/runs` (202; 409 se ce n'è una in corso o se manca l'impostazione).
> 5. **Interfaccia**: quattordicesima scheda di Impostazioni «Conservazione» con lo stato in parole, che cosa si toglie e
>    che cosa non si tocca mai, il modulo con il valore proposto e la conferma che dice quante righe si toglierebbero
>    oggi, le versioni, le pulizie con l'esito e «Pulisci adesso» con conferma; riga nel riepilogo di Impostazioni e in
>    «Da guardare» della Home solo se l'ultima pulizia non è riuscita; demo in `/anteprima-stile` anche a 375 px.

## Scaletta

- **0:00 – 1:00** Due tabelle che crescono da sole: gli eventi del tempo reale e gli avvii del worker.
- **1:00 – 2:30** Che cosa si pota e che cosa non si tocca mai: l'elenco chiuso e la prova che legge i sorgenti.
- **2:30 – 4:30** Il database decide l'ultima parola: l'impostazione della transazione, i giorni dell'azienda, le istanze
  chiuse, vecchie e non citate.
- **4:30 – 6:30** La pulizia di notte: lotti piccoli, tetto per esecuzione, una riga per ogni pulizia, ripresa come nella
  puntata 65.
- **6:30 – 7:30** Il tempo reale non perde nulla di nascosto: il `reset` del flusso.
- **7:30 – 10:00** La scheda «Conservazione»: valore proposto, anteprima, conferma, «Pulisci adesso», e la demo sul
  telefono.

## Testo completo

Nella puntata 63 abbiamo dato al browser gli aggiornamenti in tempo reale. Ogni volta che cambia un consenso, un rapporto,
un compito o una riga del registro, il database scrive un evento e lo annuncia. Funziona bene, ma ha un prezzo: quella
tabella cresce a ogni cambiamento, per sempre. Nella puntata 65 è arrivata la seconda: una riga per ogni avvio del
worker. In tutte e due le puntate abbiamo scritto la stessa frase nei punti aperti: conservazione da decidere. Oggi la
decidiamo.

La prima domanda è che cosa si può togliere. Né gli eventi né gli avvii del worker sono prove. Gli eventi servono solo a
dire al browser «è cambiato qualcosa, ricarica»; la verità resta nelle tabelle vere. Gli avvii servono a capire se un
lavoro è stato interrotto. Le prove sono altre: l'audit, il registro delle azioni esterne, i consensi, le chiamate ai
modelli, i rapporti, le notifiche. Quelle non si toccano, e non lo diciamo soltanto: nel codice c'è un elenco chiuso con
due nomi, e una prova legge i sorgenti della pulizia e fallisce se compare una cancellazione su qualunque altra tabella.

La seconda domanda è chi decide quanto tenere. Non io e non il codice: il proprietario. La migrazione 0064 aggiunge le
impostazioni di conservazione a versioni, come il tetto di spesa e i backup. Finché non c'è una versione, la pulizia non
toglie nemmeno un evento. Il valore che proponiamo è trenta giorni, ed è scritto «proposto, non approvato»: compare nel
modulo solo se non hai mai scelto, e non si salva da solo.

Poi c'è il database, che ha l'ultima parola. Dalla puntata 63 un trigger vietava di cancellare gli eventi. Il divieto
resta per ogni strada tranne una: la funzione di pulizia, che per la sola transazione accende un'impostazione locale.
Anche con quell'impostazione il trigger rilegge i giorni scelti dall'azienda e rifiuta un evento più recente. Senza
impostazioni, rifiuta tutto. Per gli avvii del worker la regola è tecnica: si toglie un'istanza solo se è chiusa, se
l'ultimo segno di vita ha più di novanta giorni e se nessuna esecuzione la cita. Rapporti, confronti, backup,
importazioni, posta, calendario: se uno di questi dice «mi ha preso quell'istanza», l'istanza resta. Svuotare la tabella
in un colpo resta vietato.

La pulizia la fa il worker, di notte. Ogni ora un giro controlla se è dovuta: dopo le tre e mezza di Roma accoda una
pulizia per ogni azienda che ha scelto i giorni, più una di sistema per gli avvii del worker. La pulizia prende il lavoro
come abbiamo imparato nella puntata 65: confronto e scambio, lease, istanza registrata. Se il worker si ferma a metà, la
pulizia si chiude subito come interrotta. Cancella a lotti di cinquemila righe, ognuno in una transazione breve sotto un
lock dell'azienda, al massimo duecentomila righe per notte; se ne restano altre lo scrive, e continua la notte dopo. E se
il proprietario cambia i giorni mentre la pulizia lavora, il lotto successivo usa già la regola più stretta.

Un dettaglio che conta: il tempo reale. Quando il browser si ricollega, chiede gli eventi dopo l'ultimo che ha visto. Se
nel frattempo la pulizia ha tolto eventi più nuovi di quel punto, la risposta sarebbe incompleta senza dirlo. Per questo
ogni pulizia ricorda l'identificativo più alto che ha tolto, e il flusso, se il browser riparte da prima, risponde
«reset»: la pagina si ricarica intera invece di perdere qualcosa di nascosto.

Infine l'interfaccia: la quattordicesima scheda di Impostazioni, «Conservazione». In cima lo stato in parole: quanti
eventi ci sono, il più vecchio, lo spazio, la prossima pulizia. Poi che cosa si toglie e che cosa non si tocca mai.
Scegliere i giorni è un gesto in due passi: scrivi il numero, vedi quanti eventi si toglierebbero oggi, confermi. Sotto
ci sono le versioni con il motivo e l'elenco delle pulizie, ognuna con l'esito; quella non riuscita è in rosso e dice il
perché. «Pulisci adesso» chiede conferma e tocca solo gli eventi della tua azienda. La Home non dice niente finché va
tutto bene; se l'ultima pulizia non riesce, compare una riga in «Da guardare». E la demo, aperta a 375 pixel, non scorre
di lato.

Una cosa resta aperta, ed è giusto dirla: i giorni non li ho scelti io. Finché il proprietario non decide, il sistema
conserva tutto, come prima.
