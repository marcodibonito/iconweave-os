# Puntata 33 — Il confronto tra modelli

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può mettere a confronto due o più modelli del catalogo sugli stessi casi di
lavoro, con dati inventati, e raccogliere le prove per decidere il fornitore (D03). I casi stanno nel codice: lead da
qualificare, bozza di offerta, smistamento della posta, sintesi da fonti date, consuntivo economico. Prima di partire
si vede il costo massimo e si fissa un tetto per il confronto. Ogni risposta passa da controlli automatici sugli errori
gravi; poi il proprietario dà il voto, alla cieca, senza sapere quale modello ha risposto. Il sistema riassume e non
sceglie: la decisione resta del proprietario.

## Prompt ottimizzati

### Prompt 1 — Confronto tra modelli: casi, esecuzione, voto alla cieca e pagina

Origine: richiesta del proprietario del 18/11/2026 («ok, facciamo il confronto tra modelli»). La baseline (sezione 21)
chiede un confronto su almeno due candidati, sugli stessi casi, con dati sintetici; la scheda D03
(`docs/schede-decisione-D03-D06.md`) propone i sei casi e un tetto di 100 € una tantum. Il progetto di dettaglio lo ha
scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi il confronto tra modelli per la decisione D03. Nessuna chiamata vera durante lo sviluppo.

1. Casi nel codice, con soli dati inventati e riletti: qualificazione di un lead, bozza di offerta, smistamento della
   posta, sintesi da fonti date, consuntivo economico; due ingressi per caso. Per ognuno: schema della risposta,
   controlli automatici sugli errori gravi (numeri inventati, fonti non date, azioni che il sistema non fa, etichetta
   sbagliata dove la risposta giusta è nota) e griglia di voto. L'Issue con test resta fuori finché manca D01, detto
   in parole.
2. Il proprietario sceglie almeno due voci del catalogo e i casi, vede il costo massimo per voce e in tutto, e fissa un
   tetto del confronto. Le chiamate passano dalla porta dei modelli con la voce scelta, senza riserva, dentro il tetto
   di spesa generale; superato il tetto del confronto non ne parte un'altra. Nessun nuovo tentativo automatico, arresto
   di emergenza rispettato, nessuna transazione aperta durante la rete.
3. Voto alla cieca: risposte mostrate come «Modello A, B, C» in ordine casuale salvato; i nomi si scoprono a voti finiti
   o su richiesta, e resta scritto.
4. Riepilogo per voce: controlli superati, errori gravi, voto medio per caso, tempo, token e costo stimato. Nessun
   vincitore dichiarato dal sistema.
5. API e pagina «Confronto» nei Modelli: elenco, nuovo confronto con conferma, avanzamento, voto e riepilogo.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Il worker non cade per un database non aggiornato

Origine: richiesta del proprietario del 18/11/2026 («Sì, correggi qui»). Il worker si è fermato all'avvio perché il
codice nuovo cercava una tabella della migrazione 0026, non ancora applicata. Eseguito da un agente con il modello
Opus 5.5.

```text
All'avvio il worker non deve fermarsi se il database non è aggiornato o se un passo di pulizia fallisce.

1. All'avvio, worker e API confrontano le migrazioni del repository con quelle applicate nel database: se ne mancano,
   una riga d'avviso in italiano con quante sono e il comando da eseguire (pnpm db:migrate), senza query né parametri.
2. I passi di pulizia dell'avvio (chiusura delle esecuzioni abbandonate, scadenze di rapporti e confronti) sono
   indipendenti: se uno fallisce, avviso nel log con il nome del passo e il codice SQLSTATE, e gli altri proseguono.
3. Prove che coprono i due casi.

Verifica: typecheck, build, prove e prove su PostgreSQL. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Oggi gli agenti girano su un modello scelto in fretta. D03 chiede di sceglierlo con le prove.
- **1:00–3:00** · I casi: dati inventati, due ingressi per caso, schema, errori gravi, griglia. Perché l'Issue aspetta.
- **3:00–4:30** · Costo massimo prima di partire, tetto del confronto, tetto generale. Nessuna riserva: si misura quel
  modello.
- **4:30–6:00** · I controlli automatici: che cosa sa dire il codice da solo e che cosa no.
- **6:00–8:30** · Nel browser: nuovo confronto, avanzamento, voto alla cieca, nomi scoperti, riepilogo per voce.
- **8:30–10:00** · Che cosa resta: farlo girare sui candidati veri e decidere D03.

## Testo completo

Il CTO e il CEO oggi usano un modello che abbiamo scelto perché era a portata di mano. Funziona, ma la baseline chiede
di più: prima di scegliere il fornitore, un confronto su almeno due candidati, sugli stessi casi, con dati inventati.
È la decisione D03, e oggi costruiamo lo strumento per prenderla.

I casi stanno nel codice e sono quelli della scheda D03: un lead da qualificare, una bozza di offerta, una email da
smistare, una sintesi da fonti date e un consuntivo economico. Ognuno ha due ingressi, tutti inventati: nessun cliente
vero esce da qui. Per ognuno c'è lo schema della risposta, l'elenco degli errori gravi e una griglia di voto. Il sesto
caso, l'Issue con test, aspetta il repository pilota: la pagina lo dice.

Prima di partire il proprietario sceglie i modelli e i casi, e vede quanto può costare al massimo, voce per voce. Fissa
un tetto per questo confronto, che si somma al tetto generale: quando la prossima chiamata non ci sta, non parte. E non
c'è riserva: se un modello non risponde, si annota. Stiamo misurando quel modello, non un altro.

Ogni risposta passa da controlli automatici. Il codice sa dire se lo schema è rispettato, se compare un numero che
nell'ingresso non c'era, se viene citata una fonte mai data, se il modello dice di aver inviato qualcosa, e se
l'etichetta della posta è quella giusta. Quello che il codice non sa dire, cioè se la bozza è buona, lo dice il
proprietario con un voto.

Vediamolo nel browser. Il voto si dà alla cieca: le risposte si chiamano Modello A, B e C, in un ordine casuale. I nomi
si scoprono quando i voti sono finiti, o prima su richiesta, e resta scritto. Il riepilogo mette in fila, per ogni voce,
controlli superati, errori gravi, voti medi, tempi, token e costo. Il sistema non dichiara un vincitore.

Che cosa resta? Farlo girare sui candidati veri, con le chiavi che il proprietario crea nel suo terminale, e poi
decidere D03.
