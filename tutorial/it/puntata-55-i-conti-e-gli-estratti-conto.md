# Puntata 55 — I conti e gli estratti conto

Durata prevista: circa 10 minuti.

## Obiettivo

Prima puntata di un nuovo blocco: banca, spese, riconciliazione, scrittura su Fatture in Cloud e bilancio gestionale.
Alla fine di questa puntata il proprietario registra i conti correnti dell'azienda e carica l'estratto conto scaricato
dall'home banking in formato CAMT.053. Il sistema lo legge, controlla i saldi e salva i movimenti, una volta sola anche
se lo stesso estratto viene caricato due volte.

## Prompt ottimizzati

### Prompt 1 — Conti bancari ed estratti conto CAMT.053

Origine: richiesta del proprietario del 23/11/2026.

> Prima di continuare oltre alle fatture inviate e ricevute per avere una gestione completa bisogna salvare anche le
> spese. Voglio inserire la lettura degli estratti conti bancari e salvare le spese, riconciliare fatture inviate con
> incassi e fatture ricevute con i pagamenti in modo da inserire automaticamente i pagamenti su fatture in cloud. In
> oltre voglio anche la possibilità di visualizzare il bilancio.

Le scelte del proprietario sono registrate in `docs/DECISIONI.md`:
- estratti conto da file caricato, non da collegamento diretto;
- si parte dal CAMT.053;
- scrittura su Fatture in Cloud con il consenso;
- bilancio gestionale.

Questa puntata copre il primo passo. Valgono le regole 1 e 8. Il progetto di dettaglio lo ha scritto l'assistente.
Esegue un agente con il modello Opus 5.5.

```text
Aggiungi i conti bancari e il caricamento degli estratti conto in formato CAMT.053. Nessun servizio esterno: il file lo
carica il proprietario.

1. Conti:
   - nome, IBAN dell'azienda, valuta (per ora solo EUR), attivo;
   - nessuna cancellazione;
   - IBAN controllato con il codice di controllo e unico per azienda.
2. Lettura del CAMT.053, versioni da 001.02 a 001.08:
   - lettore XML sicuro: niente entità esterne né DTD, tetto di dimensione e di movimenti;
   - per ogni movimento: data contabile, data valuta, importo esatto col segno, valuta, controparte, IBAN della
     controparte, causale, riferimenti della banca;
   - il conto si riconosce dall'IBAN del file; un IBAN sconosciuto viene rifiutato;
   - saldo iniziale più movimenti uguale al saldo finale, altrimenti il file viene rifiutato col motivo;
   - regole pure con prove, compresi file malformati e ostili.
3. Salvataggio:
   - il caricamento ha nome del file, impronta, periodo, saldi, conteggi e autore;
   - lo stesso file due volte dà un rifiuto 409;
   - i movimenti sono deduplicati sui riferimenti della banca o su un'impronta dei campi, così due estratti che si
     sovrappongono non creano doppioni;
   - movimenti immutabili, nessuna cancellazione.
4. API sotto la sessione del proprietario: conti, caricamento, storico dei caricamenti, movimenti con filtri (conto,
   periodo, entrate o uscite, ricerca) e pagine con la regola comune.
5. Interfaccia:
   - voce «Banca» nel gruppo Amministrazione;
   - conti con saldo dall'ultimo estratto;
   - caricamento del file con l'esito in parole;
   - movimenti con totali di entrate e uscite;
   - storico dei caricamenti;
   - testo dei movimenti sempre come testo semplice.
   Gli IBAN delle controparti sono dati personali: mai verso i modelli né nelle notifiche.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Estratti conto in CSV ed Excel

Origine: richiesta del proprietario del 23/11/2026 («inserisci anche la possibilita di caricare un csv e/o Excel»). La
sua banca esporta anche CSV e XLSX, e le colonne cambiano da banca a banca.

```text
Aggiungi il caricamento degli estratti conto in CSV e in Excel (XLSX), accanto al CAMT.053. Nessun servizio esterno.

1. Profilo di lettura per conto, scritto dal proprietario e a versioni:
   - riga delle intestazioni e righe da saltare;
   - separatore e codifica per il CSV, foglio per l'Excel;
   - formato della data, separatore dei decimali;
   - colonne di data contabile, data valuta, importo unico col segno oppure dare e avere, causale, controparte,
     riferimento.
   Il proprietario lo prepara guardando un'anteprima delle prime righe del suo file, che il sistema legge senza
   salvare nulla.
2. Lettura sicura:
   - tetti di dimensione, righe e colonne; protezione dagli archivi compressi gonfiati per l'Excel;
   - formule mai eseguite, solo valori;
   - celle che iniziano con `=`, `+`, `-` o `@` trattate come testo;
   - importi esatti mai in virgola mobile, date controllate;
   - una riga che non si legge ferma il caricamento con il numero della riga e il motivo.
3. Stessa strada del CAMT.053:
   - stesso file due volte ⇒ 409;
   - movimenti deduplicati con l'impronta dei campi, immutabili;
   - saldo finale facoltativo: se il proprietario lo indica, il saldo deve tornare.
4. Interfaccia:
   - in «Carica» la scelta del formato;
   - il profilo del conto con l'anteprima delle colonne e la conferma;
   - esito in parole come per il CAMT.053.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:30** · La richiesta: spese, banca, riconciliazione, Fatture in Cloud, bilancio. Le scelte e l'ordine.
- **1:30–3:30** · Perché un file e non un collegamento diretto: nessuna credenziale bancaria nel sistema.
- **3:30–5:30** · Il CAMT.053: che cosa contiene e come lo leggiamo senza fidarci del file.
- **5:30–7:00** · Saldi che tornano, file ripetuti, estratti sovrapposti: niente doppioni.
- **7:00–9:30** · Nel browser: il conto, il caricamento, i movimenti e i totali.
- **9:30–10:00** · Prossima puntata: le spese.

## Testo completo

Finora il sistema conosceva le fatture: quelle emesse e quelle ricevute, lette da Fatture in Cloud. Ma un'azienda non
vive solo di fatture. Ci sono le commissioni bancarie, gli F24, gli abbonamenti pagati con la carta. E soprattutto
c'è la banca, che dice che cosa è entrato e che cosa è uscito davvero.

Il proprietario ha chiesto un blocco intero: spese, estratti conto, riconciliazione, scrittura dei pagamenti su
Fatture in Cloud e bilancio. Lo facciamo un passo alla volta, e oggi partiamo dalla banca.

Prima scelta: nessun collegamento diretto. L'estratto conto lo scarica il proprietario dall'home banking e lo carica.
Così nel sistema non entra nessuna credenziale bancaria. Il formato è il CAMT.053, lo standard europeo: ogni movimento
ha i suoi riferimenti, la controparte, la causale e i saldi ufficiali.

Ma un file caricato è comunque un dato esterno, quindi lo leggiamo senza fidarci. Niente entità esterne nell'XML, tetti
alla dimensione, conto riconosciuto dall'IBAN. E i conti devono tornare: saldo iniziale più movimenti uguale al saldo
finale, altrimenti il file viene rifiutato.

Lo stesso file caricato due volte viene rifiutato. Due estratti che si sovrappongono non creano doppioni, perché ogni
movimento si riconosce dai riferimenti della banca.

Nel browser creiamo un conto, carichiamo un estratto, guardiamo i movimenti e i totali. Nella prossima puntata da
questi movimenti nascono le spese.
