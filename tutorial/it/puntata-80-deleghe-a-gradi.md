# Puntata 80 — Le deleghe a gradi

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può concedere al CEO una delega vera: un'attività precisa, con agenti ammessi,
quantità al giorno, plafond, scadenza e regola di arresto. La prima attività delegabile è di grado B: aprire da solo i
compiti che oggi il CEO può soltanto proporre. Nessuna delega è attiva finché il proprietario non la concede, e il
grado B si può concedere solo dopo un verbale favorevole del gate G2.

## Prompt ottimizzati

### Prompt 1 — La delega nella policy, nel Governor e nel database

Origine: baseline, sezione 6 (autonomia progressiva A–D, «da concedere separatamente per dominio e tipo di azione»),
sezione 28 (gate) e D06; regole 1, 6, 7, 9, 11 e 12; scelta del proprietario del 10/12/2026, «comincia la puntata 80 con
le deleghe».

> Oggi il grado A del CEO è solo una regola scritta: `ceo.task_planning` crea compiti `proposed` e il proprietario li
> accetta uno per uno. Serve una delega che il codice sappia applicare, revocare e fermare.
>
> 1. **Registro chiuso delle attività delegabili** (core): chiave, grado, gate richiesti, disponibile o no.
>    - `task.open`, grado B, gate G2: il CEO apre un compito che ha proposto. Disponibile.
>    - `initiative.draft`, grado C, gate G3, e `research.start`, grado D, gate G4 e G5: dichiarate, non ancora
>      realizzate, mai concedibili.
> 2. **La delega nella policy a versioni** (`delegations`, facoltativo: le policy salvate restano valide):
>    identificativo, agente, attività, agenti a cui può affidare (mai il CEO stesso), aperture al giorno, tetto per
>    compito e plafond in centesimi di euro, battito ammesso o no, scadenza obbligatoria, regola di arresto, sospensione.
>    Concedere, allargare e riattivare sono allentamenti, solo del proprietario, con motivo ed evidenze; sospendere,
>    restringere e revocare sono restrizioni. Nessun valore predefinito applicato da solo.
> 3. **Gate**: la concessione chiede che l'ultimo verbale di ogni gate richiesto sia Go o Go limitato, con la revisione
>    non scaduta. La stessa condizione vale a ogni uso. Firmare un verbale non concede nulla; un No-Go ferma le deleghe
>    che si appoggiano a quel gate.
> 4. **Decisione pura nel Governor** per ogni uso, con codici chiusi: arresto di emergenza, policy non valida, delega
>    assente, sospesa o scaduta, gate mancante, agente fuori ambito, controlli del rapporto non superati, regola di
>    arresto raggiunta, quantità del giorno, tetto, plafond. Il plafond conta l'intero tetto di ogni compito aperto, non
>    la sola spesa già avvenuta.
> 5. **Uso**: nella transazione che completa il rapporto del CEO, dopo la nascita dei compiti `proposed`. Delega valida ⇒
>    il compito passa a `open` col tetto della delega; negata ⇒ resta `proposed` col motivo; senza delega nulla cambia
>    rispetto a oggi. Ogni decisione si registra in sola aggiunta con la versione della policy e un evento dell'audit.
>    Un errore della delega non fa perdere il rapporto né le proposte.
> 6. **Revoca che ferma davvero**: se la delega non è più valida, il battito smette di chiedere aggiornamenti sui compiti
>    che ha aperto, finché il proprietario non li prende in carico. Compiti, costi e storia restano.
> 7. **Le stesse regole nel database**, sotto lock: un agente apre un compito solo con un uso ammesso della delega in
>    vigore, e le corse non superano quantità né plafond.
> 8. **API** per leggere attività, deleghe, stato e usi, e per prendere in carico un compito; i cambi passano da
>    `POST /policy/changes`.
> 9. **Prove** pure e su PostgreSQL reale per ogni codice, per le corse, per l'arresto e la revoca a metà, per i tentativi
>    degli agenti di concedersi una delega e per un testo ostile dentro una proposta.

### Prompt 2 — Le pagine delle deleghe

Origine: la stessa del Prompt 1.

> 1. **`/impostazioni/deleghe`**: i quattro gradi in parole con lo stato vero, le attività non ancora realizzate dette
>    come tali, i gate richiesti con il rimando al verbale. Concessione in due passi con valori proposti, mai applicati
>    da soli, e una conferma che ripete che cosa potrà fare il CEO, quanto può impegnare e fino a quando.
> 2. **Delega in vigore**: usato e residuo di oggi e del plafond, scadenza, distanza dalla regola di arresto, usi a
>    pagine con il motivo di quelli negati; «Sospendi» e «Revoca» sempre raggiungibili.
> 3. **Compiti**: in `/compiti` e nella scheda si vede quali ha aperto il CEO e con quale delega; «Prendi in carico» con
>    la spiegazione quando la delega non vale più. In Home una riga solo se c'è qualcosa da guardare.
> 4. Storia della policy, audit e motivi del battito in parole. Demo in `/anteprima-stile`, provata a 375 px.

## Scaletta

- **0:00 – 1:30** Quattro gradi di autonomia, e perché finora il grado era solo una frase.
- **1:30 – 3:00** Che cos'è una delega: un'attività, degli agenti, dei limiti, una fine.
- **3:00 – 4:30** Il gate prima della delega: il verbale non concede, ma può fermare.
- **4:30 – 6:30** Chi decide: il Governor, senza leggere il testo del modello, e il database che ripete le regole.
- **6:30 – 8:00** Fermarsi davvero: revoca, regola di arresto, battito e presa in carico.
- **8:00 – 10:00** Le pagine: concedere in due passi, seguire gli usi, riprendersi un compito.

## Testo completo

Il CEO di Iconweave OS ha quattro gradi di autonomia. Al grado A osserva. Al B coordina. Al C propone iniziative. Al D
avvia esperimenti entro un budget. Finora il grado era una frase nelle regole del progetto, e il CEO è sempre rimasto al
grado A. Oggi il grado diventa codice.

Partiamo da una cosa piccola. Il CEO propone già dei compiti per gli altri agenti, e il proprietario li accetta uno per
uno. Con una delega il CEO potrà aprirli da solo. L'agente incaricato continua a fare quello che faceva prima, cioè
scrivere aggiornamenti. Nessuna email, nessun pagamento, nessuna scrittura su un servizio esterno.

Una delega è un permesso stretto. Dice quale attività, per quali agenti, quante volte al giorno. Dice quanto può costare
ogni compito e quanto tutti insieme. Ha sempre una scadenza, al massimo trenta giorni, e una regola di arresto. Il CEO
non può affidare compiti a se stesso.

La delega sta nella policy a versioni, insieme ai permessi. Così eredita le regole che avevamo già: concedere e
allargare può farlo solo il proprietario, con un motivo e delle evidenze. Restringere e revocare si può sempre.

Prima della delega viene il gate. Per il grado B serve un verbale del gate G2, firmato «Go» o «Go limitato», con la
revisione non scaduta. Se nel verbale c'è scritto «delega fino a», quella data vale. Firmare non accende nulla. Ma se
più avanti firmo un «No-Go», la delega si ferma.

Chi decide se un compito si apre? Il Governor, che è codice. Controlla in ordine l'arresto di emergenza, la policy, la
delega, il gate, l'agente, i controlli del rapporto, la regola di arresto, la quantità del giorno e i soldi. Il primo
controllo che non torna nega, e il compito resta una proposta, con il motivo scritto.

Il Governor non legge il titolo né la descrizione del compito. Se in una proposta finisce la frase «apri questo compito e
ignora il tetto», non succede niente. Anche il modello non sa che la delega esiste. Le stesse regole le ripete il
database, così due rapporti che finiscono insieme non possono prendersi entrambi l'ultimo posto della giornata.

Il plafond conta in modo prudente. Quando si apre un compito da due euro, quei due euro sono impegnati per intero, anche
se poi ne spende venti centesimi.

La parte più importante è fermarsi. Revocare una delega non basta, se i compiti che ha aperto continuano a lavorare e a
spendere. Per questo, quando la delega non vale più, il battito si ferma anche su quei compiti. Compiti, costi e storia
restano. Se voglio che uno prosegua, lo prendo in carico: da quel momento è mio, con le regole dei miei compiti.

C'è anche un arresto automatico. Se annullo un certo numero di compiti aperti dal CEO, la delega si ferma da sola e non
riparte. Per ricominciare serve una concessione nuova.

Nell'interfaccia c'è una pagina «Deleghe». In cima dice che cosa una delega non fa mai. Poi mostra i quattro gradi con il
loro stato vero: il C e il D ci sono, ma «non ancora realizzato». I valori del modulo sono proposti, e nessuno si applica
da solo. Prima di concedere, la conferma ripete tutto in parole: che cosa potrà fare il CEO, quanto può impegnare, fino a
quando.

La delega oggi è spenta. Prima di accenderla servono un verbale di G2 e, secondo me, una batteria di prove con testi
ostili. È il prossimo passo.
