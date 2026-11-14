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

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
