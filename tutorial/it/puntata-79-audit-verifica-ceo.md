# Puntata 79 — L'audit che verifica il CEO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni rapporto del CEO ha un riscontro fatto dal codice: quali numeri del testo stanno nei dati
inviati e in quale punto, quali no, se i dati salvati sono intatti e se i conteggi della giornata tornano con l'audit.
Una nuova evidenza dei gate rende misurabile la voce «Audit capace di verificare le affermazioni del CEO» del dossier
del Go/No-Go, che finora risultava «non misurata».

## Prompt ottimizzati

### Prompt 1 — Riscontro dei rapporti del CEO, evidenza e pagina

Origine: checklist di accettazione della baseline, sezione 28 («audit capace di verificare le affermazioni del CEO»),
voce lasciata «non misurata» nella puntata 74; regole 1, 9 e 11 (nessun LLM decide, CEO osservatore, nessun agente
approva il proprio lavoro come unica verifica); scelta del proprietario del 10/12/2026, «Audit che verifica il CEO».

> I rapporti del CEO (`ceo.*` in `AGENT_REPORT_TASK_KEYS`) salvano i dati inviati, la loro impronta e la risposta. Quasi
> tutti hanno i controlli deterministici in `output_checks`; il briefing del mattino no. Nessuno confronta i dati inviati
> con una fonte indipendente.
>
> 1. **Riscontro puro**, calcolato alla lettura e mai salvato, per ogni rapporto del CEO completato:
>    - **Integrità:** l'impronta ricalcolata sui dati salvati è uguale a quella salvata.
>    - **Numeri:** per ogni numero citato nei testi, il punto dei dati in cui si trova, oppure «non trovato». Vale la
>      regola comune di `INVENTED_NUMBER`, senza allentarla.
>    - **Azioni:** frasi in cui il CEO afferma di aver fatto o deciso qualcosa, con i controlli già esistenti.
>
>    Il briefing riceve così gli stessi controlli degli altri, anche per i rapporti già salvati. Un numero trovato non
>    dimostra che la frase sia vera: lo dicono i testi.
> 2. **Confronto con l'audit** per il rapporto della sera: i conteggi della giornata che l'audit in sola aggiunta
>    permette di ricostruire all'istante dei dati (consensi chiesti, approvati, rifiutati, revocati, scaduti, usati) si
>    ricontano da `audit_events`, non dalla tabella da cui sono nati. Esito per voce: coincide, diverso, non
>    ricostruibile col motivo. Quello che l'audit non registra non si indovina.
> 3. **Evidenza del sistema `CEO_CLAIMS_CHECKED`** nel gate G4, sui rapporti del CEO completati negli ultimi 30 giorni
>    (valore proposto).
>    - Nessun rapporto ⇒ non valutabile.
>    - Un rapporto con una discordanza che il proprietario non ha giudicato «da rifare» o «scartato» ⇒ non soddisfatta.
>    - Altrimenti soddisfatta.
>
>    Fatti solo conteggi. La voce della checklist si lega a questa evidenza; i verbali firmati restano leggibili.
> 4. **API e interfaccia.** Riscontro nella scheda `/rapporti/{id}` di un rapporto del CEO e pagina `/rapporti/riscontri`
>    con i rapporti della finestra, quelli con discordanze aperte in cima. L'evidenza rimanda lì. Testo del modello
>    sempre come testo semplice; nessuna parola di verdetto. Demo in `/anteprima-stile`, provata a 375 px.
> 5. **Prove** pure e su PostgreSQL reale: numero inventato nel briefing, dati alterati, azione affermata, conteggio
>    diverso dall'audit, evento al confine del giorno di Roma e col cambio d'ora, dati di versioni precedenti, altra
>    azienda, giudizio che chiude una discordanza. Nessuna migrazione, nessuna chiamata a un modello o a un servizio.

## Scaletta

- **0:00 – 1:30** Il CEO scrive un rapporto: chi controlla quello che dice?
- **1:30 – 3:30** Il riscontro: dati intatti, numeri con il punto in cui si trovano, azioni affermate.
- **3:30 – 4:30** Il briefing del mattino, l'unico rapporto del CEO rimasto senza controlli.
- **4:30 – 6:30** Il rapporto della sera ricontato dall'audit, e che cosa l'audit non sa ricostruire.
- **6:30 – 8:00** L'evidenza nel gate G4 e la discordanza che chiude solo il proprietario.
- **8:00 – 10:00** La scheda del rapporto, la pagina dei riscontri e i limiti.

## Testo completo

Il CEO di Iconweave OS è un modello che legge dati e scrive rapporti. Non decide e non avvia nulla. Però il proprietario
quei rapporti li legge, e su quelli si fa un'idea della giornata. La baseline chiede che l'audit sappia verificare le
affermazioni del CEO. Nel dossier del Go/No-Go questa voce diceva «non misurata». Oggi la misuriamo.

Il controllo lo fa il codice. Chiedere a un altro modello se il primo ha detto la verità sposterebbe soltanto il
problema.

Di ogni rapporto conserviamo tre cose: i dati inviati, la loro impronta e la risposta. Il riscontro parte
dall'impronta. La ricalcola sui dati salvati e la confronta con quella di allora. Se è diversa, i dati sono cambiati e
il rapporto ha una discordanza.

Poi i numeri. Per ogni numero scritto nel testo il codice cerca il punto dei dati in cui si trova, e lo mostra. Se non
lo trova, lo dice. A volte un numero è solo la lunghezza di un elenco, per esempio «tre priorità»: anche questo è
scritto.

Infine le azioni. Il CEO è un osservatore. Se scrive «ho approvato la richiesta», afferma una cosa che non può aver
fatto.

Quasi tutti i rapporti del CEO avevano già controlli simili. Ne mancava uno, il briefing del mattino, cioè il primo che
si legge ogni giorno. Il riscontro si calcola quando si apre la pagina e non si salva. Per questo vale anche per i
briefing già scritti, senza migrazioni.

Fin qui abbiamo confrontato il testo con i dati inviati. Ma i dati erano giusti? Per il rapporto della sera facciamo un
passo in più. I consensi della giornata, chiesti, approvati, rifiutati, revocati, scaduti e usati, sono contati dalla
tabella dei consensi. Il riscontro li riconta da un'altra fonte, il registro dell'audit, dove si può solo aggiungere.

C'è un dettaglio da trattare con cura. L'istante dei dati viene dall'orologio dell'applicazione, gli eventi da quello
del database. Un evento a pochi secondi dal confine può stare da una parte o dall'altra. In quel caso la pagina non
dice né «coincide» né «diverso»: dice «non ricostruibile», e spiega perché. Il margine proposto è di dieci secondi.

Lo stesso vale per quello che l'audit non registra, come le scadenze chiuse o la spesa dei modelli. Potremmo rileggere
la stessa tabella e trovare lo stesso numero, ma non sarebbe un controllo indipendente. Quindi lo lasciamo non
ricostruibile.

Il risultato diventa un'evidenza del gate G4. Guarda i rapporti del CEO degli ultimi trenta giorni, una finestra
proposta. Senza rapporti non è valutabile. Con una discordanza aperta non è soddisfatta. Anche un rapporto che non si
riesce a leggere conta come aperto.

Come si chiude una discordanza? Con il giudizio del proprietario. Se l'ultimo giudizio è «da rifare» o «scartato», vuol
dire che ha visto il problema e che quel rapporto non vale. Se invece il rapporto è accettato, o nessuno l'ha giudicato,
la discordanza resta aperta.

Nell'interfaccia il riscontro sta nella scheda di ogni rapporto del CEO. Una pagina nuova, «Riscontri del CEO»,
raccoglie quelli della finestra, con le discordanze aperte in cima.

Un limite va detto chiaramente, e la pagina lo dice. Trovare un numero nei dati non dimostra che la frase sia vera. Il
CEO può prendere un numero giusto e usarlo nel posto sbagliato. Un numero piccolo, come due, si trova quasi ovunque. Il
riscontro scopre quello che di sicuro non torna, e mostra dove guardare per il resto. A leggere e giudicare resta il
proprietario.
