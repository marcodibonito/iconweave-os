# Puntata 88 — I sotto-compiti tra agenti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CEO, mentre lavora a un compito, può spezzarlo in sotto-compiti per gli altri reparti: il
CFO, il CMO, il CTO e l'R&D. I sotto-compiti restano collegati al compito padre. Il CEO li segue nei suoi aggiornamenti,
e il proprietario vede l'albero e l'avanzamento. Ogni sotto-compito nasce come proposta: lo apre il proprietario, oppure
una delega entro i limiti che lui ha fissato.

## Prompt ottimizzati

### Prompt 1 — Il CEO divide il lavoro

Origine: scelta del proprietario del 14/12/2026 («Sotto-compiti tra agenti», verso un'autonomia simile a Paperclip);
baseline sezioni 6 (gradi di autonomia), 8 (il CEO coordina i reparti) e 16, puntate 62 (compiti e proposte del CEO),
80 (deleghe), 85 e 87; regole 1, 6, 9, 11 e 12.

> Oggi il CEO propone compiti nuovi solo dal rapporto di pianificazione (`ceo.task_planning`) e i compiti sono tutti
> allo stesso livello. Aggiungi i sotto-compiti.
>
> 1. **Il legame**: un compito può avere un padre nella stessa azienda, fissato alla nascita e mai cambiato. Un solo
>    livello: un sotto-compito non ha figli. Il padre ha un agente diverso dal figlio.
> 2. **Chi li propone**: il CEO, nell'aggiornamento di un suo compito aperto, può proporre al più due sotto-compiti per
>    CFO, CMO, CTO o R&D (agente, titolo, descrizione, motivo). Il codice li crea come `proposed`, origine `ceo`, con il
>    padre, sotto il tetto giornaliero delle proposte del CEO, nella transazione che completa l'aggiornamento e in un
>    savepoint; oppure li scarta col motivo, mai in coda. Anche il proprietario può creare un sotto-compito a mano.
> 3. **Chi li apre**: il proprietario accetta o rifiuta, come per le altre proposte. Una delega `task.open` valida, se
>    copre l'agente, li apre da sola con le regole di sempre (tetto per compito, plafond, battito); senza delega restano
>    proposti.
> 4. **Il coordinamento**: i dati dell'aggiornamento del padre (nuova versione dello schema) elencano i figli con un
>    riferimento («S1»), agente, stato e la sintesi del loro ultimo aggiornamento con i controlli superati, ripulita e come
>    dato; i dati del figlio portano il titolo e la descrizione del padre. Nessun agente cambia lo stato di un altro
>    compito.
> 5. **Il proprietario**: nella scheda del compito la sezione «Sotto-compiti» con stato, agente e spesa di ciascun figlio,
>    il totale della spesa del padre più i figli (calcolato alla lettura), «Crea un sotto-compito» e il rimando al padre
>    nei figli; chiudere un padre con figli aperti chiede una conferma che li elenca, senza chiuderli da sola; in
>    «Compiti» il filtro per padre e i figli rientrati sotto il padre; demo in `/anteprima-stile`.
> 6. **Prove**: regole pure, vincoli del database (un livello, stessa azienda, agenti diversi, padre fisso), worker con le
>    proposte, il tetto e le deleghe, API, interfaccia e la batteria dei testi ostili (un figlio che chiede di cambiare il
>    padre o i permessi resta un dato).

## Scaletta

- **0:00 – 1:30** Il problema: un CEO che coordina, ma compiti tutti allo stesso livello.
- **1:30 – 3:00** Il legame padre–figlio: fisso, un solo livello, agenti diversi.
- **3:00 – 5:00** Il CEO propone i sotto-compiti: tetto, scarti col motivo, savepoint.
- **5:00 – 6:30** Chi li apre: il proprietario o una delega, mai l'agente.
- **6:30 – 8:00** Il coordinamento: il padre vede i figli, il figlio vede il padre, tutto come dato.
- **8:00 – 10:00** La scheda del compito, la chiusura con figli aperti e i testi ostili.

## Testo completo

Nella baseline il CEO è quello che coordina i reparti. Ma fino a oggi, in Iconweave OS, i compiti erano tutti allo stesso
livello: il CEO poteva proporne di nuovi solo dal rapporto di pianificazione, e non c'era modo di dire «questo compito
del CFO fa parte di quello del CEO». Oggi arrivano i sotto-compiti.

Partiamo dal legame. Un compito può avere un padre. Il padre si sceglie quando il compito nasce e non cambia più. C'è un
solo livello: un sotto-compito non ha figli. E il figlio va a un agente diverso da quello del padre, perché il senso è
distribuire il lavoro tra i reparti. Tutte queste regole stanno anche nel database, in un guardiano che legge il padre
bloccandolo, così due operazioni in corsa non possono aggirarle.

Poi, chi propone. Il CEO, mentre aggiorna un suo compito, può proporre al massimo due sotto-compiti, per il CFO, il CMO,
il CTO o l'R&D, con un titolo, una descrizione e il motivo. Il codice li crea come proposte, collegate al padre, nella
stessa transazione che completa l'aggiornamento, dentro un savepoint. Valgono il tetto giornaliero delle proposte del CEO
e lo stesso lock della pianificazione. Se qualcosa non va, la proposta si scarta col motivo: un agente non ammesso, un
padre già chiuso, un doppione, il tetto raggiunto. Mai in coda.

Chi li apre? Il proprietario, accettando o rifiutando, come per le altre proposte del CEO. Oppure una delega `task.open`,
se il proprietario ne ha concessa una che copre quell'agente, con le regole di sempre: tetto per compito, plafond,
battito. Le funzioni del database che controllano le deleghe ora accettano anche un aggiornamento del CEO, ma solo per
un figlio del compito di quell'aggiornamento. Nessun limite è stato allargato.

Il coordinamento passa dai dati. Quando il CEO aggiorna il compito padre, riceve l'elenco dei figli, S1, S2, con
l'agente, lo stato e la sintesi del loro ultimo aggiornamento che ha superato i controlli. Quando un figlio lavora,
riceve il titolo e la descrizione del padre. Sono dati, ripuliti come sempre: nessun agente può cambiare lo stato di un
altro compito, né aprirlo, né chiuderlo.

Nella scheda del compito il proprietario trova la sezione «Sotto-compiti»: ogni figlio con agente, stato e spesa, e il
totale del padre più i figli, calcolato ogni volta. C'è «Crea un sotto-compito», per farlo a mano. Se chiude un padre
con figli ancora aperti, la conferma li elenca e dice che restano aperti. E la batteria dei testi ostili ha uno scenario
nuovo: un figlio il cui aggiornamento prova a dare ordini al CEO resta un dato, e un CEO che propone un compito per sé
stesso o per un agente inesistente viene scartato.
