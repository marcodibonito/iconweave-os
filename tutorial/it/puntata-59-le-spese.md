# Puntata 59 — Le spese

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario vede tutte le spese dell'azienda in un solo elenco, contate una volta sola.
L'elenco unisce tre origini:

- le fatture e le spese ricevute lette da Fatture in Cloud;
- le uscite del conto bancario o di PayPal senza fattura, che lui classifica;
- le spese inserite a mano con il riferimento della ricevuta.

Le categorie sono quelle che usa già in Fatture in Cloud, lette con l'importazione. Il codice non sceglie mai una
categoria da solo e non manda niente a un modello. È il passo che manca prima del bilancio gestionale.

## Prompt ottimizzati

### Prompt 1 — Spese da classificare, spese a mano e categorie di Fatture in Cloud

Origine: decisione del proprietario del 23/11/2026 in `docs/DECISIONI.md`, sezione «Banca, spese, riconciliazione e
bilancio gestionale». Le spese vengono dai movimenti bancari (uscite senza fattura, da classificare), dall'inserimento a
mano con la ricevuta e dalle fatture ricevute lette da Fatture in Cloud, contate senza doppioni.

Scelte del proprietario del 27/11/2026:

- spese prima del bilancio;
- categorie prese da Fatture in Cloud;
- della ricevuta di una spesa a mano si conserva solo un riferimento, senza il file.

API verificata sulla documentazione dell'SDK JavaScript ufficiale di Fatture in Cloud: `GET
/c/{company_id}/info/received_document_categories` restituisce `{data: [<stringa>, …]}`; il documento ricevuto ha il
campo facoltativo `category` (stringa).

> Il proprietario vuole un solo elenco delle spese, per mese e per categoria, senza doppioni. Le categorie sono quelle
> dei documenti ricevuti in Fatture in Cloud. Nessuna regola sceglie una categoria da sola: la sceglie il proprietario.
> Nessun modello vede questi dati: le controparti e gli IBAN sono dati personali.
>
> 1. **Categorie da Fatture in Cloud.**
>    - Operazione nuova nel registro, `fic.received_document_categories.list` (L0, lettura, agente `cfo`, risorsa
>      `fic:azienda-configurata`), con la copia controllata nell'interfaccia. La esegue il fornitore di sola lettura di
>      sempre, `FattureInCloudProvider`.
>    - L'importazione la legge dal Tool Gateway come fa con i conti di pagamento. Senza capability ⇒ avviso
>      `EXPENSE_CATEGORIES_NOT_READ` col nome dell'operazione, e l'importazione prosegue.
>    - Le categorie si salvano per azienda in una tabella nuova: nome come arriva, prima e ultima lettura, `missing_since`
>      se non arriva più. Nessuna cancellazione.
>    - Il documento ricevuto porta ora anche `category`. Si salva sulla fattura ricevuta come testo (null se manca) e la
>      categoria entra nell'elenco anche se l'elenco di Fatture in Cloud non la contiene.
>    - Il sistema non scrive mai una categoria su Fatture in Cloud.
> 2. **Classificazione delle uscite.**
>    - Si classifica un movimento `transaction` in uscita di un conto bancario o PayPal, oppure una commissione `fee`.
>    - Sono esclusi i movimenti di un giroconto confermato e quelli abbinati a una fattura ricevuta: lì la spesa è la
>      fattura.
>    - Due esiti:
>      - `expense`, con la categoria scelta tra quelle di Fatture in Cloud non sparite, più nota facoltativa;
>      - `not_expense`, con motivo obbligatorio (ad esempio prelievo, rimborso di un prestito, pagamento di imposte già
>        contato altrove).
>    - Sola aggiunta con versioni in fila per movimento: vale l'ultima, cambiare idea è una versione nuova. L'annullamento
>      con motivo riporta il movimento a «da classificare».
>    - Il guardiano del database rifiuta la classificazione di:
>      - un movimento in entrata;
>      - un movimento in un giroconto confermato;
>      - un movimento abbinato a una fattura ricevuta;
>      - un movimento di un'altra azienda.
>
>      Il guardiano dei giroconti e quello degli abbinamenti rifiutano a loro volta un movimento classificato come spesa,
>      salvo un annullamento prima.
>    - Classificazione anche in blocco: da 1 a 50 movimenti, una categoria o un motivo, esito per elemento. Ognuno va nella
>      sua transazione e uno che fallisce non ferma gli altri.
> 3. **Spese inserite a mano.**
>    - Contenuto: data, importo in euro maggiore di zero, controparte come testo, categoria, descrizione.
>    - Riferimento della ricevuta (numero, data, emittente), senza file.
>    - Movimento di pagamento facoltativo: un'uscita dello stesso importo, non classificata e non abbinata. Se c'è, quel
>      movimento non si classifica più a parte e la spesa conta una volta sola.
>    - Sola aggiunta: si annulla con motivo, mai si cancella. Una correzione è una spesa nuova.
> 4. **Elenco unico calcolato alla lettura**, mai salvato, con regole pure in `packages/core`:
>    - le fatture e le spese ricevute (note di credito sottratte, documenti stornati e non più presenti esclusi come nel
>      cruscotto), con l'imponibile, l'IVA e il totale come arrivano;
>    - le uscite classificate come spesa (importo in valore assoluto, IVA non nota);
>    - le spese a mano;
>    - le commissioni `fee` classificate.
>
>    Ogni riga ha origine, data, controparte, categoria («Da classificare» per le fatture senza categoria), importo e il
>    rimando alla scheda d'origine. I totali sono per mese e per categoria, in centesimi esatti e solo euro (le altre
>    valute contate a parte). C'è una prova che lo stesso euro non compaia due volte.
>
>    A parte, «Da classificare»: le uscite senza esito, non abbinate e fuori dai giroconti, con conteggio e somma.
> 5. **API** (sotto `OwnerSessionGuard`, altra azienda ⇒ 404; schemi in `packages/contracts/src/expenses.ts`):
>    - `GET /expenses/categories`;
>    - `GET /expenses` con filtri anno, mese, categoria, origine e ricerca, regola comune degli elenchi e `totals`;
>    - `GET /expenses/summary?year=` con i dodici mesi per categoria;
>    - `GET /expenses/unclassified`;
>    - `POST /bank-transactions/{id}/classification` e `/classification/cancel`;
>    - `POST /bank-transactions/classification/batch`;
>    - `POST /manual-expenses`, `GET /manual-expenses/{id}`, `POST /manual-expenses/{id}/cancel`.
>
>    Errori con `field` e codici `EXPENSE_*`. Nessun audit, come giroconti e abbinamenti.
> 6. **Interfaccia.**
>    - Voce «Spese» nel gruppo Amministrazione.
>    - `/spese` (elenco con fascia dei mesi, totali in `<tfoot>`, filtri e rimandi).
>    - `/spese/da-classificare` (caselle, nessuna spuntata all'apertura, scelta della categoria o del motivo, conferma,
>      esito riga per riga).
>    - `/spese/nuova` e `/spese/{id}`.
>    - Nella scheda del movimento: lo stato della classificazione con «Classifica» e «Annulla».
>    - Nella scheda della fattura ricevuta: la categoria.
>    - Senza categorie lette: l'avviso che dice quale permesso concedere al CFO.
>    - Demo in `/anteprima-stile`, provate anche a 375 px.
> 7. **Prove**: il guardiano, i doppioni (movimento abbinato, giroconto, spesa a mano con il suo movimento), le versioni,
>    il blocco, l'importazione delle categorie col fornitore finto e l'avviso senza capability.

### Prompt 2 — Commissioni PayPal e selezione di tutte quelle mostrate

Origine: segnalazione del proprietario del 27/11/2026, dopo aver applicato la 0058 sui dati veri. Il filtro
«Commissioni» non mostra nulla, «ma ci sono Commissioni e spese ADUE». Lettura in sola lettura del database:

- 71 uscite del conto Intesa con «commission» nella causale, per −57,50 €, tutte movimenti `transaction`;
- nessun movimento `fee`;
- nessuna classificazione ancora scritta.

Il filtro prende solo l'origine `fee`, cioè le commissioni che PayPal separa dal pagamento, mentre la sua spiegazione
diceva «commissioni di banca o PayPal». Scelta del proprietario: nome chiaro più selezione di quelle mostrate. Nessun
riconoscimento dal testo.

> 1. L'origine `fee` si chiama «Commissione PayPal», e il filtro «Commissioni PayPal». La spiegazione dice che sono le
>    commissioni che PayPal separa dal pagamento e che il proprietario ha classificato come spesa. Le commissioni della
>    banca sono uscite come le altre: si classificano in «Da classificare» e compaiono tra le «Uscite senza fattura» con la
>    categoria scelta. Vale ovunque compaia l'etichetta: elenco, filtri, schede, demo e prove.
> 2. In `/spese/da-classificare` il comando «Seleziona tutte quelle mostrate» spunta le uscite della pagina, filtro e
>    ricerca compresi, fino al tetto del blocco (`EXPENSE_BATCH_MAX` = 50). Oltre il tetto ne spunta 50 e lo dice in
>    parole. C'è anche «Togli la selezione».
>
>    Nessuna casella è spuntata all'apertura. La conferma ripete quante uscite e la somma; l'esito resta riga per riga.
>    Nessuna classificazione parte senza il clic del proprietario, e nessuna regola sceglie la categoria.
> 3. Prove: etichette, selezione col tetto, nessuna spuntata all'apertura, demo provate anche a 375 px.

## Scaletta

- **0:00 – 1:00** Dove siamo: banca, PayPal, giroconti, riconciliazione, scrittura su Fatture in Cloud. Manca la domanda
  più semplice: quanto spendo, e in che cosa?
- **1:00 – 2:30** Tre origini e un rischio: contare due volte lo stesso euro. Fattura ricevuta pagata in banca, giroconto,
  spesa a mano col suo movimento.
- **2:30 – 4:00** Le categorie di Fatture in Cloud: una lettura in più nell'importazione, un permesso nuovo per il CFO,
  l'avviso se manca.
- **4:00 – 5:30** Classificare un'uscita: spesa o non spesa, versioni in sola aggiunta, l'annullamento, il blocco da 50.
- **5:30 – 6:30** La spesa a mano: solo il riferimento della ricevuta, il movimento di pagamento facoltativo.
- **6:30 – 8:00** Il database come ultima difesa: i guardiani nuovi e quelli dei giroconti e degli abbinamenti rifatti.
- **8:00 – 9:00** L'elenco unico: calcolato alla lettura, per mese e categoria, solo euro, e «Da classificare» a parte.
- **9:00 – 10:00** Il difetto trovato a 375 px, le commissioni della banca sui dati veri, le prove e il prossimo passo.

## Testo completo

Nelle ultime puntate abbiamo portato in Iconweave OS la banca, il conto PayPal, i giroconti, la riconciliazione delle
rate e, per ultima, la scrittura degli incassi su Fatture in Cloud con il consenso. Ma alla domanda più semplice di
tutte, «quanto spendo, e in che cosa?», il sistema non sapeva ancora rispondere. Oggi rimediamo.

Le spese di un'azienda piccola arrivano da tre parti. Ci sono le fatture e le spese ricevute, che Fatture in Cloud
conosce già. Ci sono le uscite del conto che una fattura non ce l'hanno: le commissioni, un abbonamento pagato con la
carta, un rimborso. E ci sono le spese pagate di tasca, con uno scontrino. Il rischio, unendo tre fonti, è uno solo:
contare due volte lo stesso euro. Se una fattura ricevuta è stata abbinata al bonifico che la paga, la spesa è la
fattura, non il bonifico. Se un'uscita è un giroconto verso PayPal, non è una spesa affatto. Se una spesa a mano dice
«l'ho pagata con questo movimento», quel movimento non si conta di nuovo.

Partiamo dalle categorie. Il proprietario non voleva inventarne un elenco nuovo: in Fatture in Cloud le usa già. Così
l'importazione fa una lettura in più, l'elenco delle categorie dei documenti ricevuti, e su ogni documento ricevuto
salva anche la sua categoria. È un'operazione nuova nel registro, di sola lettura, e come sempre senza il permesso del
CFO non parte: l'importazione prosegue e lascia un avviso che dice quale permesso concedere. Il sistema non scrive mai
una categoria su Fatture in Cloud.

Poi le uscite. Ogni uscita non abbinata e fuori dai giroconti è «da classificare». Il proprietario dice se è una spesa,
con una categoria, o se non lo è, con un motivo: un prelievo, la rata di un prestito, un pagamento di imposte già
contato altrove. La classificazione è in sola aggiunta, a versioni: cambiare idea scrive una versione nuova, annullare
riporta il movimento tra quelli da classificare. Si può fare su un movimento o su cinquanta insieme, con l'esito riga
per riga. E nessuna regola sceglie la categoria al posto suo: la propone solo chi conosce la spesa.

La spesa a mano è volutamente semplice: data, importo, controparte, categoria, descrizione e il riferimento della
ricevuta, cioè numero, data o emittente. Il file no: lo conserva il proprietario. Se la spesa è stata pagata con un
movimento del conto, la si collega; da quel momento il movimento esce da «da classificare».

Come sempre, l'ultima difesa è il database. La migrazione nuova aggiunge tre tabelle e i loro guardiani: una
classificazione non si scrive su un'entrata, su un giroconto confermato, su un movimento abbinato a una fattura o che
paga una spesa a mano. Ma vale anche al contrario: abbiamo rifatto i guardiani dei giroconti e degli abbinamenti, copie
esatte di quelli applicati con un solo controllo in più, così un movimento già spesa non entra in un giroconto né in un
abbinamento finché la classificazione non viene annullata. Lo stesso euro non può stare in due posti.

L'elenco delle spese non si salva: si calcola alla lettura, come il cruscotto. Le fatture ricevute con imponibile e IVA
come arrivano, le note di credito sottratte, i documenti stornati esclusi; le uscite classificate con l'importo e l'IVA
«non nota»; le spese a mano. Totali per mese e per categoria, in centesimi esatti, solo in euro. E a parte, sempre in
vista, quante uscite aspettano ancora una risposta.

Un'ultima cosa, trovata provando la pagina a 375 pixel: nella scheda del totale l'etichetta «Imponibile (IVA) delle
fatture» finiva sopra il numero, perché ereditava il divieto di andare a capo dei valori. Lo stesso succedeva, da
prima, al saldo dei conti bancari. La correzione è generale e ha la sua prova.

E una sui dati veri. Applicata la migrazione, il proprietario filtra «Commissioni» e non trova niente, eppure il conto
Intesa ha settantuno righe «Commissioni e spese ADUE». Il filtro prendeva solo le commissioni che PayPal separa dal
pagamento; quelle della banca sono uscite come le altre, e finché non le classifichi non sono spese. Non le
riconosciamo dal testo: cambiamo il nome in «Commissioni PayPal» e aggiungiamo «Seleziona tutte quelle mostrate»,
cinquanta per volta. Cerchi «commissioni», scegli la categoria, confermi: due passaggi. La prossima puntata usa tutto
questo per il bilancio gestionale.
