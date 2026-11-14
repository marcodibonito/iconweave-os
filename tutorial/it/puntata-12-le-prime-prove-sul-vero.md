# Puntata 12 — Le prime prove sul vero

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono quando le prime prove sono concluse.

## Obiettivo

Alla fine della puntata posta e calendario hanno parlato per la prima volta con i servizi veri, e i difetti che le
prove con i servizi finti non potevano vedere sono corretti, ognuno con la sua prova.

## Prompt ottimizzati

### Prompt 1 — La ricerca senza risultati e il perché degli scarti

Origine: prima lettura reale della casella avviata dal proprietario il 14/11/2026 ("ho concesso i permessi e avviato
sincronizzazione e lettura"); difetto diagnosticato in revisione dal registro di audit. Eseguito da un agente con il
modello Opus 5.5.

```text
Correggi la lettura della posta: una ricerca senza risultati oggi fa fallire la lettura.

Contesto: alla prima prova sulla casella vera, la lettura dei lead ha letto 48 messaggi e si è chiusa bene. Le tre
letture successive (F24 due volte, lead una volta su una finestra di un giorno) sono fallite in meno di mezzo secondo
con «Risposta di Gmail non leggibile»: una sola richiesta, quella dell'elenco. La differenza tra chi è riuscito e chi
no è che le ricerche fallite non avevano risultati. Ipotesi da cui partire: chiedendo solo alcuni campi, quando non c'è
nulla da restituire Gmail risponde 200 con un corpo vuoto, che non è JSON. Il servizio finto delle prove rispondeva
sempre con un oggetto.

In più: dei 48 messaggi letti, 48 sono stati scartati e nessuno è diventato candidato. Può essere giusto, ma oggi non
si può sapere: dei messaggi scartati resta solo il totale.

Cosa fare:
1. Elenco dei messaggi: una risposta 200 con corpo vuoto è una pagina senza messaggi, non un errore. Vale solo per
   l'elenco: per un messaggio o un allegato il corpo vuoto resta un errore. Chiedi a Gmail anche il campo con la stima
   dei risultati, così la risposta non resta vuota.
2. Quando una risposta non si legge, il messaggio d'errore dice quanti byte aveva, e nient'altro del contenuto.
3. Il servizio finto delle prove impara a rispondere con il corpo vuoto, e le prove coprono: elenco vuoto alla prima
   pagina, lettura dei lead e degli F24 che chiudono bene con zero messaggi, corpo vuoto su un messaggio che resta
   errore.
4. Gli scarti si contano per motivo: a fine lettura un avviso informativo riporta quanti messaggi sono stati scartati
   per ciascun motivo delle regole. Solo numeri: nessun mittente, nessun oggetto. La pagina delle letture lo mostra in
   parole.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; nessuna modifica allo schema se l'elenco degli
avvisi basta; le regole di scarto non cambiano.

Verifica: typecheck, build, prove e prove su database, con l'esito reale.
```
