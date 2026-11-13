# Puntata 4 — Lo stile della dashboard

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata l'interfaccia ha l'aspetto dell'immagine di riferimento scelta dal proprietario: barra
laterale, intestazione con saluto e ora, schede semitrasparenti. Lo stile sta in pochi componenti riutilizzabili.

## Prompt ottimizzati

### Prompt 1 — Dare alla dashboard lo stile dell'immagine di riferimento

Origine: richiesta del proprietario ("lo stile della dashboard deve essere uguale all'immagine in allegato"),
ottimizzata con `docs/design/stile-dashboard.md`. Eseguito da un agente con il modello Opus 5.5.

```text
Dai all'interfaccia lo stile dell'immagine `docs/design/riferimento-dashboard.webp`.

Contesto: interfaccia Next.js con due pagine, accesso e pagina iniziale, oggi con uno stile minimo. Le regole
ricavate dall'immagine sono in `docs/design/stile-dashboard.md`: apri l'immagine e leggi il documento prima di
iniziare. Dell'immagine si copia lo stile, non i contenuti.

Cosa fare:
1. Definisci colori, raggi, spazi e caratteri come variabili condivise, e pochi componenti riutilizzabili: scheda,
   pulsante, etichetta, riga di elenco, stato vuoto.
2. Costruisci la struttura della dashboard: barra laterale con icone, intestazione con saluto e ora, griglia di
   schede, barra in basso.
3. Applica lo stile alla pagina di accesso e alla pagina iniziale. La pagina iniziale mostra solo dati veri; le
   schede delle parti non ancora costruite mostrano uno stato vuoto.
4. Aggiungi una pagina di anteprima dello stile, disponibile solo in sviluppo, che mostra tutti i componenti con
   dati di esempio marcati come dimostrativi.

Vincoli:
- Nessun dato inventato nelle pagine reali. Testi in italiano.
- Nessuna libreria di componenti. Il testo deve restare leggibile sullo sfondo scuro.
- Non cambiare la logica di accesso: l'interfaccia continua a chiedere all'API.
- Deve funzionare anche su schermi stretti.

Verifica: typecheck, build e test; poi confronta la pagina di anteprima con l'immagine e dimmi cosa differisce.

Risultato atteso: accostate, l'anteprima e l'immagine si riconoscono come la stessa interfaccia.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
