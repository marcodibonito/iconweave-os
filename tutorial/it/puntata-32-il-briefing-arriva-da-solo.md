# Puntata 32 — Il briefing arriva da solo

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può far partire da solo, ogni mattina, il briefing del CEO, e quando vuole il
rapporto del CTO. La pianificazione è spenta all'inizio e la accende solo il proprietario, con l'ora, i giorni e una
stima della spesa del mese. Senza tetto di spesa non si accende. Ogni giorno nasce al più un rapporto pianificato per
compito, anche se il worker riparte. Quando il rapporto è pronto, o non è riuscito, arriva un avviso su Telegram con un
testo fisso e il link: il testo del modello non passa mai di lì.

## Prompt ottimizzati

### Prompt 1 — Rapporti pianificati: impostazioni, worker, avvisi e pagina

Origine: richiesta del proprietario del 18/11/2026 («fatto, continuiamo», dopo aver fissato il primo tetto di spesa).
La baseline prevede il briefing del CEO alle 07:30 se confermato. Il progetto di dettaglio lo ha scritto l'assistente.
Eseguito da un agente con il modello Opus 5.5.

```text
Fai partire da soli i rapporti degli agenti, solo se il proprietario lo accende. Nessuna chiamata vera durante lo
sviluppo.

1. Pianificazione per compito, a versioni, decisa dal proprietario: accesa o spenta, ora e giorni nel fuso
   Europe/Rome. Spenta all'inizio; non si accende senza un tetto di spesa; gli agenti non la cambiano mai.
2. Worker: un giro periodico crea il rapporto dovuto una sola volta al giorno per compito (vincolo nel database, anche
   dopo un riavvio o con due worker), con la stessa strada dei rapporti chiesti a mano. Nessun recupero dei giorni
   persi; un rapporto ancora in corso fa saltare il turno, detto in parole.
3. Rapporti pianificati distinti da quelli chiesti a mano, nell'elenco e nella scheda.
4. Avviso Telegram quando un rapporto pianificato è pronto o non riesce: testo fisso con lo stato in parole e il link,
   mai il testo del modello; tipo spegnibile.
5. Pagina «Rapporti»: per ogni compito lo stato della pianificazione, la prossima esecuzione e la stima della spesa del
   mese; modifica con conferma.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il tetto di spesa c'è: adesso il briefing può partire da solo. Ma solo se lo accende il proprietario.
- **1:00–3:00** · La pianificazione a versioni: ora, giorni, autore. Che cosa la blocca e che cosa è solo un avviso.
- **3:00–5:00** · Il giro del worker: la finestra di due ore, nessun recupero, un solo rapporto al giorno imposto dal
  database, il turno saltato con il motivo.
- **5:00–6:30** · L'avviso su Telegram: stato in parole e link, mai il testo del modello.
- **6:30–9:00** · Nel browser: il pannello della pianificazione, l'anteprima con la stima del mese, la conferma,
  l'elenco con «Pianificato» e «Chiesto a mano».
- **9:00–10:00** · Che cosa resta: accenderlo davvero, il report della sera.

## Testo completo

Nella puntata scorsa il proprietario ha fissato il primo tetto di spesa. Era la condizione per fare il passo che
aspettavamo: il briefing del CEO che arriva da solo, ogni mattina, senza premere un pulsante.

Da solo, però, non vuol dire senza permesso. La pianificazione è spenta all'inizio e la accende solo il proprietario,
compito per compito: a che ora e in quali giorni, nel fuso di Roma. Ogni cambio è una versione nuova con l'autore.
Senza tetto di spesa, senza un modello assegnato o senza l'agente non si accende proprio. Altre cose, come una regione
non ammessa o il tetto del giorno già raggiunto, sono solo avvisi: il rapporto partirà e sarà negato, e lo vedremo.

Il worker fa un giro ogni minuto. Quando arriva l'ora scelta, crea il rapporto con la stessa strada dei rapporti chiesti
a mano: stessa transazione, stessa porta dei modelli, stesso tetto di spesa. Il turno vale due ore. Se in quel tempo il
rapporto non può partire, perché il worker era spento, c'è l'arresto di emergenza o un altro rapporto è in corso, il
turno salta e il motivo resta scritto. Non si recupera niente il giorno dopo: un briefing di ieri non serve a nessuno.
E se il worker riparte, o i worker sono due? Il database ammette un solo rapporto pianificato al giorno per compito.

Quando il rapporto è pronto arriva un avviso su Telegram: «Briefing del mattino pronto: da guardare», con il link. Lo
stato viene da un elenco chiuso, il testo è fisso. Quello che ha scritto il modello resta nella pagina: Telegram notifica
e basta.

Vediamolo nel browser. In «Rapporti» ogni compito ha il suo pannello: accesa o spenta, quando, la prossima esecuzione in
parole, la stima della spesa del mese e com'è andato l'ultimo turno. Per cambiare, prima si vede l'anteprima calcolata
dal server, poi la conferma ripete ora, giorni, modello, regione e stima. Nell'elenco ogni rapporto dice se è
pianificato o chiesto a mano.

Che cosa resta? Accenderlo davvero: le 07:30 dal lunedì al venerdì sono la proposta, la scelta è del proprietario. E più
avanti il report della sera.
