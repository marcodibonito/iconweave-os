# Puntata 97 — Il calendario fermo da tre settimane

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata, quando un servizio esterno rifiuta le credenziali, la Home dice quale, da quando e che cosa fare;
Telegram avvisa una volta per guasto invece che a ogni tentativo, e dice quando il collegamento è tornato.

## Prompt ottimizzati

### Prompt 1 — I collegamenti da rinnovare

Origine: guasto osservato sul vero (dieci sincronizzazioni del calendario fallite su dieci dal 25/11 al 14/12/2026, tutte
`UNAUTHORIZED`, dieci avvisi Telegram e nessuna riga in Home); baseline, sezioni 13, 22 e 24; regole 1, 3, 5, 8 e 9; scelta
del proprietario del 18/12/2026, «Collegamenti da rinnovare».

> Google rifiuta il permesso del calendario da tre settimane. Ogni tentativo manda un avviso uguale al precedente, la Home tace
> e nessuno collega i dieci errori a un solo guasto, che solo il proprietario può riparare.
>
> 1. **Un solo stato per collegamento**: regola pura sulle esecuzioni già salvate di calendario, posta, Fatture in Cloud, e
>    sulle azioni già nel registro per l'invio di email e la scrittura su Fatture in Cloud. Ogni codice d'esito è classificato
>    in modo esaustivo: credenziale rifiutata (la ripara il proprietario), collegamento riuscito, oppure neutro (rete, limiti,
>    arresti del worker). Da rinnovare = l'ultimo esito che conta è un rifiuto; con da quando, quanti tentativi e ultimo
>    successo. Niente di salvato, nessuna chiamata di prova al servizio.
> 2. **Un avviso per guasto**: un rifiuto di credenziali non genera più l'avviso di ogni esecuzione, ma uno solo per serie;
>    quando il collegamento torna, uno solo che lo dice. Gli altri errori avvisano come prima. Il riepilogo del mattino conta i
>    collegamenti ancora da rinnovare. Testi fissi, soli conteggi.
> 3. **Dirlo dove si guarda**: riga in «Da guardare» della Home, stato in Impostazioni e fascia nella pagina del servizio, con
>    che cosa è fermo, da quando e il comando da lanciare nel proprio terminale. Mai segreti, mai un pulsante che li chiede.
> 4. **La causa giusta**: i messaggi dicono le cause documentate da Google per quel permesso. Il permesso di un'app esterna
>    ancora «in prova» scade dopo 7 giorni; il cambio della password vale solo per i permessi di Gmail.
> 5. I tentativi pianificati continuano: non costano e sono il modo in cui il sistema si accorge che il collegamento è tornato.

## Scaletta

- **0:00 – 1:30** Dieci errori uguali nei dati veri, e una Home che tace.
- **1:30 – 3:00** Dieci errori o un guasto solo?
- **3:00 – 5:00** Rifiutato, riuscito, neutro: che cosa dice un esito.
- **5:00 – 6:30** Un avviso quando si ferma, uno quando torna.
- **6:30 – 8:00** Dire che cosa fare, non solo che cosa è rotto.
- **8:00 – 9:00** La causa: leggere la documentazione prima di scriverla.
- **9:00 – 10:00** Perché continuiamo a riprovare, e i limiti.

## Testo completo

Prima di scegliere che cosa costruire guardiamo sempre i dati veri. Stavolta dicevano una cosa scomoda. Il calendario delle
scadenze non si aggiorna dal venticinque novembre. Dieci sincronizzazioni, dieci rifiuti. Google non accetta più il permesso
che gli avevamo dato.

Il sistema lo sapeva. Ha mandato dieci avvisi su Telegram, tutti uguali. E proprio perché erano uguali, non li ho più guardati.
La Home, invece, non diceva niente.

Dieci errori sembrano dieci problemi. Qui il problema era uno: un permesso da rinnovare. E poteva farlo una persona sola, io.
Riprovare non serviva a ripararlo.

Allora la prima cosa è distinguere gli esiti. Se il servizio dice che le credenziali non valgono, è un rifiuto. Se
l'operazione riesce, il collegamento funziona. Tutto il resto è neutro: la rete che cade, il servizio occupato, il worker che
si riavvia. Un esito neutro non dice nulla sul permesso, quindi non apre un guasto e non lo chiude. Ogni codice deve stare in
uno di questi gruppi, altrimenti il programma non compila.

La regola è una riga. Conta l'ultimo esito che dice qualcosa. Se è un rifiuto, il collegamento è da rinnovare, dal primo
rifiuto della fila.

Da qui vengono gli avvisi. Uno quando il collegamento si ferma. Uno quando torna. In mezzo, silenzio, tranne una riga nel
riepilogo del mattino finché il problema resta. Gli altri errori avvisano come prima.

Poi c'è la Home. Adesso ha una riga che dice quale collegamento è fermo e da quando. Porta a una pagina che spiega che cosa non
sta succedendo, quante volte abbiamo provato, quando ha funzionato l'ultima volta e quali comandi lanciare. I comandi si
lanciano nel proprio terminale: la dashboard non chiede credenziali e non le mostra.

Sulla causa abbiamo trovato un nostro errore. Il messaggio diceva che forse era cambiata la password. La documentazione di
Google dice che il cambio della password conta solo per i permessi di Gmail. Dice invece un'altra cosa: se il progetto è
esterno e ancora in prova, il permesso dura sette giorni. Il nostro era del quattordici novembre. Le date tornano, ma non è una
prova, e infatti la pagina la chiama causa possibile.

Continuiamo a riprovare ogni giorno? Sì. Un tentativo rifiutato non costa nulla, ed è il modo in cui il sistema scopre che il
permesso è stato rinnovato. Non facciamo chiamate di prova.

Resta un limite. L'invio delle email e la scrittura su Fatture in Cloud partono solo con il mio consenso, quindi nessuno ci
riprova da solo. Dopo il rinnovo risultano ancora fermi fino al primo uso riuscito. La pagina lo dice.
