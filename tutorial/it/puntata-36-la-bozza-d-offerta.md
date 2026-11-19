# Puntata 36 — La bozza d'offerta

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario ha un listino dei servizi con i suoi prezzi, e il CMO prepara la bozza di
un'offerta per una trattativa: oggetto, testo e voci scelte solo dal listino, con gli importi copiati esattamente. Il
CMO non inventa prezzi, non fa sconti e non calcola totali: i totali li fa il codice. La bozza diventa una nuova
versione dell'offerta solo con un clic del proprietario, che può correggerla prima. L'invio al cliente resta fuori.

## Prompt ottimizzati

### Prompt 1 — Listino, contenuto dell'offerta e bozza del CMO

Origine: richiesta del proprietario del 19/11/2026 («Ok, continuiamo», scelto «Bozza d'offerta»). La baseline
(sezione 17, UC 01, e sezione 31, Sprint 3: «skill preventivo», milestone «prima proposta approvabile») prevede che il
CMO prepari l'offerta versionata. Il listino è una proposta dell'assistente: senza, i prezzi li sceglierebbe un
modello, contro la regola 1. Il progetto di dettaglio lo ha scritto l'assistente. Eseguito da un agente con il modello
Opus 5.5.

```text
Aggiungi il listino dei servizi, il contenuto delle offerte e la bozza d'offerta del CMO. Nessuna chiamata vera.

1. Listino dei servizi gestito a mano dal proprietario: codice, descrizione, importo, valuta, unità, attivo. Nessuna
   cancellazione; una voce già usata in un'offerta non cambia importo, si disattiva e se ne crea un'altra.
2. Contenuto dell'offerta: ogni versione ha oggetto, testo e voci (dal listino o scritte a mano, con quantità e importo
   unitario); il totale lo calcola il codice ed è l'importo della versione. Una versione inviata non si modifica.
3. Bozza del CMO su una trattativa, chiesta a mano: stessa strada dei rapporti (preflight, coda, porta dei modelli,
   tetto di spesa, nessun secondo tentativo). Dati minimi: titolo e stadio della trattativa, valore stimato, la
   qualificazione completata del lead se c'è, il listino attivo; mai email o telefono. Risposta: oggetto, testo, voci
   solo con codici del listino e quantità, domande aperte, ipotesi. Il codice rifiuta codici inesistenti, importi o
   numeri non presenti nei dati, sconti, totali e azioni affermate.
4. Scheda della trattativa: «Chiedi una bozza al CMO» con la conferma (modello, regione, dati, costo massimo); bozza
   come testo semplice con l'avvertenza; «Crea la versione dall'offerta» apre il modulo precompilato e modificabile,
   con gli importi presi dal listino dal codice; salva solo il clic del proprietario.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Dal lead all'offerta: la qualificazione c'è, ora serve l'offerta.
- **1:00–2:30** · Perché un listino: i prezzi li decide il proprietario, non un modello.
- **2:30–4:00** · L'offerta prende corpo: oggetto, testo, voci; il totale lo fa il codice; inviata vuol dire ferma.
- **4:00–6:00** · Il CMO prepara la bozza: che cosa riceve, che cosa risponde, che cosa il codice rifiuta.
- **6:00–9:00** · Nel browser: listino, «Chiedi una bozza al CMO», la conferma, la bozza, la versione creata a mano.
- **9:00–10:00** · Che cosa resta: stima del CTO, margine del CFO, invio con il consenso.

## Testo completo

Nella puntata scorsa il CMO ha imparato a qualificare un lead. Il passo dopo, nella baseline, è l'offerta. Ma fino a
oggi un'offerta, nel nostro sistema, era solo un importo e una data: niente testo, niente voci.

Prima di chiedere un'offerta a un modello serve una cosa: i prezzi. Non può sceglierli lui. La regola 1 dice che nessun
modello decide, e un prezzo è una decisione. Per questo nasce il listino dei servizi: codice, descrizione, importo. Lo
scrive il proprietario. E una voce già usata in un'offerta non cambia prezzo di nascosto: si disattiva e se ne crea
un'altra.

Poi l'offerta prende corpo. Ogni versione ha un oggetto, un testo e le sue voci, dal listino o scritte a mano. Il
totale lo calcola il codice, al centesimo. Una versione inviata non si tocca più: se cambia qualcosa, è una versione
nuova.

Adesso il CMO. Dalla scheda della trattativa gli si chiede una bozza. Riceve il titolo, lo stadio, il valore stimato,
la qualificazione del lead se c'è, e il listino. Niente email, niente telefono. Risponde con oggetto, testo, le voci
scelte per codice e le domande ancora aperte. Gli importi non li scrive: li mette il codice, presi dal listino. Se il
modello inventa un codice, scrive un numero che non c'era, propone uno sconto o dice di aver già mandato l'offerta, il
codice lo segnala.

Vediamolo nel browser. Il listino, la trattativa, «Chiedi una bozza al CMO». La conferma dice modello, regione, dati e
costo massimo. La bozza arriva come testo semplice con l'avvertenza. «Crea la versione» apre il modulo già compilato:
si corregge, si salva, e solo allora esiste la nuova versione dell'offerta.

Che cosa resta? La stima del CTO, il controllo del margine del CFO e l'invio al cliente con il consenso.
