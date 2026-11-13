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

### Prompt 2 — Ordine stabile degli elenchi

Origine: difetto trovato in revisione rieseguendo le prove (una falliva solo ogni tanto). Eseguito da un agente con
il modello Opus 5.5.

```text
Una prova dell'API fallisce a caso: due pagamenti dello stesso giorno tornano in ordine diverso da una volta
all'altra.

Cosa fare:
1. Correggi la causa, non la prova: ogni elenco delle provvigioni deve avere un ordine totale, con uno spareggio su
   una chiave unica.
2. Controlla allo stesso modo tutti gli altri elenchi, anche quelli che oggi passano.
3. Scrivi prove in cui l'ordine dipende dai dati e non dal caso.

Verifica: le prove sul database tre volte di fila, più typecheck, build e test. Riporta l'esito di ogni esecuzione.
```

### Prompt 3 — La pagina delle provvigioni

Origine: attività ricavata dal passo 6 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Provvigioni dell'interfaccia sopra l'API appena scritta.

Contesto: l'API espone accordi, maturato con riepilogo per agente, anomalie, esami delle note di credito e
pagamenti registrati. L'interfaccia non calcola nulla: chiede e mostra. Le pagine di contratti, scadenze e fatture
sono il modello da seguire.

Cosa fare:
1. `/provvigioni`: riepilogo per agente (maturato, liquidabile, pagato, stornato, residuo) e l'elenco delle righe
   con filtri; ogni riga porta alla sua origine: fattura, rata o contratto.
2. Accordi: elenco, inserimento, modifica dei soli campi ammessi, chiusura con conferma. L'agente si sceglie tra i
   fornitori di tipo agente di vendita; se non ce ne sono, la pagina lo dice e porta ai fornitori.
3. Cose da esaminare, in evidenza: note di credito in attesa (storno totale o parziale, oppure "nessun effetto" con
   motivo) e righe con anomalia.
4. Pagamenti: elenco e registrazione di un pagamento già fatto, con data, importo, prova e righe coperte. La pagina
   dice chiaramente che il sistema registra, non paga.
5. Voce nel menu, scheda nella Home se ci sono dati, rimandi dalla scheda del fornitore agente.

Vincoli: nessun dato inventato; importi come arrivano dall'API, mai ricalcolati; un residuo negativo si mostra come
somma che l'agente deve restituire; conferma per ciò che non si annulla; testi in italiano; nessuna libreria nuova;
non toccare API, worker né database: se manca qualcosa, segnalalo.

Verifica: typecheck, build e test; prova nel browser su un database usa e getta, mai su quello di sviluppo.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
