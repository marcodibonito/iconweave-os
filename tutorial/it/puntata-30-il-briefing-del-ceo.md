# Puntata 30 — Il briefing del CEO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può chiedere al CEO il briefing del mattino: un riassunto della giornata
dell'azienda (scadenze, incassi e pagamenti, cassa, vendite, posta, consensi e azioni da chiarire) con le priorità
suggerite. I dati li prepara il codice, sono riservati ma senza dati personali, e il compito ammette solo modelli in
Europa o in locale. Il briefing si legge e basta: non decide e non avvia nulla, e non passa da Telegram.

## Prompt ottimizzati

### Prompt 1 — Briefing del CEO: dati, worker, API e pagine

Origine: richiesta del proprietario del 18/11/2026 («Proseguiamo», scelto il «Briefing del CEO»). Il progetto di
dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi il briefing del mattino del CEO, sulla stessa strada del rapporto tecnico del CTO. Solo a mano, nessuna
pianificazione, nessuna chiamata vera durante lo sviluppo.

1. Compito ceo.briefing: dati riservati (solo modelli locali o europei, salvo forzatura), risposta strutturata.
2. Dati costruiti dal codice in una sola transazione di sola lettura, forma chiusa: scadenze di oggi, scadute e dei
   prossimi 7 giorni per tipo, crediti e debiti scaduti e in arrivo, cassa attesa, segnali del cruscotto, lead e
   trattative, candidati della posta e bozze F24, provvigioni da pagare, consensi in attesa, azioni incerte, stato
   delle ultime importazioni. Conteggi, codici e somme esatte in euro; mai nomi, email, oggetti, numeri di documento o
   testi liberi.
3. Istruzioni fisse in italiano: il CEO osserva e suggerisce, non decide; usa solo i numeri ricevuti; dice quando i
   dati non bastano. Risposta controllata con uno schema: riassunto, stato, priorità, punti da guardare, suggerimenti.
4. API e pagina «Rapporti»: una scheda per compito con la sua conferma, elenco con filtro per compito, scheda del
   briefing con i dati inviati in parole. In Home il riassunto dell'ultimo briefing di oggi, come testo semplice.
   Il testo del modello non va mai su Telegram.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Dal rapporto del CTO al briefing del CEO: stessa strada, dati diversi.
- **1:00–3:00** · Un registro dei compiti: per ognuno dati, schema della risposta e istruzioni. Il CTO non cambia.
- **3:00–5:00** · I dati del briefing: scadenze, crediti, cassa, vendite, posta, consensi. Somme esatte sì, nomi mai.
- **5:00–6:30** · Dati riservati: solo modelli in Europa o in locale. Perché la voce ChatGPT del CTO qui non basta.
- **6:30–9:00** · Nel browser: due schede in «Rapporti», il blocco per regione spiegato, il briefing con priorità e punti
  da guardare, la scheda «Briefing di oggi» in Home.
- **9:00–10:00** · Che cosa resta: un modello europeo per il CEO, il tetto di spesa, il report della sera.

## Testo completo

Nella puntata scorsa il CTO ha scritto il primo rapporto. Oggi tocca al CEO, con la cosa che un amministratore vuole
vedere appena apre il computer: il briefing del mattino.

La strada è la stessa: si chiede a mano, il codice prepara i dati, il modello scrive, la risposta si controlla con uno
schema e si legge. Ma i dati sono diversi, e anche le istruzioni. Così, invece di aggiungere condizioni qua e là,
abbiamo fatto un registro dei compiti: per ognuno, quali dati si leggono, che forma deve avere la risposta e quali
istruzioni riceve il modello. Il rapporto del CTO è rimasto esattamente com'era.

Che cosa vede il CEO? Le scadenze scadute, di oggi e della settimana, per tipo e con le somme. I crediti scaduti per
fascia e quelli in arrivo, i debiti, la cassa attesa. I segnali del cruscotto. Lead e trattative. I candidati arrivati
dalla posta e le bozze di F24. Le provvigioni da pagare, i consensi in attesa, le azioni incerte, lo stato degli ultimi
collegamenti. Tutto letto in una sola transazione, così i numeri tornano tra loro.

Qui ci sono importi veri, quindi i dati sono riservati. Ma non ci sono dati personali: nessun nome di cliente, nessuna
email, nessun oggetto, nessun numero di fattura, nessuna partita IVA. Lo garantisce la forma chiusa dei dati, e le prove
lo verificano mettendo nel database nomi ed email apposta e controllando che non escano.

Dati riservati vuol dire una regola precisa: solo modelli in Europa o sul nostro computer. La voce ChatGPT che usa il
CTO tratta i dati negli Stati Uniti: per il CEO non va. Il proprietario può scegliere un modello europeo, uno locale con
LM Studio, oppure forzare con un motivo, per trenta giorni.

Vediamolo nel browser. In «Rapporti» adesso ci sono due schede: il briefing del CEO e il rapporto del CTO. Se il CEO ha
una voce negli Stati Uniti, la scheda lo dice in parole: questi dati si trattano solo in Europa o in locale, ecco come
fare. Un briefing completato ha la sintesi, le priorità del giorno, i punti da guardare con la loro gravità e i
suggerimenti, sempre come testo semplice e con l'avvertenza che l'ha scritto un modello. E in Home c'è la scheda
«Briefing di oggi», con la sintesi del briefing di stamattina.

E Telegram? No: il testo di un modello non passa mai di lì, le notifiche restano testi fissi.

Che cosa resta? Dare al CEO un modello europeo o locale. Poi il tetto di spesa, prima di far partire il briefing da
solo ogni mattina, e il report della sera.
