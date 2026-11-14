# Puntata 11 — Il calendario: la prima scrittura

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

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

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
