# Puntata 96 — Il battito che sbaglia undici volte di fila

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un aggiornamento che continua a fallire non si ripete all'infinito: il battito aspetta di più dopo ogni
errore, al terzo si ferma, dice perché e avvisa il proprietario una volta.

## Prompt ottimizzati

### Prompt 1 — Un freno agli errori ripetuti

Origine: errore osservato sul vero il 13 e 14/12/2026 (undici `TIMEOUT` di fila di `rnd.task_update`, ognuno di 15–20
minuti, con un modello locale); baseline, sezioni 6, 24 e 26; regole 1, 3, 4 e 9; scelta del proprietario del 18/12/2026, «Freno
agli errori».

> Il battito richiede un aggiornamento a ogni intervallo anche se i precedenti sono falliti tutti. Nessuno lo ferma e nessuno
> avvisa. Con un modello a pagamento ogni chiamata dall'esito incerto addebita l'intera prenotazione sul tetto di spesa.
>
> 1. **Contare gli errori**: regola pura sugli aggiornamenti finiti di un compito, dal più recente. Contano quelli non riusciti
>    o negati per un motivo che si ripeterebbe (tempo scaduto, risposta non valida, modello non collegato o non ammesso…); non
>    contano e non interrompono la fila le interruzioni del worker e i rifiuti che hanno già un loro motivo di salto. Ogni
>    codice d'esito è classificato: uno nuovo non compila finché non lo si fa.
> 2. **Aspettare di più**: dopo il primo errore vale l'intervallo, dopo il secondo il doppio, mai oltre 24 ore in più del
>    normale. Al terzo il battito si ferma su quel compito con il motivo `UPDATES_FAILING`.
> 3. **Ripartire**: un aggiornamento riuscito, un messaggio del proprietario, un cambio del compito, del modello dell'agente o
>    del battito azzerano il conto. «Chiedi un aggiornamento adesso» resta sempre possibile: se riesce, il battito riparte.
> 4. **Dirlo**: il motivo è del proprietario, quindi vale l'avviso `task_heartbeat_stopped` di sempre. La pagina dice quanti
>    errori, qual è l'ultimo e che cosa fare, con il rimando al rapporto.
> 5. Nessun nuovo tentativo immediato, nessuna chiamata di prova, nessuna azione esterna: la regola 4 non cambia.

## Scaletta

- **0:00 – 1:30** Undici errori in una notte, visti nei dati veri.
- **1:30 – 3:00** Perché ripetere non è sempre sbagliato, e quando lo diventa.
- **3:00 – 5:00** Che cos'è un errore: ogni codice ha il suo posto.
- **5:00 – 6:30** Aspettare il doppio, poi fermarsi.
- **6:30 – 8:30** Che cosa fa ripartire il battito.
- **8:30 – 10:00** Una sola lettura per tutti, e i punti che restano aperti.

## Testo completo

Questa puntata nasce da una notte andata male. Stavo per costruire altro, ma prima abbiamo guardato i dati veri. Tra la sera
del tredici e la mattina del quattordici dicembre il battito ha chiesto lo stesso aggiornamento all'agente della ricerca undici
volte. Undici volte il modello non ha risposto in tempo. Ogni tentativo è durato più di un quarto d'ora. La volta dopo, con
gli stessi dati, ha risposto in meno di un minuto.

Il modello gira sul Mac, e probabilmente il Mac era in stop. Non possiamo dimostrarlo, e non importa: domani la causa sarà
un'altra. Il difetto vero è che nessuno contava.

Riprovare non è sbagliato. Un errore capita, e un'ora dopo può andare bene. Sbagliato è riprovare sempre allo stesso modo senza
imparare nulla. Qui il modello era gratuito. Con uno a pagamento, ogni chiamata scaduta conta per intero sul tetto di spesa,
perché non sappiamo se il fornitore l'ha fatta pagare.

Prima domanda: che cos'è un errore? Se riavvio il worker mentre l'agente lavora, quell'aggiornamento si chiude, ma l'agente non
ha sbagliato. Se il tetto di spesa è finito, c'è già un altro motivo che lo dice. Così ogni codice d'esito ha il suo posto:
conta, oppure è neutro. E se domani ne aggiungiamo uno, il programma non compila finché non decidiamo.

Poi la regola. Dopo il primo errore si riprova al giro normale. Dopo il secondo si aspetta il doppio. Al terzo ci si ferma. Con
il battito a un'ora quella notte avrebbe avuto tre tentativi invece di undici.

Fermarsi è facile. La parte delicata è ripartire. Il conto si azzera quando un aggiornamento riesce, oppure quando il
proprietario fa qualcosa che può aver tolto la causa: scrive un messaggio, cambia il compito, cambia il modello. E può sempre
chiedere un aggiornamento a mano. Se riesce, il battito riprende da solo. Se fallisce, resta fermo, e non manda altre undici
richieste.

Il numero degli errori non è scritto da nessuna parte. Lo calcola una sola funzione, dai rapporti che esistono già. La usano il
giro del battito, il controllo finale prima di creare la richiesta, l'avviso su Telegram e la pagina. Dicono lo stesso numero
perché è lo stesso calcolo.

Nella scheda del compito adesso si legge quanti errori ci sono stati, qual è l'ultimo e quando si riprova. Dopo un'ora da fermo
arriva un avviso, uno solo.

Resta un limite, scritto nel registro delle decisioni. Se riaccendi il modello e basta, il sistema non lo sa. Serve un tuo
gesto. Preferiamo così: meglio un battito che aspetta di uno che insiste tutta la notte.
