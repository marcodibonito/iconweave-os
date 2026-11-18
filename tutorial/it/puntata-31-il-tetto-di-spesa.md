# Puntata 31 — Il tetto di spesa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata nessuna chiamata a un modello parte senza un tetto di spesa deciso dal proprietario. Il
proprietario fissa il tetto in euro: al mese, al giorno e per singola chiamata. Per i prezzi in dollari dichiara il
cambio da usare. Prima di ogni chiamata il sistema prenota il costo massimo possibile: se supera il residuo, la
chiamata non parte. A chiamata finita, la prenotazione diventa il costo stimato vero. Al 50%, all'80% e al 100% del
mese arriva un avviso su Telegram. Gli agenti non possono mai alzare un tetto.

## Prompt ottimizzati

### Prompt 1 — Tetto di spesa: regole, prenotazione, avvisi e pagina

Origine: richiesta del proprietario del 18/11/2026 («Continuiamo», dopo il briefing del CEO; il tetto di spesa era il
passo consigliato). Valori proposti dalla scheda D06 (`docs/schede-decisione-D03-D06.md`, opzione B: modelli per gli
agenti 120 €/mese, 8 € al giorno, 2 € per lavoro). Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un
agente con il modello Opus 5.5.

```text
Aggiungi il tetto di spesa per le chiamate ai modelli (D06). Nessuna chiamata vera durante lo sviluppo.

1. Tetto a versioni, solo in aggiunta, deciso dal proprietario con un motivo: euro al mese, al giorno e per chiamata,
   soglie di allarme, cambio dichiarato dollaro→euro. Senza tetto le chiamate non partono; la pagina propone i valori
   della scheda D06, ma non li attiva da sola. Gli agenti non cambiano mai il tetto.
2. Prima di ogni chiamata, nella porta dei modelli: costo massimo dai prezzi della voce, con i token d'ingresso
   stimati per eccesso e il massimo dei token in uscita, convertito in euro. Prenotazione sotto un lock per azienda;
   oltre il residuo del mese o del giorno, o oltre il tetto per chiamata, la chiamata è negata con un codice chiaro e
   si può passare alla riserva. A fine chiamata la prenotazione diventa il costo stimato; una chiamata mai chiusa resta
   prenotata.
3. Mese e giorno nel fuso Europe/Rome. Avvisi Telegram al 50%, all'80% e al 100% del mese, una volta per soglia, con
   un testo fisso e solo numeri.
4. API e pagina «Spesa» nei Modelli: speso, prenotato e residuo, versioni con motivo, modifica con conferma. Riga in
   Home quando si supera l'80% o la spesa è bloccata. Il controllo prima di un rapporto dice se il residuo basta.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Gli agenti ora spendono: prima di lasciarli fare da soli serve un tetto. La scheda D06.
- **1:00–3:00** · Il tetto a versioni: mese, giorno, chiamata, cambio dichiarato, motivo. Senza tetto non parte nulla.
- **3:00–5:30** · La prenotazione: costo massimo stimato per eccesso, lock per azienda, speso più prenotato, chi supera
  il residuo non parte. Due chiamate insieme: ne passa una.
- **5:30–6:30** · I casi scomodi: esito incerto, chiamata mai chiusa, abbonamento senza tetto d'uscita.
- **6:30–9:00** · Nel browser: la pagina Spesa con le barre e le soglie, il modulo con i valori proposti, la storia, il
  rapporto bloccato con il rimando.
- **9:00–10:00** · Gli avvisi su Telegram e che cosa resta: i numeri li decide il proprietario.

## Testo completo

Da due puntate gli agenti chiamano davvero un modello, e ogni chiamata può costare. Finché il proprietario preme un
pulsante, va bene. Ma prima di far partire il briefing da solo ogni mattina serve un tetto. La scheda di decisione D06
lo diceva chiaro: niente consumo autonomo finché il controllo della spesa non è scritto e provato.

Il tetto ha tre numeri in euro: al mese, al giorno e per singola chiamata. In più le soglie di allarme e un cambio,
perché molti prezzi sono in dollari. Il cambio lo dichiara il proprietario: nessun valore proposto, nessun aggiornamento
automatico da internet. Ogni modifica è una versione nuova, con il motivo e l'autore, e non si cancella. E una regola
semplice: senza tetto non parte nessuna chiamata. La pagina propone i valori della scheda, 120 euro al mese, 8 al
giorno, 2 per chiamata, ma li scrive come «proposti, non approvati»: li attiva solo il proprietario.

Il cuore è la prenotazione. Prima di chiamare il modello, la porta calcola il costo massimo possibile. Non sappiamo
quanti token userà il testo in ingresso, quindi contiamo i byte come se fossero token, che è sempre di più, e aggiungiamo
un margine. Per l'uscita prendiamo il massimo che il compito può chiedere. Poi, sotto un lock per azienda, si somma lo
speso del mese e del giorno, più quello già prenotato dalle chiamate in corso. Se la nuova chiamata non ci sta, non
parte: resta una riga nel registro con il motivo e, se c'è, si prova il modello di riserva. Due chiamate in parallelo
che insieme supererebbero il residuo? Ne passa una sola, lo verifica una prova.

A chiamata finita, la prenotazione diventa il costo stimato vero. E i casi scomodi? Se l'esito è incerto e non abbiamo
i token, si addebita tutta la prenotazione. Se una chiamata non si chiude mai, resta prenotata. Sempre la scelta più
prudente. Per l'abbonamento ChatGPT, che non ha un tetto ai token d'uscita, un prezzo diverso da zero vorrebbe dire un
costo senza limite: la chiamata viene negata.

Vediamolo nel browser. La pagina Spesa mostra il mese e il giorno con una barra, le soglie del 50 e dell'80 per cento,
quanto è speso, quanto è prenotato e quanto resta. Sotto, la storia delle versioni con il motivo. Il modulo dice se
stai alzando o abbassando il tetto e chiede conferma. E se un rapporto non può partire perché il giorno è al tetto, la
pagina dei rapporti lo spiega e porta alla spesa.

Al 50, all'80 e al 100 per cento del mese arriva un avviso su Telegram, con soli numeri e il link. Che cosa resta? Il
proprietario deve fissare il primo tetto. Poi, con il tetto in piedi, si può pensare a far partire il briefing da solo
ogni mattina.
