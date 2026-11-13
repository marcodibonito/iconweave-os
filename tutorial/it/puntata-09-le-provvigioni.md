# Puntata 9 — Le provvigioni degli agenti

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata il sistema calcola da solo le provvigioni degli agenti di vendita a partire dagli accordi e
dalle fatture, distingue ciò che è maturato da ciò che è liquidabile e registra i pagamenti con la loro prova.

## Prompt ottimizzati

### Prompt 1 — Accordi, maturato, storni e pagamenti

Origine: richiesta del proprietario ("procedi con il passo 6, le provvigioni"), ottimizzata con la sezione 36 della
baseline, con `docs/proposta-dati-contabile-crm.md` e con le tre risposte del proprietario su base di calcolo,
liquidabilità e storni. Eseguito da un agente con il modello Opus 5.5.

```text
Realizza le provvigioni degli agenti umani di vendita: accordi, maturato, storni e pagamenti registrati.

Contesto: le tabelle esistono già (`commission_agreements`, `commissions`, `commission_payments`,
`commission_payment_items`) ma nessun codice le usa. Gli agenti di vendita sono fornitori di tipo "agente", non
agenti AI. Le fatture emesse e i loro incassi arrivano da Fatture in Cloud e si possono collegare a un contratto o a
un abbonamento. Leggi `CLAUDE.md`, il registro delle decisioni e il documento dei tracciati prima di iniziare.

Decisioni già prese:
- Senza accordo non matura nulla. L'accordo dice agente, ambito (un contratto, un abbonamento, tutte le fatture di
  un cliente), quando matura (valore del contratto, fatturato, incassato), percentuale oppure importo fisso, validità.
- La percentuale si applica all'imponibile, mai all'IVA. Sull'incassato vale la quota di imponibile della rata.
- Una provvigione maturata sul fatturato diventa liquidabile quando la fattura è saldata; una maturata
  sull'incassato lo è subito. Lo stato di pagamento della fattura è quello calcolato dalle rate.
- Solo le fatture generano provvigioni, non le note di credito. Davanti a una nota di credito di un cliente con
  provvigioni il sistema propone un esame: il proprietario conferma uno storno, totale o parziale, oppure chiude
  con "nessun effetto" e un motivo. Lo storno è una riga negativa collegata, mai una cancellazione.
- Pagare un agente è un'azione del solo proprietario, fuori dal sistema. Il sistema registra il pagamento dopo, con
  data, importo, prova e righe coperte, anche in parte. Il residuo si ricostruisce sempre dalle righe.
- Tutto il calcolo è codice deterministico, con importi decimali esatti e arrotondamento dichiarato.
- Il ricalcolo è ripetibile: rifarlo non crea doppioni e non tocca le righe pagate o stornate.

Cosa fare:
1. Le regole pure del calcolo, senza database: cosa matura, quanto, quando diventa liquidabile.
2. Il ricalcolo sul database, richiamato dopo ogni importazione, dopo ogni modifica agli accordi e a richiesta.
3. Gli indirizzi per accordi (inserimento, chiusura, mai cancellazione), maturato con riepilogo per agente, esame
   delle note di credito e storni, pagamenti registrati.
4. Una migrazione solo se un vincolo manca; ogni vincolo nuovo con la sua prova.

Vincoli: prove prima del codice; isolamento tra aziende; non toccare l'interfaccia; nessuna scadenza automatica per
i pagamenti delle provvigioni finché cadenza e soglie non sono decise; segnala ogni regola che hai dovuto scegliere.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
