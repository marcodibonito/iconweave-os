# Puntata 18 — Ritocchi dopo l'uso

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata il cruscotto mostra anche le provvigioni da pagare e il pannello dell'interfaccia occupa
tutta la larghezza: due ritocchi nati usando davvero il sistema.

## Prompt ottimizzati

### Prompt 1 — Le provvigioni da pagare nel cruscotto

Origine: richiesta del proprietario ("nel cruscotto inserisci anche le provvigioni da pagare"). Eseguito da un agente
con il modello Opus 5.5.

```text
Aggiungi al cruscotto dell'amministrazione un blocco sulle provvigioni da pagare.

Contesto: il cruscotto conta già le provvigioni liquidabili non pagate dentro la cassa attesa, come una cifra sola.
Il proprietario vuole vederle per quello che sono: un debito verso gli agenti. Il riepilogo per agente esiste già
nella pagina delle provvigioni, calcolato dall'API.

Decisioni già prese:
- Un blocco a sé, vicino ai debiti: quanto è da pagare adesso, quanto è maturato ma non ancora pagabile, e il
  dettaglio per agente.
- «Da pagare» sono le righe liquidabili non ancora coperte da un pagamento. Maturato e liquidabile restano distinti:
  una provvigione maturata su una fattura non incassata non è ancora un debito da saldare.
- I numeri devono coincidere con il riepilogo della pagina delle provvigioni: stessa regola, non una seconda.
- Un residuo negativo, cioè una somma che l'agente deve restituire, si mostra come tale e non si compensa con gli
  altri agenti.
- Uno dei numeri principali in cima al cruscotto diventa visibile anche per le provvigioni, se c'è qualcosa da pagare.
- Il sistema non paga: il blocco rimanda alla pagina dove si registra un pagamento già fatto.

Cosa fare:
1. API: il blocco nella risposta del cruscotto, con la sua base di calcolo e i rimandi.
2. Interfaccia: il blocco nella pagina, nello stile degli altri.

Vincoli: prove prima del codice; importi esatti; nessun calcolo nell'interfaccia.

Verifica: typecheck, build, prove e prove su database; nel browser, i numeri del blocco uguali a quelli della pagina
delle provvigioni.
```

### Prompt 2 — Il pannello a tutta larghezza

Origine: richiesta del proprietario ("lo sfondo del panel #f8f9f3 cambialo in #f5f5f5, inoltre il div panel deve
essere fullwidth senza bordi arrotondati"). Eseguito dallo stesso agente.

```text
Cambia il pannello principale dell'interfaccia: fondo #f5f5f5, tutta la larghezza, nessun angolo arrotondato.

Contesto: oggi il pannello è un riquadro con angoli ampi, staccato dai bordi della finestra, su uno sfondo verde
tenue. Il proprietario lo vuole a tutta larghezza e senza angoli.

Cosa fare:
1. Il colore del pannello nella sua variabile; i contrasti dei testi sul nuovo fondo ricalcolati dalla prova.
2. Il pannello occupa tutta la larghezza e l'altezza della finestra, senza margini esterni e senza raggio; la fascia
   del menu resta attaccata al bordo sinistro.
3. Controlla che nulla si appoggiasse al vecchio margine: intestazione, fascia, barra in basso su telefono, pagina di
   accesso.

Vincoli: solo variabili; le schede dentro il pannello restano come sono; il documento dello stile aggiornato.

Verifica: typecheck, build e prove; nel browser a più larghezze, con uno screenshot prima e dopo.
```
