# Puntata 38 — Stima e margine

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata, per una trattativa, il CTO stima il lavoro: soluzione, fasi con giornate minime e massime,
dipendenze e rischi. Il codice trasforma le giornate in costo con il costo giornaliero interno dichiarato dal
proprietario e lo confronta con il totale di ogni versione dell'offerta: il margine, minimo e massimo, con un avviso
sotto la soglia scelta. Nessun modello decide prezzi o margini: il CTO stima, il codice calcola, il proprietario decide.

## Prompt ottimizzati

### Prompt 1 — Stima del CTO e controllo del margine

Origine: richiesta del proprietario del 19/11/2026 («Ok, continuiamo», scelto «Stima CTO e margine»). La baseline
(sezione 17, UC 01: «CMO qualifica, CTO stima, CFO margine»; eccezione «Margine insufficiente: ritorno a stima e
revisione») e la regola 1. Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello
Opus 5.5.

```text
Aggiungi la stima del CTO su una trattativa e il controllo del margine calcolato dal codice. Nessuna chiamata vera.

1. Costo giornaliero interno e soglia di margine dichiarati dal proprietario, a versioni (sola aggiunta, motivo
   obbligatorio). Nessun valore predefinito: senza, il margine non si calcola e lo si dice.
2. Compito del CTO su una trattativa, chiesto a mano: stessa strada dei rapporti (preflight, coda, porta dei modelli,
   tetto di spesa, nessun secondo tentativo). Dati minimi: titolo e stadio, bisogno e contesto dalla qualificazione del
   lead, voci dell'ultima versione dell'offerta senza importi (per non ancorare la stima al prezzo). Risposta: sintesi
   della soluzione, fasi con giornate minime e massime, dipendenze, rischi, ipotesi, sicurezza. Controlli del codice:
   giornate fuori misura, importi nel testo, azioni affermate.
3. Margine, regola pura: costo minimo e massimo = giornate × costo giornaliero; margine e percentuale su ogni versione
   dell'offerta; avviso sotto la soglia. Calcolato alla lettura, con l'indicazione di stima e versione del costo usate.
4. Scheda della trattativa: «Chiedi una stima al CTO» con la conferma (modello, regione, dati, costo massimo), stima
   come testo semplice con l'avvertenza, tabella del margine per versione; avviso anche in «Prepara l'invio», senza
   bloccare. Pagina per il costo giornaliero e la soglia.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Prodotti e lavoro nel listino

Origine: richiesta del proprietario del 19/11/2026 (scelto «Tipo di voce» dopo la prova sul vero). Il CTO ha stimato
26–54 giornate di sviluppo per «Banqueting Pro», che è un abbonamento annuale a un prodotto già pronto, e il margine è
uscito in perdita. Il listino non distingueva un prodotto da un lavoro. Eseguito da un agente con il modello Opus 5.5.

```text
Ogni voce del listino dichiara se è un prodotto (abbonamento, licenza, servizio già pronto) o un lavoro da fare.

1. Tipo della voce nel listino, scelto dal proprietario; le voci già esistenti restano «da indicare» finché non lo
   sceglie. Il tipo si copia nelle righe dell'offerta come il resto della voce; le righe scritte a mano lo dichiarano.
2. Il CTO riceve il tipo di ogni voce e stima solo il lavoro: per i prodotti al più attivazione e configurazione.
3. Il margine confronta il costo del lavoro con il totale delle sole voci di lavoro, e mostra a parte i prodotti. Senza
   voci di lavoro, o con voci di tipo non indicato, il margine non si calcola e lo si dice.
4. Listino, modulo dell'offerta e tabella del margine mostrano il tipo in parole.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il flusso della baseline: CMO qualifica, CTO stima, CFO controlla il margine.
- **1:00–2:30** · Il costo giornaliero interno: lo dichiara il proprietario, a versioni, nessun valore inventato.
- **2:30–4:30** · Il CTO stima: che cosa riceve (niente prezzi), fasi e giornate, rischi; i controlli del codice.
- **4:30–6:00** · Il margine lo calcola il codice: minimo, massimo, soglia.
- **6:00–9:00** · Nel browser: costo giornaliero, «Chiedi una stima al CTO», tabella del margine, avviso nell'invio.
- **9:00–10:00** · Che cosa resta.

## Testo completo

La baseline descrive il percorso dal lead all'offerta in tre mosse: il CMO qualifica, il CTO stima, il CFO controlla
il margine. Le prime ce le abbiamo. Oggi arrivano le altre due.

Prima di tutto, un numero che nessun modello può inventare: quanto ci costa una giornata di lavoro. Lo dichiara il
proprietario, insieme alla soglia di margine sotto la quale vuole un avviso. Ogni cambio è una versione nuova, con il
motivo. Senza questo numero il margine non si calcola, e la pagina lo dice.

Poi il CTO. Dalla scheda della trattativa gli chiediamo una stima. Riceve il titolo, il bisogno e il contesto dalla
qualificazione del lead, e le voci dell'offerta, ma senza prezzi: non vogliamo che la stima si adatti al prezzo.
Risponde con la soluzione in breve, le fasi con le giornate minime e massime, dipendenze, rischi e ipotesi. Se scrive
importi, giornate fuori misura o dice di aver fatto qualcosa, il codice lo segnala.

Il margine lo calcola il codice, non un modello: giornate per costo giornaliero, minimo e massimo, confrontati con il
totale di ogni versione. Sotto la soglia compare un avviso, anche quando si prepara l'invio. Ma non blocca nulla:
decide il proprietario.

Vediamolo nel browser. Il costo giornaliero, la trattativa, «Chiedi una stima al CTO», la stima, e la tabella del
margine per versione.
