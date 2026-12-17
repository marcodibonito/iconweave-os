# Puntata 94 — Quando il battito si ferma per la spesa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un compito fermo per la spesa dice perché. Se basta aspettare il giorno o il mese dopo, nessuno
disturba il proprietario. Se invece la spesa non ci starà mai finché il proprietario non cambia qualcosa, arriva l'avviso
Telegram e la pagina dice che cosa fare.

## Prompt ottimizzati

### Prompt 1 — Distinguere i motivi della spesa

Origine: punto aperto della puntata 92 in `docs/DECISIONI.md`; baseline, sezioni 6 e 26; regole 1, 3, 6 e 9; scelta del
proprietario del 16/12/2026, «Battito fermo per la spesa».

> Il battito salta un compito con `BUDGET_EXHAUSTED` per cinque rifiuti diversi di `decideBudget`. Due si sciolgono da soli
> (tetto del giorno e del mese), tre no: il costo massimo di un aggiornamento supera il tetto per singola chiamata, oppure
> non si può calcolare (valuta senza cambio, strada senza tetto d'uscita). E `AGENT_BUDGET_REACHED` nasconde un caso uguale:
> un tetto dell'agente maggiore di zero ma più basso del costo di un solo aggiornamento non si libera nemmeno a inizio mese,
> e le soglie della spesa non avvisano mai.
>
> 1. **Tre motivi di salto nuovi**: `CALL_BUDGET_EXCEEDED`, `COST_NOT_COMPUTABLE`, `AGENT_BUDGET_TOO_LOW`.
>    `BUDGET_EXHAUSTED` resta per giorno e mese; `AGENT_BUDGET_REACHED` per il tetto consumato e per il tetto a zero, che è
>    una scelta del proprietario. Una sola regola pura in core traduce il rifiuto nel motivo, e un codice di rifiuto nuovo
>    non compila finché non si classifica.
> 2. **Gli avvisi**: i tre motivi nuovi sono del proprietario (`HEARTBEAT_SKIP_RESOLVER`), quindi dopo 60 minuti parte
>    l'avviso di sempre, con il testo fisso e il solo conteggio. Gli altri restano silenziosi.
> 3. **Il database**: una migrazione allarga i codici ammessi dei salti e quelli che il guardiano delle notifiche accetta;
>    una prova confronta gli elenchi di codice e database.
> 4. **L'interfaccia**: per ogni motivo che cosa è successo e che cosa fare, con il rimando alla pagina giusta; testi vecchi
>    corretti (la nota del battito diceva ancora «nessuna notifica Telegram»); demo aggiornata.
> 5. Nessun tetto cambia da solo e nessun modello viene chiamato per saperlo.

## Scaletta

- **0:00 – 1:30** Un compito fermo per sempre, e nessuno lo sa.
- **1:30 – 3:30** Cinque rifiuti sotto una sola etichetta: quali passano da soli e quali no.
- **3:30 – 5:00** Il caso nascosto: il tetto dell'agente più basso di un solo aggiornamento.
- **5:00 – 7:00** Una sola traduzione, e il compilatore che fa da guardia.
- **7:00 – 8:30** La migrazione e l'avviso Telegram.
- **8:30 – 10:00** Che cosa legge il proprietario, e i punti che restano aperti.

## Testo completo

Il battito fa tornare gli agenti sui compiti senza che nessuno lo chieda. Quando non può farlo, scrive il motivo. Uno di questi
motivi era «tetto di spesa raggiunto», e per quel motivo non avvisavamo nessuno: domani, o il mese prossimo, il tetto si libera
e il battito riparte da sé.

Era vero solo a metà. Sotto quella etichetta c'erano cinque rifiuti diversi. Due passano davvero da soli: il tetto del giorno e
quello del mese. Gli altri no. Se un solo aggiornamento può costare più del tetto per singola chiamata, domani sarà uguale. Se
il costo non si può calcolare, perché la voce del modello ha prezzi che non riusciamo a limitare, domani sarà uguale. Il
compito restava fermo per sempre, in silenzio.

Guardando il codice è uscito un terzo caso. Ogni agente può avere un tetto mensile proprio. Se quel tetto è più basso del costo
di un solo aggiornamento, l'agente non spende mai nulla. E se non spende nulla, l'avviso dell'ottanta per cento non scatta mai.
Anche qui, silenzio.

La correzione sta in una funzione sola, pura. Riceve il rifiuto, il costo massimo e il tetto dell'agente, e restituisce il
motivo. Non ha un caso «altrimenti»: se domani aggiungiamo un nuovo tipo di rifiuto, il programma non compila finché qualcuno
non decide se quel rifiuto passa da solo o chiede il proprietario. È il compilatore a ricordarcelo, non la nostra memoria.

C'è una distinzione voluta. Un tetto a zero ferma l'agente, ma è una scelta: chi scrive zero sa che cosa sta facendo, e non gli
mandiamo un avviso. Un tetto di dieci centesimi, quando un aggiornamento può costarne quindici, è quasi sempre una svista.

Il database ha le stesse regole. La migrazione aggiunge i tre motivi a quelli ammessi e a quelli per cui il guardiano delle
notifiche accetta l'avviso. Una prova legge gli elenchi dal database e li confronta con quelli del codice: se uno dei due cambia
da solo, si rompe. I salti già scritti non si toccano: al giro successivo il battito li riscrive col motivo giusto.

L'avviso Telegram è quello di sempre: parte dopo un'ora, dice quanti compiti hanno il battito fermo e porta alla pagina. Nessun
titolo, nessun importo. Nella pagina ogni motivo ha due parti: che cosa è successo e che cosa si può fare. E alzare il tetto non
è mai l'unica strada: prima c'è quasi sempre un modello meno caro.

Restano tre punti aperti, scritti nel registro delle decisioni. Il battito guarda solo il modello principale, quindi può
fermarsi anche quando la riserva ci starebbe. In un caso raro l'avviso può ripetersi una volta al giorno. E i rapporti
pianificati hanno un difetto simile: nascono anche se non ci stanno, e vengono negati dopo. Li abbiamo trovati, li abbiamo
scritti, e non li abbiamo corretti di nascosto in questa puntata.
