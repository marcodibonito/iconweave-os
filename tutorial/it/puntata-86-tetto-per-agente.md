# Puntata 86 — Un tetto di spesa per ogni agente

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può dare a ciascun agente un tetto di spesa mensile per i modelli, dentro il tetto
generale dell'azienda. Quando un agente arriva al suo tetto si ferma da solo e gli altri continuano a lavorare. È il
modo in cui un'azienda ad agenti tiene i costi sotto controllo reparto per reparto, senza che un agente troppo attivo
consumi il budget di tutti.

## Prompt ottimizzati

### Prompt 1 — Il tetto mensile per agente

Origine: scelta del proprietario del 12/12/2026 («Tetto di spesa per agente», dopo la domanda su che cosa manca per
un'autonomia simile a Paperclip); baseline sezioni 6, 26 e 31 («Costi non attribuibili», budget), decisione D06 (tetto
di spesa, opzione B), regole 1, 6, 9 e 11.

> Oggi il tetto di spesa dei modelli (puntata del 18/11/2026, `model_budget_versions`) vale per tutta l'azienda: mese,
> giorno e chiamata. Aggiungi un tetto mensile facoltativo per ciascun agente (`ceo`, `cfo`, `cmo`, `cto`, `rnd`).
>
> 1. **Il dato**: versioni in sola aggiunta per azienda e agente, in fila, con il tetto del mese in euro (anche 0, che
>    ferma l'agente; oppure nessun tetto proprio, e allora vale solo quello generale), motivo obbligatorio, autore e
>    audit nella stessa transazione. Nessun valore proposto e nessun valore applicato da solo: senza una versione
>    l'agente ha solo il tetto generale, come oggi.
> 2. **La regola**: decisione pura con un codice nuovo, tetto dell'agente superato, calcolata su speso più prenotato
>    delle chiamate dell'agente nel mese di Roma più il costo massimo della chiamata, con gli stessi centesimi esatti del
>    tetto generale. Il tetto generale resta sempre valido: un tetto dell'agente più alto non lo allarga. I confronti tra
>    modelli non sono di nessun agente e non contano.
> 3. **Dove si applica**: nella porta dei modelli, sotto lo stesso lock del tetto generale (negata ⇒ riga `denied`,
>    nessuna rete, la riserva prova con le stesse regole); di nuovo nel database con un trigger; nel preflight dei
>    rapporti, delle catene commerciali e dei confronti; nel battito e nelle pianificazioni dei rapporti, che saltano col
>    motivo invece di chiamare.
> 4. **Avvisi**: Telegram all'80% e al 100% del tetto dell'agente nel gruppo spegnibile della spesa, testo fisso con il
>    solo nome dell'agente e le percentuali, mai testo dei modelli.
> 5. **Interfaccia**: in `/impostazioni/modelli/spesa` una sezione «Tetto per agente» con speso, prenotato, residuo e
>    barra per agente, cambio con conferma che dice se il tetto sale o scende e l'avviso quando supera quello generale,
>    storia delle versioni; il motivo del blocco in parole nelle richieste spente; una riga in «Da guardare» della Home
>    quando un agente è all'80% o fermo; demo in `/anteprima-stile`.
> 6. **Prove**: regole pure, vincoli e trigger del database con le chiamate in corsa, porta dei modelli, battito e
>    pianificazioni, API e interfaccia, isolamento tra aziende.

## Scaletta

- **0:00 – 1:30** Il problema: un tetto solo per tutta l'azienda e agenti che lavorano da soli.
- **1:30 – 3:00** Il dato: versioni in sola aggiunta per agente, «nessun tetto proprio» e tetto a zero.
- **3:00 – 5:00** La regola: prima i tetti generali, poi quello dell'agente, in centesimi esatti.
- **5:00 – 6:30** Due difese: la porta dei modelli e il trigger del database, sotto lo stesso lock.
- **6:30 – 8:00** Che cosa succede quando un agente arriva al tetto: battito, pianificazioni, catene e avvisi.
- **8:00 – 10:00** La pagina della spesa: tetti per agente, conferme e la riga in Home.

## Testo completo

Fino a oggi Iconweave OS aveva un solo tetto di spesa per i modelli: quello dell'azienda, con un limite al mese, al giorno
e per chiamata. Andava bene quando ogni chiamata partiva da un clic del proprietario. Ora gli agenti lavorano anche da
soli: il battito dei compiti, i rapporti pianificati, le catene commerciali. Con un tetto unico, un agente molto attivo può
consumare il budget di tutti, e il giorno dopo il CFO non riesce più a scrivere il suo parere perché il CMO ha già speso
tutto. Oggi diamo a ogni agente un tetto suo.

Partiamo dal dato. C'è una tabella nuova, `agent_budget_versions`. Per ogni azienda e per ogni agente, il CEO, il CFO, il
CMO, il CTO e l'R&D, il proprietario scrive una versione del tetto mensile, con il motivo. Le versioni sono in fila e in
sola aggiunta: non si modificano e non si cancellano, così la storia resta. Il tetto ha due valori speciali. Il primo è
«nessun tetto proprio»: l'agente ha solo il tetto generale, esattamente come prima. Il secondo è lo zero, che ferma
l'agente, anche sui modelli gratuiti che girano sul Mac. Non c'è nessun valore proposto: finché il proprietario non
scrive un tetto, non cambia nulla.

Poi la regola. Quando un agente sta per chiamare un modello, il codice calcola il costo massimo possibile della chiamata e
lo prenota. Prima controlla i tetti generali: per chiamata, del mese e del giorno. Solo se questi lo ammettono guarda il
tetto dell'agente: quanto ha già speso nel mese di Roma, quanto ha prenotato con chiamate ancora aperte, più la
prenotazione nuova. Se supera il tetto, la chiamata è negata con un codice nuovo, `BUDGET_AGENT_MONTH_EXCEEDED`. Tutto in
centesimi esatti, con interi, senza arrotondamenti a sorpresa. E c'è un punto importante: un tetto dell'agente più alto
di quello generale non allarga nulla, perché il generale si controlla sempre prima.

Le difese sono due. La prima è nella porta dei modelli: negata vuol dire una riga `denied` nel registro delle chiamate,
nessuna richiesta in rete, e si prova la riserva con le stesse regole. La seconda è nel database: un trigger rifà lo
stesso conto all'inserimento di ogni chiamata, sotto lo stesso lock del tetto generale. Così due chiamate in corsa dello
stesso agente non possono superare il tetto insieme. Le chiamate del confronto tra modelli non sono di nessun agente e non
contano.

Che cosa succede quando un agente arriva al tetto? Il battito dei compiti non lo chiama e scrive il motivo del salto,
`AGENT_BUDGET_REACHED`. Lo stesso fanno i rapporti pianificati. Le richieste a mano mostrano il blocco prima di partire,
nella verifica preliminare, e l'anteprima della catena commerciale somma il costo massimo dei passi per agente e dice
quale agente non ci sta. Gli altri agenti continuano a lavorare. E il proprietario riceve su Telegram un avviso all'80% e
uno al 100%, con un testo fisso: il nome dell'agente e la percentuale, mai il testo di un modello.

Chiudiamo con la pagina della spesa. Nella sezione «Tetto per agente» il proprietario vede, per ogni agente, il tetto,
quanto ha speso e prenotato nel mese, il residuo e una barra con le soglie. Per cambiare un tetto scrive il valore e il
motivo; la conferma dice se il tetto sale, scende o resta uguale, e avvisa se supera quello generale. Sotto c'è la storia
delle versioni. In Home, in «Da guardare», compare una riga quando un agente è all'80% o è fermo. È un altro pezzo
dell'autonomia: gli agenti possono lavorare da soli, ma ciascuno dentro un budget che decide il proprietario.
