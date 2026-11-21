# Puntata 43 — Piccole correzioni

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata sono chiusi quattro punti rimasti aperti dalle puntate precedenti:
- le etichette «Errori gravi» vanno a capo e non allargano più la pagina sul telefono;
- il pallino delle versioni dell'offerta è allineato alla sua riga;
- il worker all'avvio dice il vero su chi usa i modelli;
- Telegram avvisa il proprietario quando una forzatura dei modelli sta per scadere.

## Prompt ottimizzati

### Prompt 1 — Quattro correzioni rimaste aperte

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Piccole correzioni»). I punti vengono
dalle verifiche delle puntate 39–42 e da «Restano al secondo blocco» della puntata 26 (avviso Telegram della forzatura in
scadenza). Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Correggi quattro punti rimasti aperti. Nessuna chiamata vera, nessun invio vero.

1. Le etichette lunghe nei controlli dei rapporti («Errori gravi: …») non vanno a capo: sul telefono allargano la pagina
   oltre lo schermo. Falle andare a capo, senza cambiare l'aspetto delle etichette brevi. Una prova controlla la regola.
2. Il pallino accanto a ogni versione dell'offerta sta più in alto della riga «v2 · importo» e sembra un segno di elenco
   rimasto. Allinealo al centro della prima riga, a ogni larghezza.
3. All'avvio il worker scrive ancora che nessun lavoro usa i modelli. Non è più vero: correggi la frase e le sue prove.
4. Avviso Telegram per le forzature dei modelli in scadenza:
   - un avviso per forzatura quando le mancano 7 giorni o meno, cioè quando si può rinnovare;
   - testo fisso, con i soli conteggi e il link alla pagina delle forzature;
   - gruppo di notifiche nuovo e spegnibile;
   - silenzio notturno come gli altri avvisi;
   - mai il motivo della forzatura né il nome del modello.
   Migrazione nuova per il tipo, il gruppo e la chiave; il resto come le notifiche della spesa.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Dopo tante funzioni nuove, una puntata per chiudere i conti in sospeso.
- **1:00–3:00** · Il telefono: un'etichetta che non va a capo allarga tutta la pagina. La correzione e la prova.
- **3:00–4:00** · Il pallino delle versioni: un dettaglio, ma sembrava un errore.
- **4:00–5:00** · Il worker deve dire il vero anche all'avvio.
- **5:00–8:30** · L'avviso Telegram della forzatura in scadenza: quando parte, che cosa dice e che cosa non dice.
- **8:30–10:00** · Nel browser: telefono, versioni, preferenze delle notifiche.

## Testo completo

Nelle ultime puntate abbiamo aggiunto molte funzioni. Ogni volta, nelle verifiche, è rimasto indietro qualche
dettaglio. Oggi li chiudiamo.

Il primo si vede sul telefono. Alcuni controlli del codice mostrano un'etichetta lunga, per esempio «Errori gravi: numeri
inventati, azioni affermate». L'etichetta non andava a capo e allargava tutta la pagina oltre lo schermo. Ora va a capo,
e una prova controlla che resti così.

Il secondo è piccolo ma si notava. Accanto a ogni versione dell'offerta c'è un pallino, che stava più in alto del numero
della versione. Sembrava un segno di elenco dimenticato. Ora è allineato alla sua riga.

Il terzo riguarda il worker. All'avvio scriveva che nessun lavoro usava ancora i modelli. Era vero all'inizio, oggi no:
rapporti, qualificazioni, stime e pareri li usano. Un sistema che dice il vero deve farlo anche nei suoi messaggi di
servizio.

Il quarto è il più sostanzioso. Una forzatura permette a un agente di usare un modello che i dati, di regola, non
consentirebbero. Dura trenta giorni e si rinnova solo nell'ultima settimana. Finora, se il proprietario non ci pensava, la
forzatura scadeva e il compito si fermava. Da oggi Telegram lo avvisa quando mancano sette giorni. Il messaggio è fisso:
quante forzature stanno per scadere e il link alla pagina. Non dice il motivo e non dice il modello, perché Telegram
notifica e basta. L'avviso ha un suo gruppo, che si può spegnere, e rispetta il silenzio notturno.

Nel browser controlliamo il telefono, le versioni dell'offerta e il nuovo gruppo nelle preferenze delle notifiche.
