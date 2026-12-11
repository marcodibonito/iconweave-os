# Puntata 82 — La catena commerciale

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario, dalla scheda di una trattativa, avvia con un clic la catena commerciale: la
qualificazione del lead, la bozza dell'offerta, la stima del CTO, il parere del CFO e la valutazione del CEO partono in
fila da soli, entro un tetto di spesa scelto per quella catena. La catena si ferma all'offerta in bozza pronta per il
consenso: l'invio resta il clic del proprietario e il consenso L2 di sempre. Ogni passo si ferma col motivo, mai un
secondo tentativo automatico.

## Prompt ottimizzati

### Prompt 1 — La catena nel database, nel worker e nell'API

Origine: baseline, sezione 17 (UC 01: «CMO qualifica, CTO stima, CFO margine, offerta versionata, CEO valuta»); regole
1, 2, 3, 6, 7, 10 e 11; scelta del proprietario dell'11/12/2026, «Catena commerciale automatica»; costruita sopra i
compiti delle puntate 34–42.

> Oggi i cinque passi dell'UC 01 esistono, ma il proprietario li chiede uno alla volta e crea a mano la versione
> dall'offerta del CMO. La catena li mette in fila sulla strada dei rapporti, senza cambiare chi decide.
>
> 1. **Una catena per trattativa** (tabella nuova, sola aggiunta per gli esiti): trattativa, chi l'ha avviata, tetto di
>    spesa in euro scelto dal proprietario, stato (`running`, `ready_for_consent`, `stopped`, `cancelled`), passo
>    corrente, motivo dell'arresto in codici chiusi, versione dell'offerta prodotta, istanti. Al più una catena in corso
>    per trattativa. Righe finite immutabili, nessuna cancellazione.
> 2. **Passi in ordine fisso**: `cmo.lead_qualification` (solo se la trattativa ha un lead senza una qualificazione
>    completata e valida), `cmo.offer_draft`, creazione della versione in bozza, `cto.offer_estimate`, `cfo.offer_review`,
>    `ceo.offer_assessment`. Ogni passo è un rapporto della strada di sempre (`requestAgentReport`, coda `agent-report`,
>    preflight, `ModelGateway`, tetto di spesa generale), collegato alla catena; il passo successivo si accoda nella stessa
>    transazione che completa quello prima (`onCompleted`).
> 3. **La versione in bozza la crea il codice**, solo da una bozza del CMO completata, con i controlli superati e voci
>    ancora attive nella valuta: stessa regola di «Crea la versione dalla bozza», spostata in un modulo condiviso e usata
>    dall'interfaccia e dalla catena. Importi, IVA e sconti dal listino, sconto 0. La versione resta `draft`.
> 4. **Arresto, mai un nuovo tentativo**: un passo negato, non riuscito o con errori gravi; margine non calcolabile
>    (costo interno mancante, voci senza tipo o aliquota); trattativa chiusa; arresto di emergenza; tetto della catena:
>    prima di ogni passo il costo massimo deve stare nel residuo (addebitato più prenotato dei passi già fatti). Il
>    proprietario può annullare in ogni momento; un rapporto già partito finisce, ma il successivo non parte.
> 5. **Nessun invio**: la catena termina in `ready_for_consent` e non crea email né richieste di consenso.
> 6. **API**: avvio con anteprima (passi che partiranno, costo massimo per passo e in tutto, ostacoli), avvio con il tetto
>    e il costo confermati (409 se il costo è cambiato), elenco e scheda, annullamento con motivo. Eventi di dominio
>    sull'argomento `reports`. Le prove coprono ordine, arresti, tetto, annullamento in corsa e il controllo che nessuna
>    email o consenso nasca.
>
> Nessun valore di tetto proposto applicato da solo; il testo dei modelli non va mai in Telegram.

### Prompt 2 — Le pagine della catena

Origine: Prompt 1; regole 3 e 11.

> 1. **Scheda della trattativa**: sezione «Catena commerciale» con «Prepara l'offerta per il consenso». Anteprima dei passi
>    con modello, regione e costo massimo, tetto scritto dal proprietario, conferma che ripete passi, costo e il fatto che
>    nulla parte verso il cliente. Spento col motivo e i rimandi (modelli, spesa, costo interno, listino).
> 2. **Avanzamento** con aggiornamento in tempo reale: un passo per riga con lo stato in parole e il rimando al rapporto;
>    arresto col motivo e che cosa fare; «Annulla la catena» con motivo e conferma; a catena pronta il rimando a «Prepara
>    l'invio» della versione.
> 3. **Elenco delle catene** a pagine, riga in «Da guardare» della Home per le catene pronte o ferme, demo in
>    `/anteprima-stile`.

## Scaletta

- **0:00 – 1:30** Cinque agenti, cinque clic: perché il caso d'uso commerciale va messo in fila.
- **1:30 – 3:00** Avviare la catena: anteprima, costo massimo, tetto scritto dal proprietario.
- **3:00 – 5:00** I passi: qualificazione, bozza, versione scritta dal codice, stima, parere, valutazione.
- **5:00 – 6:30** Il tetto controllato tre volte, e un codice d'errore invece di una frase.
- **6:30 – 8:30** Fermarsi bene: arresti col motivo, annullamento, un passo che non riesce ad avanzare.
- **8:30 – 10:00** La fine: un'offerta in bozza pronta per il consenso, e nulla che parta da solo.

## Testo completo

Nelle ultime puntate abbiamo costruito il caso d'uso commerciale un pezzo alla volta. Il CMO qualifica il lead e scrive
la bozza dell'offerta. Il CTO stima le giornate. Il CFO dà un parere sul margine. Il CEO valuta. Funziona, ma il
proprietario deve chiedere ogni passo, aspettare, e creare a mano la versione dell'offerta. Oggi mettiamo i passi in fila.

Dalla scheda di una trattativa c'è un pulsante: «Prepara l'offerta per il consenso». Prima di partire la pagina mostra
quali passi faranno gli agenti, con quale modello e quanto può costare al massimo ciascuno. Se il lead è già qualificato,
quel passo si salta e la pagina lo dice. Poi il proprietario scrive un tetto di spesa per questa catena. Nessun valore è
proposto: lo sceglie lui. La conferma ripete tutto, e dice una cosa importante: verso il cliente non parte nulla.

La catena usa la stessa strada di tutti i rapporti. Quando un passo finisce, nella stessa transazione si accoda il
successivo. Dopo la bozza del CMO c'è un passo senza modello: il codice crea la versione dell'offerta in bozza. Usa la
stessa regola del pulsante che il proprietario premeva a mano, ora spostata in un posto condiviso. Il modello sceglie voci
e quantità; prezzi, IVA e totale vengono dal listino.

Il tetto della catena si controlla tre volte. Prima di accodare ogni passo, il codice verifica che il costo massimo stia
nel residuo. Poi lo verifica la porta dei modelli, prima di ogni chiamata. E infine il database, con un trigger. Quando il
database rifiuta, lo fa con un codice d'errore tutto suo, non con una frase: se domani qualcuno riscrive il messaggio, il
controllo continua a funzionare.

Fermarsi bene conta quanto partire. Se un passo viene negato, non riesce o ha errori gravi nei controlli, la catena si
ferma col motivo. Si ferma se manca il costo interno e il margine non si calcola, se la trattativa si chiude, se scatta
l'arresto di emergenza o se il passo dopo non sta nel tetto. Non riprova mai da sola. Il proprietario può annullarla in
ogni momento: un passo già partito arriva in fondo, il successivo non parte.

C'era un caso più sottile. Se il database sbaglia proprio mentre la catena accoda il passo successivo, prima si perdeva
anche il rapporto appena completato, già pagato. Ora l'avanzamento è isolato: il rapporto resta, e la catena si ferma con un
motivo chiaro.

Alla fine c'è un'offerta in bozza, con la stima, il parere e la valutazione, pronta per il consenso. Nessuna email,
nessuna richiesta di consenso, nessuno stato cambiato. L'ultimo passo resta del proprietario: «Prepara l'invio», e il
consenso di sempre.
