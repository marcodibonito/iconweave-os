# Puntata 40 — L'offerta in PDF

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'offerta parte con un PDF allegato. Il documento lo genera il codice dalla versione
dell'offerta: azienda, cliente, voci, totale e validità, sempre uguale a parità di contenuto. Il file è salvato e la sua
impronta entra nel consenso: il proprietario approva l'email e l'allegato esatti, e se il file cambia l'invio non parte.
Il PDF si può scaricare e guardare prima di approvare.

## Prompt ottimizzati

### Prompt 1 — PDF dell'offerta allegato all'email con il consenso

Origine: richiesta del proprietario del 20/11/2026 («Ok, continuiamo», scelto «Offerta in PDF»). La baseline (sezione
17, UC 01: il payload comprende «destinatario, testo, prezzo, condizioni e allegati versionati») e la regola 3. Il
progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Allega all'email d'offerta un PDF generato dal codice, dentro lo stesso consenso L2. Nessun invio vero.

1. PDF dalla versione dell'offerta, con una regola pura e deterministica: stesso contenuto, stessi byte. Contiene
   azienda, cliente, numero e titolo dell'offerta, testo, voci con quantità e importi, totale, valuta e validità. Un
   carattere che il PDF non sa scrivere blocca la preparazione: non si sostituisce di nascosto.
2. Il file si salva quando si prepara l'invio, nella stessa transazione dell'email e della richiesta di consenso, in sola
   aggiunta. Nome, dimensione e impronta SHA-256 entrano nel payload dell'azione: il consenso copre anche l'allegato.
3. Prima dell'invio il codice rilegge il file e ne ricontrolla l'impronta: se è diversa, l'invio non parte e la
   versione torna in bozza. Il messaggio diventa multipart con il PDF; le altre email restano senza allegati.
4. Interfaccia: anteprima del PDF scaricabile in «Prepara l'invio»; nella richiesta di consenso e nella scheda
   dell'email il nome, la dimensione, l'impronta e lo scaricamento del file esatto.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Un'offerta vera si manda in PDF: la baseline lo chiama «allegati versionati».
- **1:00–3:00** · Il PDF lo fa il codice, non un modello: stesso contenuto, stessi byte, provato con le prove.
- **3:00–5:00** · L'impronta del file entra nel consenso: si approva l'allegato esatto.
- **5:00–6:30** · Prima dell'invio il file si ricontrolla: diverso, e l'invio non parte.
- **6:30–9:00** · Nel browser: l'anteprima in «Prepara l'invio», il consenso con l'allegato, la scheda dell'email.
- **9:00–10:00** · Che cosa resta: IVA e sconti nelle voci.

## Testo completo

Fin qui l'offerta partiva come testo nell'email. Un cliente vero si aspetta un documento, e la baseline lo dice: il
payload dell'offerta comprende gli allegati versionati. Oggi l'offerta parte con il suo PDF.

Il PDF lo genera il codice, non un modello. Prende la versione dell'offerta e scrive azienda, cliente, numero e titolo,
il testo, le voci con quantità e importi, il totale e la validità. A parità di contenuto escono sempre gli stessi byte,
e c'è una prova che lo controlla. Se nel testo c'è un carattere che il PDF non sa scrivere, la preparazione si ferma e lo
dice: niente sostituzioni di nascosto.

Il file si salva nel momento in cui si prepara l'invio, insieme all'email e alla richiesta di consenso. Nome,
dimensione e impronta del file entrano nel payload dell'azione. Quindi il proprietario non approva solo il testo:
approva anche quell'allegato, byte per byte.

Prima dell'invio il codice rilegge il file e ricalcola l'impronta. Se non coincide, l'invio non parte e la versione
torna in bozza. Se coincide, il messaggio parte con il PDF allegato. Le altre email, i solleciti e quelle scritte a
mano, restano senza allegati.

Vediamolo nel browser. In «Prepara l'invio» c'è l'anteprima del PDF da scaricare. Nella richiesta di consenso
compaiono il nome del file, la dimensione e l'impronta, con lo scaricamento del file esatto. Lo stesso nella scheda
dell'email inviata.

Che cosa resta? IVA e sconti nelle voci dell'offerta.
