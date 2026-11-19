# Puntata 34 — L'agente commerciale

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CMO qualifica un lead vero, su richiesta del proprietario, e prepara una bozza di email.
Legge soltanto: non cambia lo stato del lead, non scrive al cliente, non decide nulla. I dati personali del lead
vanno solo a un modello locale o europeo, salvo forzatura del proprietario. La bozza diventa una email solo se il
proprietario la porta nella pagina di scrittura: lì può correggerla, e parte solo con il suo consenso.

## Prompt ottimizzati

### Prompt 1 — Qualificazione di un lead e bozza di email del CMO

Origine: richiesta del proprietario del 19/11/2026 («Ok, continuiamo», scelto «Agente commerciale»). La baseline
(sezioni 17 e 31, Sprint 2) prevede che il Sales Agent qualifichi un lead reale in sola lettura e prepari una bozza. Il
progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi la qualificazione di un lead da parte del CMO, su richiesta del proprietario, con una bozza di email.
Nessuna chiamata vera durante lo sviluppo.

1. Compito nuovo del CMO, dati personali (solo modelli locali o europei, salvo forzatura), risposta strutturata.
   Stessa strada dei rapporti: preflight, coda, porta dei modelli, tetto di spesa, nessun secondo tentativo.
2. Dati preparati dal codice, minimi: quelli del lead che servono a qualificarlo, l'estratto del messaggio se arriva
   dalla posta, e i controlli fatti dal codice (possibili doppioni tra clienti e lead, trattative già aperte). Mai
   l'indirizzo email intero né il telefono: il destinatario lo sceglie il codice, non il modello.
3. Risposta: adeguatezza, bisogno, informazioni mancanti come domande, prossimo passo da un elenco chiuso, rischi e,
   solo quando il passo è chiedere informazioni o proporre una chiamata, una bozza con oggetto e testo. Nessun prezzo,
   nessuna condizione, nessun rifiuto al cliente. Controlli del codice sugli errori gravi.
4. Scheda del lead: «Chiedi al CMO» con la conferma che dice modello, regione, dati e costo massimo; esito come testo
   semplice con l'avvertenza; «Usa la bozza» porta alla scrittura della email con oggetto e testo precompilati e
   modificabili, che segue la strada del consenso già esistente. Il CMO non cambia mai lo stato del lead.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Sprint 2: il primo agente che lavora su un cliente vero. In sola lettura e con le bozze.
- **1:00–3:00** · Che cosa parte e che cosa no: dati minimi, niente email né telefono, doppioni controllati dal codice.
- **3:00–4:30** · Perché un modello locale: dati personali, regione calcolata, forzatura solo del proprietario.
- **4:30–6:00** · La risposta: domande, prossimo passo, bozza solo quando ha senso. Che cosa il codice rifiuta.
- **6:00–9:00** · Nel browser: «Chiedi al CMO» dalla scheda del lead, la conferma, l'esito, «Usa la bozza», il
  consenso.
- **9:00–10:00** · Che cosa resta: stime del CTO, margine del CFO, offerta versionata.

## Testo completo

Fin qui gli agenti hanno guardato numeri: conteggi, stati, somme. Oggi il CMO lavora su una persona vera, un lead
arrivato dalla posta o inserito a mano. La baseline lo dice chiaro: nello Sprint 2 il commerciale qualifica un lead in
sola lettura e prepara una bozza. Niente di più.

Il codice prepara i dati e ne manda il meno possibile. Il nome, l'azienda, la fonte, le note e, se il lead arriva dalla
posta, l'estratto del messaggio. Non l'indirizzo email intero, non il telefono: a chi scrivere lo sceglie il codice,
non il modello. I doppioni li cerca il codice, tra clienti e lead, e al modello arriva solo il risultato.

Sono dati personali, quindi la classe del compito ammette solo un modello sul nostro Mac o nell'Unione europea. Il
modello locale di LM Studio va benissimo. Un modello americano si può usare solo con una forzatura del proprietario,
motivata e a tempo.

Che cosa risponde il CMO? Se il lead è adatto, qual è il bisogno, che cosa manca, sotto forma di domande, e il
prossimo passo, scelto da un elenco chiuso. Solo se il passo è chiedere informazioni o proporre una chiamata, scrive
anche una bozza. Mai prezzi, mai condizioni, mai un rifiuto al cliente: quello è L3, resta al proprietario. E se il
modello scrive di aver già mandato qualcosa, il codice lo segnala come errore grave.

Vediamolo nel browser. Nella scheda del lead c'è «Chiedi al CMO». La conferma dice quale modello, dove tratta i dati,
che cosa parte e quanto può costare. L'esito arriva come testo semplice, con l'avvertenza che l'ha scritto un modello.
«Usa la bozza» apre la pagina di scrittura con oggetto e testo già compilati: il proprietario corregge, prepara, e la
email parte solo dopo il consenso. Lo stato del lead lo cambia lui, non il CMO.

Che cosa resta? Il resto del flusso della baseline: la stima del CTO, il margine del CFO e l'offerta versionata.
