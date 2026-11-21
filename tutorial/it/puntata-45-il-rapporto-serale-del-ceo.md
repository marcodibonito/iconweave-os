# Puntata 45 — Il rapporto serale del CEO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CEO, oltre al briefing del mattino, prepara il rapporto della sera: che cosa è successo
oggi, che cosa è rimasto aperto e che cosa guardare domani. Lo si chiede a mano o lo si pianifica, alle 19:00 proposte
e mai accese da sole. I dati li prepara il codice, solo conteggi; il CEO osserva e suggerisce, non decide nulla.

## Prompt ottimizzati

### Prompt 1 — Rapporto serale del CEO

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Rapporto serale del CEO»). Riferimenti:
la baseline (sezione 8, CEO AI: «Briefing 07:30, report 19:00»; Sprint 2: «Il CEO A prepara briefing delle 07:30 e
report delle 19:00 se queste cadenze sono state confermate»), le regole 1, 9 e 11. Il progetto di dettaglio lo ha
scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi il rapporto serale del CEO, gemello del briefing del mattino. Nessuna chiamata vera.

1. Compito nuovo del CEO, dati riservati: solo modelli locali o europei, salvo forzatura. Risposta strutturata. Si
   chiede a mano o si pianifica come il briefing; valore proposto 19:00 dal lunedì al venerdì, mai acceso da solo.
   Stessa strada dei rapporti: preflight, coda, porta dei modelli, tetto di spesa, nessun secondo tentativo.
2. I dati li prepara il codice, solo per la giornata di oggi nel fuso di Roma e solo come conteggi, codici e somme:
   - scadenze chiuse oggi, scadute ancora aperte, quelle di domani;
   - consensi chiesti e decisi oggi, email partite, fallite o incerte, azioni del registro per esito;
   - letture e sincronizzazioni dei collegamenti di oggi con il loro esito;
   - lead e candidati arrivati, trattative chiuse vinte o perse;
   - rapporti degli agenti completati e la spesa dei modelli di oggi rispetto al tetto del giorno.
   Mai nomi, email, oggetti, importi di documenti o testi liberi.
3. La risposta comprende sintesi, stato, cosa è successo, cosa resta aperto, cosa guardare domani e suggerimenti. I
   controlli del codice trattano come errori gravi i numeri che non sono nei dati e le azioni dichiarate come fatte.
4. In /rapporti una scheda per il rapporto serale con la sua pianificazione; in Home il rimando all'ultimo rapporto
   della sera. Il testo del modello non va mai su Telegram: lì solo l'avviso che il rapporto è pronto.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il CEO apre la giornata con il briefing; oggi impara a chiuderla.
- **1:00–3:30** · Che cosa riceve: la giornata in numeri, preparati dal codice, senza nomi.
- **3:30–5:00** · Che cosa risponde e come il codice controlla la risposta.
- **5:00–7:00** · La pianificazione alle 19:00: proposta, mai accesa da sola, dentro il tetto di spesa.
- **7:00–9:00** · Nel browser: chiedere il rapporto, leggerlo, accendere la pianificazione.
- **9:00–10:00** · Telegram avvisa e basta: il testo resta nella dashboard.

## Testo completo

Il CEO ha già un compito fisso: il briefing del mattino, che dice che cosa ci aspetta. La baseline gliene dà un
secondo: il rapporto delle 19:00, che dice com'è andata. Oggi lo aggiungiamo.

I dati li prepara il codice, come sempre. Sono la giornata di oggi in numeri: le scadenze chiuse e quelle rimaste
scadute, i consensi chiesti e decisi, le email partite o rimaste incerte, le letture di posta, fatture e calendario con
il loro esito, i lead arrivati, le trattative chiuse, i rapporti degli agenti e quanto si è speso sui modelli rispetto
al tetto del giorno. Niente nomi, niente indirizzi, niente testi.

Il CEO risponde con una sintesi, uno stato e tre elenchi: che cosa è successo, che cosa resta aperto, che cosa guardare
domani. Il codice controlla che non inventi numeri e che non dica di aver fatto qualcosa: il CEO è in autonomia A,
osserva e suggerisce.

Il rapporto si chiede a mano oppure si pianifica. La proposta è alle 19:00 dal lunedì al venerdì, ma resta una
proposta: la pianificazione la accende il proprietario, e ogni rapporto passa dal tetto di spesa.

Nel browser chiediamo il primo rapporto della sera, lo leggiamo e vediamo la pianificazione. Su Telegram arriva solo
l'avviso che è pronto: il testo resta nella dashboard.
