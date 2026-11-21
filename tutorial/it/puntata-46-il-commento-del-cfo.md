# Puntata 46 — Il commento del CFO al cruscotto

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CFO legge il cruscotto dell'amministrazione e lo commenta: che cosa va bene, che cosa
preoccupa, quali segnali guardare e quali domande farsi. I numeri restano quelli del cruscotto, calcolati dal codice:
il CFO non ricalcola e non decide nulla. Il commento si chiede a mano, per l'anno che si sta guardando.

## Prompt ottimizzati

### Prompt 1 — Commento del CFO ai numeri del cruscotto

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Commento del CFO al cruscotto»).
Riferimenti: la baseline (sezione 20, UC 04 «Amministrazione e marginalità»: fatturato, incassato e ricavi stimati
restano distinti; Sprint 4: «CFO AI con Fatture in Cloud in sola lettura, consuntivi, sezione Finance»), il compito
`cfo.commentary` già nel catalogo dei modelli e mai usato, le regole 1 e 11. Il progetto di dettaglio lo ha scritto
l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Dai un uso al compito del CFO «Commento ai numeri del cruscotto». Nessuna chiamata vera.

1. Il compito diventa un rapporto con risposta strutturata, dati riservati (solo modelli locali o europei, salvo
   forzatura), chiesto a mano per un anno, non pianificabile per ora. Stessa strada dei rapporti: preflight, coda, porta
   dei modelli, tetto di spesa, nessun secondo tentativo.
2. I dati sono i blocchi del cruscotto di quell'anno, come li compone già il codice: andamento, crediti, debiti, cassa
   attesa, IVA stimata, concentrazione, ricorrente, vendite in arrivo, provvigioni e segnali, con le loro avvertenze.
   Nomi dei clienti mai: la concentrazione solo come quote e posizioni.
3. La risposta comprende sintesi, stato, osservazioni per blocco con la loro gravità, commento ai segnali attivi,
   domande al proprietario e suggerimenti. I controlli del codice trattano come errori gravi i numeri che non sono nei
   dati e le azioni dichiarate come fatte; segnalano un commento che chiama «ricavo» un'offerta o «saldo di banca» la
   cassa attesa.
4. Nel cruscotto la sezione «Commento del CFO» con la richiesta, la conferma che dice modello, regione, dati e costo
   massimo, l'ultimo commento dell'anno come testo semplice con l'avvertenza e l'avviso se i numeri sono cambiati.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il cruscotto mostra i numeri; il CFO li legge per noi.
- **1:00–3:00** · Che cosa riceve: i blocchi del cruscotto, già calcolati, senza nomi.
- **3:00–5:00** · Che cosa risponde e i controlli: niente numeri inventati, niente ricavi immaginari.
- **5:00–7:00** · Quando il commento è vecchio: i numeri cambiano, l'avviso lo dice.
- **7:00–9:30** · Nel browser: chiedere il commento dal cruscotto e leggerlo.
- **9:30–10:00** · Il CFO commenta; decide il proprietario.

## Testo completo

Il cruscotto dell'amministrazione ha tanti numeri: andamento, crediti, debiti, cassa, IVA, concentrazione, ricorrente,
vendite e provvigioni. Leggerli tutti ogni volta richiede tempo. Oggi chiediamo al CFO di farlo per noi.

Il CFO riceve gli stessi blocchi che vediamo sullo schermo, così come li calcola il codice, con le loro avvertenze. Non
riceve i nomi dei clienti: della concentrazione sa solo le quote. E non ricalcola niente: cita i numeri che riceve.

Risponde con una sintesi, uno stato, osservazioni per ogni blocco, un commento ai segnali attivi, domande e
suggerimenti. Il codice controlla il testo: un numero che non è nei dati è un errore grave, così come dire di aver fatto
qualcosa. E segnala due confusioni tipiche: chiamare ricavo un'offerta, o saldo di banca la cassa attesa.

I numeri cambiano: arriva una fattura, si paga una rata. Per questo il commento ricorda su quali dati è stato scritto,
e se il cruscotto di adesso è diverso la pagina lo dice.

Nel browser apriamo il cruscotto, chiediamo il commento, leggiamo la conferma con modello, regione e costo, e poi il
commento. Il CFO osserva e suggerisce; le decisioni restano del proprietario.
