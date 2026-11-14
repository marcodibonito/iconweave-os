# Puntata 18 — Ritocchi dopo l'uso

Durata prevista: circa 10 minuti.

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

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Il cruscotto di ieri, due domande del proprietario | Le richieste migliori arrivano usando il sistema |
| 0:50–2:20 | «Dove inserisco la percentuale?», «Dove vedo i pagamenti?» | A volte la risposta è una pagina che c'è già |
| 2:20–4:00 | Prompt 1: maturato, liquidabile, da pagare | Una provvigione maturata non è ancora un debito |
| 4:00–5:40 | Una sola regola: il riepilogo estratto e riusato | Due calcoli dello stesso numero prima o poi divergono |
| 5:40–7:00 | Il blocco nel cruscotto, accanto alla pagina delle provvigioni | Stessi numeri, e chi deve restituire non si compensa |
| 7:00–8:40 | Prompt 2: il pannello, prima e dopo, a più larghezze | Un colore e un raggio, ma chi ci si appoggiava? |
| 8:40–10:00 | I contrasti ricalcolati, cosa resta da confermare | La prova dello stile ha fatto il suo lavoro |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Ieri ho messo in piedi il cruscotto. Oggi l'ho usato. E usandolo sono arrivate due domande e due
richieste. È il momento che preferisco: quando il sistema smette di essere un progetto e diventa uno strumento, le
richieste cambiano tono.

**Due domande (0:50–2:20)**

Prima ho chiesto: dove inserisco la percentuale di provvigione di un agente? E poi: dove vedo i pagamenti?

Non è stato scritto codice. La risposta era: negli accordi, sotto Provvigioni. E i pagamenti in una pagina accanto.
L'assistente mi ha anche ricordato tre regole che avevo deciso io settimane fa e avevo dimenticato: senza accordo non
matura nulla, la percentuale è sul solo imponibile, e dopo la prima provvigione l'accordo si blocca.

**Maturato non è debito (2:20–4:00)**

Poi la richiesta: nel cruscotto voglio le provvigioni da pagare.

Sembra un numero solo. Sono almeno tre. C'è il maturato: la provvigione su una fattura emessa. C'è il liquidabile:
quella fattura è stata pagata, quindi ora devo io all'agente. E c'è il pagato. «Da pagare» è il liquidabile non
ancora coperto da un pagamento.

Se mostrassi il maturato come debito, mi spaventerei per soldi che non devo ancora a nessuno.

**Una sola regola (4:00–5:40)**

Il punto tecnico della puntata. Il riepilogo per agente esisteva già, nella pagina delle provvigioni. La strada
veloce era riscrivere la somma dentro il cruscotto. Il prompt la vieta: stessa regola, non una seconda.

Quindi l'agente ha estratto il riepilogo in una funzione, usata da tutti e due. E ha fatto di più: nel cruscotto
c'era già una piccola lettura delle provvigioni per la cassa attesa. Era un secondo calcolo. L'ha tolta.

**Il blocco (5:40–7:00)**

Eccolo, dopo crediti e debiti. Da pagare, non ancora pagabile, e una terza voce che non avevo chiesto: da restituire.
È l'agente a cui ho pagato una provvigione poi stornata.

Quella somma non si sottrae dal totale da pagare agli altri. Sono persone diverse: non si compensano.

Apro la pagina delle provvigioni accanto: stessi numeri, agente per agente.

**Il pannello (7:00–8:40)**

Seconda richiesta, tutta estetica: il pannello grigio chiaro, a tutta larghezza, senza angoli. Tre righe di stile?

Quasi. La domanda del prompt è: chi si appoggiava al vecchio margine? La fascia del menu, che ora tocca il bordo
della finestra. La barra in basso su telefono. La pagina di accesso. E su uno schermo molto largo le schede si
allungherebbero a dismisura: quindi il contenuto resta centrato, con una larghezza massima.

**Chiusura (8:40–10:00)**

Cambiando il fondo cambiano i contrasti di tutti i testi che ci stanno sopra. Non li ho controllati a occhio: la
prova dello stile li ha ricalcolati. Tutti sopra soglia, il più vicino di poco.

Restano due scelte da confermare: come si calcola il «da restituire» quando un agente ha insieme righe da pagare e
righe pagate in eccesso, e la larghezza massima del contenuto. Sono scritte nel registro delle decisioni.

Due ritocchi piccoli. Ma in tutti e due la parte importante non era la modifica: era la domanda fatta prima. Ci
vediamo alla prossima.
