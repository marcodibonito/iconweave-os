# Puntata 41 — IVA e sconti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le voci dell'offerta hanno uno sconto in percentuale e un'aliquota IVA. Il codice calcola
l'imponibile di ogni riga, l'IVA per aliquota e il totale; email e PDF mostrano imponibile, IVA e totale. Il margine
resta sull'imponibile del lavoro, perché l'IVA non è un ricavo. Nessun modello propone sconti o aliquote: li sceglie il
proprietario.

## Prompt ottimizzati

### Prompt 1 — Sconto per riga e IVA nelle offerte

Origine: richiesta del proprietario del 20/11/2026 («Ok, continuiamo», scelto «IVA e sconti»). La baseline (sezione 17,
UC 01: il payload dell'offerta comprende «prezzo, condizioni») e la regola 1. Il progetto di dettaglio lo ha scritto
l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi lo sconto per riga e l'IVA alle offerte, calcolati dal codice. Nessuna chiamata vera.

1. Ogni voce del listino ha un'aliquota IVA predefinita, scelta da un elenco chiuso; con aliquota zero serve la natura
   dell'operazione. Ogni riga dell'offerta ha uno sconto in percentuale (zero se non indicato) e un'aliquota, copiata
   dal listino o scelta a mano.
2. Regola pura in centesimi esatti: imponibile di riga = quantità × importo unitario meno lo sconto, arrotondato al
   centesimo; IVA calcolata per aliquota sul totale degli imponibili; totale = imponibile + IVA. Il database
   ricontrolla i totali a fine transazione. L'importo della versione resta l'imponibile.
3. Le versioni nate prima restano come sono, senza IVA. Una bozza con righe senza aliquota non si può inviare e si dice
   perché.
4. Email e PDF: colonna dello sconto quando c'è, riepilogo per aliquota, imponibile, IVA e totale. Il margine resta
   sull'imponibile del lavoro. Il CMO non propone sconti né aliquote.
5. Interfaccia: aliquota nel listino; sconto e aliquota per riga nella nuova versione, con i totali d'aiuto; riepilogo
   nella scheda della trattativa e in «Prepara l'invio».

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Un'offerta vera ha sconti e IVA: fin qui c'era solo un totale.
- **1:00–3:00** · La regola: imponibile per riga, IVA per aliquota, centesimi esatti. Perché l'IVA si calcola sul
  totale di ogni aliquota.
- **3:00–4:30** · Aliquote da un elenco chiuso; con zero, la natura dell'operazione.
- **4:30–6:00** · Che cosa non cambia: il margine resta sull'imponibile del lavoro; le versioni vecchie restano come
  sono.
- **6:00–9:00** · Nel browser: listino, nuova versione con sconto e aliquota, riepilogo, PDF.
- **9:00–10:00** · Che cosa resta: la valutazione del CEO.

## Testo completo

Fin qui le nostre offerte avevano un solo numero: il totale delle righe. Un'offerta vera ha uno sconto, qualche volta, e
ha sempre l'IVA. Oggi le aggiungiamo, e come sempre i conti li fa il codice.

Ogni voce del listino ha un'aliquota predefinita, scelta da un elenco chiuso: ventidue, dieci, cinque, quattro o zero.
Con lo zero va indicata la natura dell'operazione, perché un'offerta senza IVA deve dire perché. Quando una voce entra
in un'offerta, l'aliquota si copia nella riga, come già succede per il prezzo.

Ogni riga può avere uno sconto in percentuale. Il codice calcola l'imponibile della riga in centesimi esatti, con
l'arrotondamento al centesimo. Poi somma gli imponibili per aliquota e calcola l'IVA su ciascun gruppo, come si fa in
fattura. Il totale è imponibile più IVA. Il database ricontrolla i totali a fine transazione.

Che cosa non cambia? Il margine. L'IVA non è un ricavo, quindi il margine resta sull'imponibile delle righe di lavoro,
sconto compreso. E le versioni già create restano come sono: non si riscrive il passato. Una bozza vecchia senza aliquota
non si può inviare finché non la si rifà, e la pagina lo dice.

Il CMO, nella sua bozza, propone solo voci e quantità: niente sconti e niente aliquote. Quelli li decide il
proprietario.

Nel browser: il listino ha la colonna dell'aliquota. La nuova versione ha sconto e aliquota per ogni riga e i totali
d'aiuto. La scheda della trattativa e «Prepara l'invio» mostrano imponibile, IVA per aliquota e totale, e il PDF li
riporta uguali.

Che cosa resta? L'ultimo passo del primo caso d'uso: la valutazione del CEO.
