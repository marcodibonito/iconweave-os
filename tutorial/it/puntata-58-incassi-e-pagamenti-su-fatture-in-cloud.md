# Puntata 58 — Incassi e pagamenti su Fatture in Cloud

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario registra dalla scheda della fattura un incasso, un pagamento o lo storno di una
rata, oppure registra con un clic una rata che risulta già pagata in banca ma non ancora in Fatture in Cloud. La
modifica non parte da sola: diventa un'azione L2 sul contenuto esatto, il proprietario dà il consenso, il worker la
scrive su Fatture in Cloud passando dal Tool Gateway e dal ledger, e solo quando Fatture in Cloud conferma la rata
cambia anche in Iconweave OS. È la prima scrittura su Fatture in Cloud.

## Prompt ottimizzati

### Prompt 1 — Registrare incassi, pagamenti e storni con il consenso

Origine: richiesta del proprietario del 25/11/2026 («voglio aggiungere la possibilità di inserire un incasso, un
pagamento o uno storno sulle fatture, e oltre ad aggiornare il database di Iconweave OS anche Fatture in Cloud»), con
le scelte: storno = rata stornata, origine dalla scheda della fattura e dalla riconciliazione, aggiornamento locale
solo dopo la conferma di Fatture in Cloud. Decisione del 23/11/2026 in `docs/DECISIONI.md`: ogni scrittura su Fatture
in Cloud passa dal Tool Gateway come azione L2; registrare un incasso o un pagamento già avvenuto non è eseguire un
pagamento (quello resta L3 e il sistema non lo fa). API verificata sulla specifica OpenAPI pubblica di Fatture in Cloud
(`fattureincloud/openapi-fattureincloud`): `PUT /c/{company_id}/issued_documents/{document_id}` (scope
`issued_documents.invoices:a`, e `issued_documents.credit_notes:a` per le note di credito) e
`PUT /c/{company_id}/received_documents/{document_id}` (scope `received_documents:a`), corpo `{data: {payments_list}}`,
rata con `id`, `amount`, `due_date`, `status` (`not_paid|paid|reversed`), `paid_date` (solo se pagata) e
`payment_account` (`{id}`); conti in `GET /c/{company_id}/info/payment_accounts`.

> Il proprietario registra su una rata di una fattura emessa un incasso, su una rata di una fattura ricevuta un
> pagamento, oppure segna una rata come stornata. Fatture in Cloud e Iconweave OS devono restare allineati, e nessuna
> scrittura parte senza il suo consenso.
>
> 1. **Operazioni nel registro** (`OPERATIONS` in `packages/core`, copia controllata nell'interfaccia):
>    - `fic.payment_accounts.list` (L0, lettura);
>    - `fic.document.get` (L0, lettura di un documento con le rate, serve alla scrittura e alla verifica);
>    - `fic.issued_invoice.payment.update` e `fic.received_invoice.payment.update` (L2, effetto, sulla risorsa
>      `fic:azienda-configurata`, agente `cfo`).
>
>    Payload con documento, rata (identificativo di Fatture in Cloud), azione `paid|reversed`, data del pagamento e
>    conto di Fatture in Cloud (solo per `paid`), importo e scadenza della rata come li conosce Iconweave OS. Senza
>    capability la richiesta non nasce (422 con `ruleCode`).
> 2. **Regole pure** in `packages/core/src/fic-payment-rules.ts`:
>    - si registra solo una rata aperta secondo `isInstallmentOpen` (puntata 57);
>    - la data non è nel futuro (Europe/Rome) e non precede l'emissione;
>    - il conto è obbligatorio solo per `paid`;
>    - nessuna rata pagata in parte: la rata si registra per intero, altrimenti c'è un blocco in parole;
>    - `planPaymentsListUpdate` prende le rate lette da Fatture in Cloud e restituisce l'intero `payments_list` con la
>      sola rata cambiata. Le altre rate restano identiche, campo per campo. Se la rata non c'è, o importo, scadenza o
>      stato non sono quelli attesi, la scrittura è bloccata (`FIC_DOCUMENT_CHANGED`) e non si scrive niente.
> 3. **Fornitore** `FattureInCloudWriteProvider` in `packages/integrations/src/fatture-in-cloud/`:
>    - token distinto `FIC_WRITE_ACCESS_TOKEN`, letto solo dal worker, con il worker che registra il fornitore solo se
>      c'è;
>    - esecuzione: lettura del documento, piano, `PUT` con il solo `payments_list`, rilettura che controlla la rata;
>    - 429 ⇒ attesa `Retry-After` con tetto; 4xx certo ⇒ `FAILED` con il codice; 5xx, rete o risposta illeggibile ⇒
>      `UNKNOWN`, mai un secondo invio;
>    - `verify` legge il documento: rata nello stato chiesto ⇒ `found`; rata ancora come prima ⇒ `absent`; altro ⇒
>      `inconclusive`.
>
>    `FakeFattureInCloud` in `@iconweave/integrations/testing` fa anche le scritture.
> 4. **Conti di Fatture in Cloud**: l'importazione legge anche i conti di pagamento (L0, dal Gateway) e li salva in
>    una tabella. Il proprietario collega ogni conto bancario o PayPal di Iconweave OS a un conto di Fatture in Cloud,
>    collegamento che il modulo propone in automatico. Nessun IBAN dei conti nei log.
> 5. **Database**, migrazione nuova 0056:
>    - `fic_payment_accounts`;
>    - `bank_accounts.fic_payment_account_id`;
>    - `invoice_payment_updates`: richiesta di registrazione con rata, azione, data, conto, origine `manual|match` con
>      l'abbinamento, consenso e azione logica `fic:payment:<id>`.
>
>    È in sola aggiunta: nasce solo nella transazione che crea il consenso `PENDING`, mai cancellata, al più una in
>    attesa o in esecuzione per rata. Lo stato non si salva: si calcola dal consenso e dalla riga del registro, come
>    per le email (`invoicePaymentUpdateState`).
>
>    Quando la scrittura è `COMPLETED`, un trigger aggiorna nella stessa transazione la rata locale (`status`,
>    `paid_on`). È l'unica strada oltre all'importazione, che dopo ritrova gli stessi valori.
> 6. **Condizioni del Gateway** (`preconditions`) alla prenotazione e al reclamo:
>    - richiesta uguale al consenso;
>    - rata ancora aperta in locale;
>    - documento presente;
>    - conto ancora collegato.
>
>    Se una fallisce, il consenso non si consuma e la richiesta torna «non registrata» con il motivo.
> 7. **API** (sotto `OwnerSessionGuard`):
>    - `POST /invoice-payment-updates`: dalla rata o da un abbinamento confermato; con un abbinamento, data e conto
>      vengono dal movimento;
>    - `GET /invoice-payment-updates` con i filtri, e `GET /invoice-payment-updates/{id}`;
>    - `GET /fic/payment-accounts`;
>    - `PUT /bank-accounts/{id}/fic-payment-account`;
>    - `GET /fic/write-connection`.
>
>    La decisione resta `POST /approvals/{id}/decision`, e il tetto giornaliero dei consensi vale anche qui.
> 8. **Interfaccia**:
>    - Nella scheda della fattura, per ogni rata aperta, «Registra l'incasso» (emesse), «Registra il pagamento»
>      (ricevute) e «Segna stornata». Il modulo ha data, conto di Fatture in Cloud e nota; la conferma dice che cosa
>      cambierà su Fatture in Cloud; poi si va a `/approvazioni/{id}?esito=fic-preparata`.
>    - La rata mostra lo stato in parole: in attesa del consenso, in coda, in scrittura, registrata, non registrata con
>      il motivo, esito incerto con il rimando alla riconciliazione.
>    - In `/banca/riconciliazione/da-guardare` («pagata in banca, non in FIC») c'è «Registra in Fatture in Cloud» per
>      ogni rata, con data e conto dal movimento.
>    - La scheda della richiesta di consenso mostra rata, azione, data, conto e documento.
>    - Il conto bancario ha la scelta del conto di Fatture in Cloud.
>    - Lo stato onesto del collegamento di scrittura compare in Impostazioni e in `/fatture/importazioni`.
>    - Demo in `/anteprima-stile`, telefono compreso.
> 9. **Prove**: regole pure (ogni blocco, piano che lascia identiche le altre rate); fornitore con il finto (successo,
>    documento cambiato, 4xx, 5xx ⇒ incerto, verifica); Gateway con il consenso (approvazione, rifiuto, scadenza, esito
>    incerto e riconciliazione, condizioni fallite); trigger che aggiorna la rata solo a `COMPLETED`; API e interfaccia.
>    Fixture inventate, nessuna chiamata vera.
>
> Nessun pagamento eseguito (L3), nessuna nota di credito emessa, nessun modello. Il token di scrittura lo crea il
> proprietario.

### Prompt 2 — Lo stato «stornata» nell'elenco e nei filtri

Origine: richiesta del proprietario del 26/11/2026 («come stato, anche nei filtri e nell'elenco, inserire anche lo stato
stornata, che è già presente nella fattura»), con le scelte: un documento è stornato solo se tutte le sue rate valide
sono stornate; dovuto e residuo a zero. Situazione sui dati veri, letta in sola lettura: 6 documenti (3 fatture e 3 note
di credito) con l'unica rata stornata compaiono «da pagare», con l'intero totale come residuo.

> Lo stato di pagamento di un documento ha un quarto valore, `reversed` («Stornata»), accanto a `unpaid`, `partial`,
> `paid`.
>
> 1. **Regola**: un documento è `reversed` quando ha almeno una rata non rimossa e tutte le sue rate non rimosse sono
>    stornate. Un documento con rate stornate e rate pagate o da pagare resta com'è oggi: le stornate non contano. Un
>    documento senza nessuna rata resta `unpaid` con il totale come dovuto, come oggi.
> 2. **Importi**: per un documento `reversed` dovuto (`due_amount`) e residuo (`open_amount`) valgono 0; il pagato resta
>    quello delle rate pagate, cioè 0. I totali di `GET /invoices` (`totals.byCurrency`) e la fascia dei mesi lo contano
>    nel numero dei documenti ma non come aperto.
> 3. **Database**: migrazione nuova 0057 che ricrea la vista `invoice_balances` con la regola (stesse colonne, solo il
>    calcolo cambia; nessuna tabella nuova: 74). Prove in `packages/database/test/` con fatture e note di credito
>    stornate per intero, in parte e senza rate.
> 4. **Contratti e API**: `reversed` in `INVOICE_PAYMENT_STATUSES` e nei filtri `paymentStatus` di elenco, totali e
>    riepilogo mensile; messaggi d'errore aggiornati. Controllare ogni consumatore dello stato (cruscotto, solleciti,
>    provvigioni, Home, rapporti degli agenti) e dire che cosa cambia: nessuno deve trattare uno stornato come da
>    incassare.
> 5. **Interfaccia**: «Stornata» nel filtro di `/fatture` (e nelle schede di cliente e fornitore), nella colonna dello
>    stato dell'elenco e nella scheda del documento, con un'etichetta neutra e distinta da «Da pagare»; importi del
>    residuo a zero come arrivano dall'API. Demo in `/anteprima-stile`.
>
> La regola della riconciliazione non cambia: lì basta una rata stornata perché il documento non si abbini (puntata 57).
> Nessun modello, nessuna scrittura su Fatture in Cloud.

### Prompt 3 — Togliere l'operazione che non fa niente

Origine: richiesta del proprietario del 26/11/2026 («fai la numero 2»: togliere `fic.payments.list` dal registro e dal
catalogo), dopo che per due volte ha concesso per errore `fic.payments.list` («Lettura di rate e pagamenti») al posto di
`fic.payment_accounts.list` («Lettura dei conti di pagamento»). Il proprietario ha già revocato il permesso al CFO: la
policy in vigore (versione 26) non la cita più, ma le versioni 14 e 20 della storia sì.

> `fic.payments.list` non la esegue nessun fornitore: le rate arrivano dentro i documenti. Toglila.
>
> 1. Via da `OPERATIONS` in `packages/core/src/operations.ts`, dalla copia dell'interfaccia
>    (`apps/web/src/lib/governance-labels.ts`) e da ogni prova o fixture che la usa.
> 2. Policy: una capability su un'operazione che non è più nel registro non si può più concedere (rifiuto in parole di
>    `planPolicyChange` e dell'API). Se una policy salvata ne contiene una, il Governor la ignora e la nega come oggi
>    nega un'operazione sconosciuta; la lettura della policy non deve rompersi. Prove che lo coprono (regola 10).
> 3. Storia della policy e audit: le versioni vecchie che la citano si mostrano ancora, con il codice dell'operazione
>    come testo e «operazione non più nel registro» al posto dell'etichetta, senza errori.
>
> Nessuna migrazione: la storia della policy è in sola aggiunta e non si riscrive.

## Scaletta

- **0:00–1:30** · Il problema: la banca dice «pagata», Fatture in Cloud ancora no.
- **1:30–3:30** · Le operazioni nuove: due letture L0 e due scritture L2 del CFO.
- **3:30–5:30** · Il piano: l'intero elenco delle rate rimandato con una sola rata cambiata, e il blocco se il documento è cambiato.
- **5:30–7:30** · Consenso, Tool Gateway, ledger, e la rata locale che cambia solo quando Fatture in Cloud conferma.
- **7:30–9:30** · Nel browser: dalla scheda della fattura e dalla riconciliazione al consenso, stati in parole.
- **9:30–10:00** · Che cosa resta da provare sul vero: il token di scrittura e la prima registrazione.

## Testo completo

Nella puntata scorsa la riconciliazione ha trovato rate pagate in banca e ancora aperte in Fatture in Cloud. Oggi le
scriviamo su Fatture in Cloud: è la prima volta che Iconweave OS modifica qualcosa lì.

Registrare un incasso già avvenuto non è eseguire un pagamento. Il pagamento resta L3 e lo fa il proprietario; qui si
registra soltanto un fatto. Però è una scrittura su un servizio esterno, quindi è un'azione L2: parte solo con il
consenso, sul contenuto esatto.

Nel registro delle operazioni ci sono quattro voci nuove. Due letture, i conti di pagamento e un documento con le sue
rate. Due scritture, il pagamento di una fattura emessa e quello di una ricevuta, entrambe dell'agente CFO e con un
permesso che il proprietario concede.

Fatture in Cloud non ha un comando «paga questa rata»: si rimanda il documento con l'elenco delle rate. Per questo il
codice legge prima il documento, controlla che la rata sia ancora quella che conosciamo, con lo stesso importo, la stessa
scadenza e ancora da pagare, e rimanda tutte le altre rate identiche, campo per campo. Se qualcosa è cambiato, si ferma e
non scrive nulla.

Dopo l'invio il fornitore rilegge il documento. Un errore certo chiude l'azione come non riuscita; un errore di rete o
del server la lascia incerta, e non si rimanda mai una seconda volta: si riconcilia con la prova, leggendo il documento.

La rata in Iconweave OS cambia solo quando la scrittura è completata, con un trigger nella stessa transazione del
ledger. Così le due copie non si separano.

Nel browser: dalla scheda della fattura «Registra l'incasso», «Registra il pagamento» o «Segna stornata»; dalla
riconciliazione «Registra in Fatture in Cloud», con data e conto presi dal movimento. Ogni rata dice in parole a che
punto è. Il conto bancario si collega al suo conto di Fatture in Cloud.

In fondo un ritocco chiesto dal proprietario: un documento con tutte le rate stornate ora si chiama «Stornata», nell'elenco e nei filtri, e non conta più come da incassare: dovuto e residuo valgono zero.

E un'operazione del registro che non faceva niente, `fic.payments.list`, è uscita: aveva quasi lo stesso nome della lettura dei conti di pagamento e confondeva chi concede i permessi. Un permesso rimasto su un'operazione tolta ora si può solo revocare, e il Governor non lo usa mai.

Sul vero manca ancora un passo: il proprietario crea il token di scrittura. Poi la prima registrazione ci dirà se
Fatture in Cloud accetta l'elenco delle rate così com'è.
