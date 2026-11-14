# Puntata 11 — Il calendario: la prima scrittura

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le scadenze aperte compaiono da sole su un calendario di Google dedicato, e ogni evento
scritto è un'azione registrata, ripetibile e verificabile.

## Prompt ottimizzati

### Prompt 1 — Dalle scadenze agli eventi, tramite il registro

Origine: richiesta del proprietario ("Sì, procedi" sul passo 8), ottimizzata con la sezione 36 della baseline, con
la verifica della documentazione di Google Calendar e con le quattro risposte del proprietario su calendario,
direzione, delega e lettura. Eseguito da un agente con il modello Opus 5.5.

```text
Collega Google Calendar: le scadenze aperte diventano eventi su un calendario dedicato, scritti tramite il registro
delle azioni.

Contesto: è la prima volta che il sistema scrive su un servizio esterno. Finora Fatture in Cloud e la posta erano
sola lettura. Lo scadenzario vive nel sistema e fa fede; il calendario è una vista. Governor, Tool Gateway e registro
delle azioni esistono, con la chiave di idempotenza e lo stato di esito incerto, ma nessuna azione con effetto è mai
passata di lì.

Decisioni del proprietario:
- Un calendario dedicato, creato dal sistema: il permesso chiesto a Google vale solo per i calendari creati dall'app.
- La sincronizzazione va solo dal sistema al calendario. Un evento spostato o cancellato a mano in Google viene
  ripristinato e segnalato.
- Gli eventi delle scadenze, senza invitati, li scrive l'agente amministrativo con una delega di livello L1 sul solo
  calendario dedicato. Un evento con invitati resta di livello L2 e non parte.
- Il sistema non legge gli appuntamenti personali.

Decisioni tecniche:
- Ogni scrittura è un'azione valutata dal Governor e portata a termine dal Tool Gateway: prenotazione nel registro,
  chiamata senza transazioni aperte, esito registrato.
- L'identificativo dell'evento è deterministico e nasce dalla scadenza: riprovare la stessa creazione non può produrre
  due eventi.
- Un timeout o una risposta persa lasciano l'azione in esito incerto. Non si riprova: si legge l'evento e si chiude
  l'azione con quella prova. Mai una chiave nuova per aggirare il blocco.
- Una scadenza aperta ha il suo evento, di giornata intera; se cambia data o titolo l'evento si aggiorna; se viene
  chiusa o annullata l'evento si annulla.
- Il calendario lo crea il proprietario dal proprio terminale, con il comando del consenso: non è un'azione di un
  agente.
- Nessuna prova chiama il servizio vero.

Cosa fare:
1. Le operazioni che mancano nel registro, aggiornamento e annullamento di un evento, con le loro prove.
2. Il fornitore per Google Calendar dietro il Tool Gateway.
3. Le regole pure: quale evento corrisponde a una scadenza e cosa va creato, aggiornato o annullato.
4. Il lavoro di sincronizzazione nel worker, a richiesta e a orari fissi, ripetibile, con il registro di ogni
   esecuzione e lo stato di ogni scadenza.
5. Gli indirizzi per avviare la sincronizzazione, vederne l'esito e lo stato del collegamento.

Vincoli: prove prima del codice, comprese quelle sui guasti: timeout dopo l'invio, risposta persa, lavoro consegnato
due volte, arresto di emergenza a metà. Non toccare l'interfaccia. Segnala ogni regola scelta e ciò che resta da
provare sul calendario vero.

Verifica: typecheck, build, test e test sul database, con l'esito reale.
```

### Prompt 2 — La pagina del calendario

Origine: attività ricavata dal passo 8 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Calendario dell'interfaccia: oggi mostra "In arrivo".

Contesto: l'API espone lo stato del collegamento, le sincronizzazioni e, per ogni scadenza, se il suo evento è
scritto, da scrivere, in esito incerto, ripristinato dopo una modifica a mano oppure in errore. La pagina mostra solo
le scadenze del sistema: gli appuntamenti personali non vengono letti.

Cosa fare:
1. `/calendario`: vista del mese con le scadenze aperte giorno per giorno, lette dallo scadenzario; ogni scadenza
   porta alla sua scheda e mostra lo stato del suo evento.
2. Sincronizzazione: pulsante per sincronizzare ora, registro delle esecuzioni con esito, conteggi e avvisi.
3. Stato del collegamento, detto in modo onesto: credenziali non configurate, permessi non concessi con l'elenco
   esatto di ciò che va concesso e il rimando alla pagina degli agenti, arresto di emergenza, pronto.
4. Ciò che chiede attenzione, in evidenza: eventi in esito incerto, con il rimando all'azione nel registro; eventi
   modificati a mano in Google e ripristinati; errori.
5. Home e menu: la voce Calendario non è più "In arrivo".

Vincoli: fa fede lo scadenzario, e la pagina lo dice: per cambiare una scadenza si agisce nel sistema, non in Google;
nessun dato inventato; mai credenziali né l'identificativo vero del calendario; testi in italiano; nessuna libreria
nuova; non toccare API, worker né database: se manca qualcosa, segnalalo.

Verifica: typecheck, build e test; prova nel browser su un database usa e getta, con il calendario finto.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, la pagina Calendario con "In arrivo" | Per la prima volta il sistema scrive fuori |
| 0:50–2:10 | Le quattro domande e le risposte | Calendario dedicato, un solo verso, delega senza invitati |
| 2:10–3:30 | Prompt 1, le decisioni tecniche | Leggere può sbagliare, scrivere può fare danni |
| 3:30–5:00 | L'identificativo che nasce dalla scadenza, la prova del lavoro consegnato due volte | Riprovare non può creare due eventi |
| 5:00–6:40 | La prova del timeout dopo l'invio: esito incerto, poi la lettura | Non si riprova: si verifica, con una prova |
| 6:40–7:30 | Un evento spostato a mano in Google, l'arresto di emergenza a metà | Fa fede lo scadenzario |
| 7:30–9:10 | Prompt 2: vista del mese, "Da guardare", sincronizzazioni | La pagina dice lo stato vero di ogni evento |
| 9:10–10:00 | Le assunzioni da provare sul calendario vero, cosa viene dopo | Otto passi chiusi, tre servizi collegati |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Finora il sistema ha solo letto: le fatture, la posta. Oggi scrive. Le scadenze aperte diventano
eventi su un calendario di Google. Sembra poco, ma è il passaggio più delicato della serie: quando leggi, il peggio
che può succedere è un dato sbagliato. Quando scrivi, puoi fare la stessa cosa due volte, o non sapere se l'hai fatta.

**Quattro domande (0:50–2:10)**

Come sempre, prima le decisioni. Su quale calendario? Uno dedicato, creato dal sistema: così il permesso che do a
Google vale solo per quel calendario, non per i miei appuntamenti. In che verso? Solo dal sistema al calendario: fa
fede lo scadenzario. Chi scrive? L'agente amministrativo, con una delega per eventi senza invitati. E i miei
appuntamenti? Non li legge.

Un evento con invitati è una comunicazione verso l'esterno: richiede il mio consenso, e per ora non parte affatto.

**Il prompt (2:10–3:30)**

Nel primo prompt le decisioni tecniche sono tutte sui guasti. Ogni scrittura è un'azione: il Governor la valuta, il
Tool Gateway la prenota nel registro, poi chiama il servizio senza tenere aperta nessuna transazione, poi registra
l'esito. E i vincoli chiedono prove precise: timeout dopo l'invio, risposta persa, lavoro consegnato due volte,
arresto di emergenza a metà.

Queste prove le avevamo descritte nella puntata sette. Oggi servono davvero.

**Un identificativo che non si ripete (3:30–5:00)**

Primo meccanismo. L'identificativo dell'evento non lo sceglie Google: lo calcola il sistema, a partire dalla scadenza.
Stessa scadenza, stesso identificativo. Se per qualunque motivo la creazione parte due volte, la seconda trova
l'evento già lì.

Guarda la prova: lo stesso lavoro consegnato due volte, in parallelo. Alla fine sul calendario finto c'è un evento
solo, e nel registro un'azione sola.

**Non so se è successo (5:00–6:40)**

Secondo meccanismo, il più importante. Mando la richiesta, e la risposta non arriva. L'evento è stato creato oppure
no? Non lo so. E la tentazione è riprovare.

Il sistema non riprova. L'azione va in esito incerto e quella scadenza resta ferma. Alla sincronizzazione dopo, il
sistema legge l'evento per identificativo. C'è: registra la prova e chiude l'azione come riuscita. Non c'è: registra
che non c'è, e solo allora ne apre una nuova. In nessun caso inventa una chiave diversa per aggirare il blocco.

Leggere per sapere, invece di riscrivere per sicurezza.

**Fa fede lo scadenzario (6:40–7:30)**

Sposto a mano un evento in Google. Alla sincronizzazione successiva torna al suo giorno, e la pagina me lo segnala:
spostato a mano, ripristinato. Per cambiare una scadenza si agisce nel sistema.

E l'arresto di emergenza: lo premo a metà sincronizzazione. Il Governor nega la prossima azione, la sincronizzazione
si ferma e lo dice.

**La pagina (7:30–9:10)**

Il secondo prompt costruisce la pagina. La vista del mese, con le scadenze giorno per giorno. Ogni scadenza dice lo
stato del suo evento: sul calendario, da scrivere, ripristinato, errore.

In alto c'è "Da guardare". Questo è un esito incerto: mi spiega che il sistema non riprova, e mi porta all'azione nel
registro. Dopo la sincronizzazione successiva sparisce: un esito incerto chiarito.

Poi le sincronizzazioni, con i conteggi e gli avvisi in parole. E lo stato del collegamento: quali permessi mancano,
operazione per operazione, e dove concederli.

Un dettaglio: questa scadenza cade il 25 ottobre, il giorno del cambio d'ora. È nella colonna giusta. C'è una prova
apposta, perché un giorno di troppo o di meno qui è un classico.

**Chiusura (9:10–10:00)**

Anche oggi lo dico: nessun calendario vero è stato toccato. Il codice fa quattro assunzioni sul comportamento di
Google, scritte nel registro delle decisioni, e vanno provate. La prima sincronizzazione reale la faccio io, dopo il
consenso e la delega.

Con questa puntata gli otto passi dell'area contabile sono chiusi: anagrafiche, contratti, scadenze, fatture,
provvigioni, posta e calendario. Nelle prossime torniamo al governo: il motore delle approvazioni. A presto.
