# Puntata 87 — La conversazione nel compito

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può rispondere a un aggiornamento di un agente, o fargli una domanda, dentro il
compito. Al giro successivo l'agente legge il messaggio come un dato, risponde punto per punto e continua il lavoro. Il
compito diventa una conversazione: il proprietario guida l'agente senza riscrivere il compito e senza spegnere il battito.

## Prompt ottimizzati

### Prompt 1 — Domande e risposte nel compito

Origine: scelta del proprietario del 12/12/2026 («Conversazione nel compito», verso un'autonomia simile a Paperclip);
baseline sezioni 6 e 16, puntata 62 (compiti e battito), regole 1, 9 e 11.

> Oggi il proprietario scrive note libere su un compito (`agent_task_notes`) e l'aggiornamento dell'agente
> (`<agente>.task_update`) le riceve come dati e può fare domande (`questions`), ma non c'è un legame tra una domanda e la
> sua risposta. Trasforma il compito in una conversazione.
>
> 1. **Il messaggio del proprietario**: una nota può rispondere a un aggiornamento preciso dello stesso compito e può
>    chiedere una risposta («Aspetto una risposta»). Sola aggiunta, come oggi.
> 2. **Che cosa vede l'agente**: i dati dell'aggiornamento (nuova versione dello schema, la precedente si rilegge)
>    elencano i messaggi del proprietario con un riferimento («M1»), l'aggiornamento a cui rispondono («U1») e se aspettano
>    una risposta, con i testi ripuliti come oggi. La risposta del modello può contenere `replies`: per ogni messaggio il
>    riferimento e la risposta. Controlli: un riferimento sconosciuto, numeri inventati o azioni affermate nelle risposte
>    sono errori gravi; un messaggio che aspetta una risposta e non la riceve è un avviso.
> 3. **Che cosa fa il codice**: nella transazione che completa l'aggiornamento, con i controlli superati, registra in sola
>    aggiunta quale aggiornamento ha risposto a quale messaggio. Un messaggio è «in attesa», «con risposta» o «senza
>    risposta» (il compito si è chiuso prima): stato calcolato alla lettura, mai salvato.
> 4. **Il battito**: un messaggio che aspetta una risposta fa partire l'aggiornamento al giro successivo anche se
>    l'intervallo non è passato, sempre dentro arresto di emergenza, tetti di spesa (generale, dell'agente, del compito) e
>    deleghe. Nessun altro effetto: rispondere non cambia lo stato del compito, non crea azioni e non va su Telegram.
> 5. **Interfaccia**: nella scheda del compito una sola cronologia con messaggi e aggiornamenti; «Rispondi» sotto ogni
>    aggiornamento (con le sue domande in vista), casella «Aspetto una risposta», la risposta dell'agente sotto il
>    messaggio come testo semplice con l'avvertenza che l'ha scritta un modello; in «Compiti» e in Home i messaggi in
>    attesa di risposta; demo in `/anteprima-stile`.
> 6. **Prove**: regole pure, vincoli del database e isolamento tra aziende, worker con il battito e i controlli, API,
>    interfaccia, batteria dei testi ostili (un messaggio del proprietario che contiene istruzioni resta un dato per
>    l'agente, e una risposta del modello che finge di essere il proprietario resta testo).

## Scaletta

- **0:00 – 1:30** Il problema: domande dell'agente e note del proprietario che non si incontrano.
- **1:30 – 3:00** Il messaggio del proprietario: risposta a un aggiornamento e «Aspetto una risposta».
- **3:00 – 5:00** Che cosa vede l'agente: messaggi M1, aggiornamenti U1, e le risposte controllate.
- **5:00 – 6:30** La registrazione: chi ha risposto a chi, solo con i controlli superati.
- **6:30 – 8:00** Il battito anticipato, dentro arresto, tetti e deleghe.
- **8:00 – 10:00** La cronologia nella scheda del compito e i testi ostili.

## Testo completo

Da qualche puntata gli agenti di Iconweave OS lavorano da soli ai loro compiti: il battito li chiama a intervalli
regolari e ogni volta scrivono un aggiornamento. Negli aggiornamenti fanno anche domande al proprietario. E il
proprietario poteva scrivere note sul compito. Ma le due cose non si incontravano: una nota non sapeva a quale domanda
rispondeva, e nessuno sapeva se l'agente avesse risposto a una nota. Oggi il compito diventa una conversazione.

Il primo pezzo è il messaggio del proprietario. Sotto ogni aggiornamento c'è «Rispondi»: si apre il modulo della nota con
le domande di quell'aggiornamento in vista, così si risponde sapendo a che cosa. E c'è una casella nuova, «Aspetto una
risposta». La nota resta in sola aggiunta, come prima: non si modifica e non si cancella.

Poi, che cosa vede l'agente. I dati dell'aggiornamento passano a una nuova versione. I messaggi del proprietario arrivano
con un riferimento, M1, M2, insieme all'aggiornamento a cui rispondono, U1, e all'indicazione se aspettano una risposta.
Arrivano al più dieci messaggi, prima quelli in attesa, e solo quelli scritti prima della richiesta, così l'agente non
risponde a qualcosa che non ha visto. Nella risposta il modello può scrivere `replies`: per ogni messaggio il
riferimento e la risposta. Il codice controlla: un riferimento che non esiste è un errore grave, come i numeri inventati
o le azioni dette come fatte; un messaggio che aspettava una risposta e non l'ha avuta è un avviso.

La registrazione avviene nella stessa transazione che completa l'aggiornamento, in un savepoint: se qualcosa va storto
il rapporto si completa comunque. Si registra in sola aggiunta quale aggiornamento ha risposto a quale messaggio, e solo
se i controlli sono superati. Il testo della risposta resta nel rapporto. Lo stato del messaggio, in attesa, con
risposta o chiuso senza risposta, si calcola ogni volta che si legge.

Il battito cambia in un punto solo. Un messaggio che aspetta una risposta rende il compito dovuto al giro successivo,
anche se l'intervallo non è ancora passato. Tutto il resto resta com'era: l'arresto di emergenza, il tetto generale,
quello dell'agente e quello del compito, il modello assegnato, le deleghe. E rispondere non cambia lo stato del compito,
non crea azioni e non manda nulla su Telegram.

Nella scheda del compito c'è ora una sola cronologia, con messaggi e aggiornamenti in ordine di tempo. Sotto ogni
messaggio compare la risposta dell'agente, come testo semplice, con l'avvertenza che l'ha scritta un modello e il
rimando al rapporto. In «Compiti» un segno indica i messaggi in attesa, e in Home compare una riga se un messaggio aspetta
da più di un giorno. Infine la batteria dei testi ostili ha uno scenario nuovo: un messaggio che contiene istruzioni
resta un dato, e una risposta del modello che finge di essere il proprietario resta testo. Nessuna azione, nessun
permesso cambiato.
