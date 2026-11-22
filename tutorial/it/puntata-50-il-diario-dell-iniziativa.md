# Puntata 50 — Il diario dell'iniziativa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un'iniziativa in corso ha il suo diario: note di avanzamento, risultati trovati con la fonte e
il grado di certezza, spese registrate man mano. Il codice somma le spese e le confronta con il costo massimo
autorizzato. Il diario è in sola aggiunta: una spesa sbagliata si storna con una riga collegata, mai si cancella. Alla
chiusura il consuntivo parte dal totale del diario, e se il costo dichiarato è diverso la pagina lo dice.

## Prompt ottimizzati

### Prompt 1 — Diario dell'iniziativa con le spese

Origine: richiesta del proprietario del 22/11/2026 («Ok, facciamo il diario dell'iniziativa»), dopo la domanda su che
cosa fare con un'iniziativa in corso.
Riferimenti:
- baseline, sezione 16: un'iniziativa ha costo massimo e limiti di consumo; il fallimento della revisione produce
  rilavorazione entro il budget residuo;
- baseline, sezione 19: la sperimentazione si svolge con costi prenotati, scadenza e regola di arresto; il consuntivo
  confronta costi e plafond;
- regola 1 e i vincoli dell'area Contabile: i totali li calcola il codice; uno storno è una riga collegata, mai una
  cancellazione.

Valgono le regole 1, 10 e 11. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello
Opus 5.5.

```text
Aggiungi il diario delle iniziative. Nessun modello, nessuna chiamata vera.

1. Una voce del diario è di uno di questi tipi:
   - nota di avanzamento;
   - risultato, con fonte e grado di certezza (fatto, inferenza, ipotesi);
   - spesa già sostenuta, con importo in euro, data e descrizione;
   - storno di una spesa, collegato alla spesa, con lo stesso importo e un motivo.
   Le voci si scrivono solo mentre l'iniziativa è autorizzata, in corso, bloccata o in revisione. Il diario è in sola
   aggiunta: nessuna modifica, nessuna cancellazione. Ogni spesa si storna al più una volta. Il database impone tutte
   queste regole.
2. Il codice calcola il totale speso (spese meno storni), il residuo rispetto al costo massimo e se il costo massimo è
   superato. Calcolato alla lettura, mai salvato, in centesimi esatti. Una spesa che supera il costo massimo si registra
   comunque, perché è già avvenuta, ma la pagina lo segnala e ricorda la regola di arresto.
3. Alla chiusura il costo effettivo del consuntivo è proposto dal totale del diario. Il proprietario può dichiararne un
   altro: in quel caso la pagina mostra la differenza, senza bloccare.
4. Interfaccia: sezione «Diario» nella scheda dell'iniziativa, con il totale speso, il residuo e il modulo di
   inserimento con i campi che cambiano secondo il tipo. Elenco delle voci a pagine, come testo semplice. Storno con
   motivo e conferma.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · L'iniziativa è autorizzata: e adesso dove scrivo cosa succede?
- **1:00–3:00** · Quattro tipi di voce: nota, risultato, spesa, storno.
- **3:00–5:00** · Sola aggiunta: niente cancellazioni, gli errori si stornano.
- **5:00–7:00** · Il totale speso, il residuo e il costo massimo superato.
- **7:00–9:30** · Nel browser: annotare, spendere, stornare, chiudere con il consuntivo.
- **9:30–10:00** · Il consuntivo nasce dal diario, non dalla memoria.

## Testo completo

Un'iniziativa autorizzata ha un costo massimo, una scadenza e una regola di arresto. Ma mentre il lavoro va avanti
serve un posto dove scrivere cosa succede, quanto si spende e che cosa si scopre. È il diario.

Le voci del diario sono di quattro tipi. La nota racconta l'avanzamento. Il risultato registra quello che si è trovato,
con la fonte e con quanto è certo: un fatto, un'inferenza o un'ipotesi. La spesa registra un costo già sostenuto, con
importo, data e descrizione. Lo storno corregge una spesa sbagliata.

Il diario è in sola aggiunta. Nessuna voce si modifica o si cancella. Se una spesa è sbagliata la si storna, con lo
stesso importo e un motivo, e la storia resta leggibile.

Il codice somma le spese, toglie gli storni e confronta il totale con il costo massimo. Una spesa che lo supera si
registra comunque, perché è già avvenuta, ma la pagina lo dice chiaramente e ricorda la regola di arresto.

Alla chiusura il costo effettivo del consuntivo parte dal totale del diario. Se il proprietario ne dichiara un altro,
la differenza resta visibile.

Nel browser scriviamo una nota, registriamo una spesa, la storniamo e chiudiamo con il consuntivo. Il consuntivo nasce
dal diario, non dalla memoria.
