# Puntata 3 — L'accesso del proprietario

Durata prevista: circa 10 minuti. **In lavorazione**: scaletta e testo completo si scrivono a lavoro finito.

## Obiettivo

Alla fine della puntata solo il proprietario può entrare: l'accesso richiede due fattori, le sessioni vivono sul
server e l'API usa davvero il database.

## Prompt ottimizzati

### Prompt 1 — Collegare le applicazioni al database e costruire l'accesso

Origine: attività ricavata da `docs/progetto-baseline-v3.2.md` (sezioni 12 e 24) e da `docs/DECISIONI.md`
("Ripartenza e stack"), dopo il via libera del proprietario. Eseguito da un agente con il modello Opus 5.5; analisi e
decisioni di progetto prese prima, e riportate nel prompt.

```text
Costruisci l'accesso del proprietario con due fattori e collega API e worker al database.

Contesto: tre applicazioni minime (API NestJS 12, worker, interfaccia Next.js 16) e il pacchetto
`packages/database` con 18 tabelle. Nessuna applicazione usa ancora il database. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese, da non rimettere in discussione:
- Due fattori, sempre: un token segreto del proprietario e un codice TOTP a sei cifre da app di autenticazione.
- Sessioni sul server: il cookie contiene un token casuale, nel database c'è solo la sua impronta. Il primo fattore
  apre una sessione in attesa (10 minuti) che non autorizza nulla; il codice la attiva per 12 ore e cambia il token.
- Ogni codice vale una volta sola. Cinque errori bloccano la sessione; dieci errori in quindici minuti fermano ogni
  accesso.
- Se i segreti non sono configurati l'accesso è chiuso, non aperto.
- L'interfaccia non contiene logica: chiede all'API.

Cosa fare:
1. Rendi `packages/database` utilizzabile da API e worker.
2. Aggiungi con una migrazione le tabelle che servono alle sessioni, con i test sui vincoli.
3. Nell'API: accesso, verifica del codice, uscita, stato della sessione, e una protezione riutilizzabile per gli
   indirizzi riservati. Valida le richieste con schemi Zod.
4. Nell'interfaccia: pagina di accesso in due passi, reindirizzamento di chi non è entrato, uscita.
5. Un comando che genera i segreti nel terminale del proprietario e li scrive in `.env`.

Vincoli:
- Nessun segreto nel repository, nei log o nell'output dei comandi. I test usano segreti generati al momento.
- Non eseguire il comando che genera i segreti reali: lo farà il proprietario.
- Test scritti prima del codice. Le prove sull'accesso girano su PostgreSQL reale.

Verifica: typecheck, build, test e test sul database; poi prova l'intero percorso con API e interfaccia avviate.
Riporta l'esito reale di ogni comando e ogni scelta che hai dovuto fare da solo.

Risultato atteso: senza i due fattori non si entra; con i due fattori si entra, si resta dentro e si esce.
```

## Scaletta

Da scrivere a puntata conclusa.

## Testo completo

Da scrivere a puntata conclusa.
