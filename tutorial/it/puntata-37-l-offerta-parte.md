# Puntata 37 — L'offerta parte

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata una versione dell'offerta si prepara per l'invio al cliente: una email con oggetto, testo e
voci esatti, composta dal codice, verso un indirizzo già in anagrafica. Parte solo dopo il consenso L2 del
proprietario sulla versione esatta, una volta sola. Mentre aspetta il consenso la versione è ferma; quando la email
parte diventa «inviata». Se il consenso è rifiutato o scade, la versione torna in bozza. È la milestone commerciale
dello Sprint 3: la prima proposta approvabile.

## Prompt ottimizzati

### Prompt 1 — Invio di una versione dell'offerta con il consenso del proprietario

Origine: richiesta del proprietario del 19/11/2026 («Ok, continuiamo», scelto «Invio dell'offerta»). La baseline
(sezione 17, UC 01: «Consenso umano L2 (dashboard e hash) → Gateway invia»; sezione 31, Sprint 3, milestone
commerciale) e la regola 3. Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello
Opus 5.5.

```text
Aggiungi l'invio di una versione dell'offerta al cliente, con il consenso L2 del proprietario. Nessun invio vero
durante lo sviluppo.

1. Nuova origine delle email in uscita, «offerta», a nome del CMO, sulla stessa strada dell'invio con consenso:
   destinatario solo tra gli indirizzi della trattativa già in anagrafica, testo semplice, consenso sul payload esatto,
   una sola partenza, condizioni rilette prima dell'invio.
2. Il testo lo compone il codice dalla versione: oggetto, testo, elenco delle voci con quantità, importi e totale,
   validità; deterministico, nessun testo scritto da un modello in questo passo.
3. Stati della versione legati alla email: in attesa del consenso (contenuto fermo), inviata alla partenza riuscita,
   di nuovo in bozza se il consenso è rifiutato, scaduto o revocato, o se l'invio è annullato senza effetto; con esito
   incerto resta ferma finché la riconciliazione non conclude. Una versione cambiata dopo il consenso è un'azione nuova.
4. Scheda della trattativa: «Prepara l'invio» con la scelta del destinatario e l'anteprima esatta della email, poi il
   rimando alla richiesta di consenso; stato della versione e della email in parole.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Le voci prima della firma

Origine: richiesta del proprietario del 19/11/2026 («Sì, correggi qui»). Nell'anteprima l'elenco delle voci e il totale
comparivano dopo la firma «Il team commerciale», che sta nel testo della versione. Eseguito da un agente con il modello
Opus 5.5.

```text
Nella email d'offerta composta dal codice l'elenco delle voci, il totale e la validità devono stare prima dei saluti e
della firma, non dopo.

1. Se il testo della versione contiene il segnaposto {{voci}} (una sola volta, su una riga sua), il blocco dell'offerta
   va lì. Più di un segnaposto ⇒ la versione non si può inviare, con il motivo.
2. Senza segnaposto, il blocco va prima dell'ultimo paragrafo quando questo è una chiusura breve (saluti e firma);
   altrimenti in fondo, come oggi. Regola pura e deterministica, con prove.
3. Il modulo della versione spiega il segnaposto; la bozza del CMO lo usa prima dei saluti, e il segnaposto non conta
   come numero inventato.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · La milestone dello Sprint 3: una proposta pronta per il consenso.
- **1:00–3:00** · La email la compone il codice: voci, importi, totale, validità. Nessun modello in questo passo.
- **3:00–5:00** · Il consenso sulla versione esatta: che cosa vede il proprietario, che cosa succede se cambia qualcosa.
- **5:00–6:30** · Gli stati: in attesa, inviata, di nuovo in bozza, incerta.
- **6:30–9:00** · Nel browser: «Prepara l'invio», anteprima, approvazione, versione inviata.
- **9:00–10:00** · Che cosa resta: stima del CTO, margine del CFO, documento allegato.

## Testo completo

Siamo alla milestone commerciale dello Sprint 3: una proposta vera, pronta per il consenso. Il listino c'è, l'offerta
ha voci e testo, il CMO sa preparare una bozza. Manca l'ultimo passo: mandarla al cliente.

La email la compone il codice, non un modello: oggetto e testo della versione, poi l'elenco delle voci con quantità e
importi, il totale e la validità. Sempre uguale, a parità di versione. Il destinatario si sceglie solo tra gli indirizzi
che la trattativa ha già in anagrafica: il cliente, i suoi referenti, il lead.

Poi il consenso. È un'azione L2: il proprietario la vede in dashboard, con il testo esatto e la sua impronta, e la
approva o la rifiuta. Mentre aspetta, la versione è ferma: non si cambia una virgola. Se qualcosa deve cambiare, si fa
una versione nuova, e quella chiede un consenso nuovo.

Gli stati seguono la email. Partita: la versione è inviata. Consenso rifiutato, scaduto o revocato: torna in bozza.
Esito incerto: resta ferma finché la riconciliazione non porta la prova. Mai un secondo invio per sicurezza.

Vediamolo nel browser. Dalla trattativa, «Prepara l'invio»: scelgo il destinatario e vedo l'anteprima esatta. Poi la
richiesta di consenso, l'approvazione, e la versione che diventa inviata.

Che cosa resta? La stima del CTO e il margine del CFO prima dell'invio, e un documento da allegare.
