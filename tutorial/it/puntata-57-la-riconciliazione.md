# Puntata 57 — La riconciliazione

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni rata di una fattura si può collegare al movimento che l'ha pagata, in banca o in PayPal. Il
codice propone gli abbinamenti, il proprietario li conferma. La pagina mostra che cosa non torna: rate pagate in Fatture
in Cloud senza un movimento, movimenti senza fattura, rate già pagate in banca ma non ancora in Fatture in Cloud. Queste
ultime saranno le scritture verso Fatture in Cloud della prossima puntata.

## Prompt ottimizzati

### Prompt 1 — Abbinare rate e movimenti

Origine: richiesta del proprietario del 23/11/2026 («riconciliare fatture inviate con incassi e fatture ricevute con i
pagamenti») e segnalazione del 24/11/2026 («ho caricato gli estratti ma non ha effettuato la riconciliazione delle
fatture con i pagamenti»). Il proprietario ha scelto di farla prima delle spese («Prima la riconciliazione»). Decisioni
già prese: il codice propone, il proprietario conferma; valgono le regole 1 e 11. Il progetto di dettaglio lo ha scritto
l'assistente. Esegue un agente con il modello Opus 5.5.

```text
Collega le rate delle fatture emesse e ricevute ai movimenti di banca e PayPal. Nessun servizio esterno, nessun
modello, nessuna scrittura su Fatture in Cloud.

1. Abbinamento:
   - un abbinamento confermato lega uno o più movimenti a una o più rate, con l'importo assegnato a ciascuna coppia;
   - verso coerente: le fatture emesse con le entrate, le ricevute con le uscite, le note di credito al contrario;
   - mai oltre l'importo del movimento né oltre quello della rata;
   - fuori i movimenti in un giroconto confermato e le rate rimosse o stornate;
   - in altra valuta si confronta l'importo d'origine del movimento PayPal;
   - nessuna cancellazione: si annulla con un motivo; si scarta una proposta con un motivo.
2. Proposte calcolate dal codice, mai confermate da sole:
   - stesso importo; un movimento che paga più rate della stessa controparte;
   - punteggio solo per ordinare: data vicina al pagamento registrato in Fatture in Cloud o alla scadenza, nome della
     controparte, numero della fattura nella causale o nel riferimento (anche la «N. fattura pro-forma» di PayPal);
   - proposte in concorrenza segnate come ambigue.
3. Situazione, calcolata alla lettura:
   - per rata: abbinata, abbinata in parte, pagata in Fatture in Cloud senza movimento, pagata in banca ma non in Fatture
     in Cloud, aperta;
   - per movimento: abbinato, in parte, giroconto, senza fattura.
4. Interfaccia:
   - pagina «Riconciliazione» in Banca: riepilogo, proposte con «Conferma» e «Scarta», abbinamenti confermati con
     «Annulla», elenchi di ciò che non torna;
   - abbinamento a mano dalla scheda del movimento, anche parziale;
   - nella scheda della fattura e in quella del movimento i collegamenti.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser anche sul telefono. Riferisci l'esito reale.
```

### Prompt 2 — Proposte sicure e conferme in blocco

Origine: richiesta del proprietario del 25/11/2026 («nella riconciliazione evidenzia le fatture associate
automaticamente; inserisci un check per le operazioni multiple»), con le scelte «proposte sicure in risalto» e
«conferma e scarta».

> Nella riconciliazione le proposte sono decine e quasi tutte ovvie. Rendi visibili quelle sicure e lascia al
> proprietario confermarle o scartarle in blocco, senza che il codice decida da solo.
>
> 1. **Grado della proposta**, regola pura in `packages/core/src/payment-match-rules.ts`: `confidence` è `sure`,
>    `likely` o `to_choose`. È `to_choose` ogni proposta ambigua. È `sure` solo se non è ambigua, se il suo movimento e
>    le sue rate non compaiono in nessun'altra proposta, se le date distano al più `PAYMENT_MATCH_NEAR_DAYS` giorni e se
>    c'è almeno un riscontro sul documento (numero della fattura nella causale o nel riferimento, oppure nome della
>    controparte uguale o nella causale). Le altre sono `likely`. Il grado esce nei contratti e nell'API, con i suoi
>    motivi in codici chiusi. Serve a ordinare e a evidenziare: non conferma niente.
> 2. **Evidenza**: nell'elenco delle proposte le sicure hanno il segno «Proposta sicura» e la riga in risalto. Il
>    segno non si affida al solo colore (icona più testo). Le «da scegliere» restano segnate come oggi. C'è un filtro
>    per grado (`?grado=sure|likely|to_choose`) con la regola comune degli elenchi.
> 3. **Operazioni multiple**: una casella per ogni proposta sicura o probabile, nessuna spuntata all'apertura; le «da
>    scegliere» non hanno la casella e si decidono una per una. «Seleziona le sicure» spunta le sole sicure della
>    pagina; «Togli la selezione»; conteggio e somma delle scelte, in centesimi esatti, solo come aiuto.
>    «Conferma le scelte» chiede una conferma che ripete quante sono, la somma e le fatture. «Scarta le scelte» chiede
>    un solo motivo obbligatorio per tutte, più la conferma.
> 4. **API**: `POST /payment-matches/batch` (al più 50 proposte, ciascuna con le sue assegnazioni) e
>    `POST /payment-matches/discard/batch` (al più 50, un solo motivo). Ogni proposta ha la sua transazione e le regole
>    di sempre (guardiani del database, lock consultivo, residui). L'esito è per proposta, riuscita o rifiutata con il
>    codice: una che fallisce non ferma le altre e non annulla quelle già confermate. Le conferme in corsa non danno
>    doppi abbinamenti. Le richieste passano sotto `OwnerSessionGuard`, con l'azienda dalla sessione.
> 5. **Esito**: la pagina ricaricata dice quante confermate, quante scartate e quante non riuscite, con il motivo in
>    parole per ognuna.
>
> Nessun modello, nessuna scrittura su Fatture in Cloud, nessuna conferma automatica. Prove: regola del grado,
> batch con riuscite e rifiuti misti su PostgreSQL reale, moduli e demo in `/anteprima-stile`, telefono compreso.

### Prompt 3 — Solo ciò che è ancora aperto

Origine: richiesta del proprietario del 25/11/2026 («devi riconciliare solo quello che risulta ancora aperto; se un
documento è stornato non è più da incassare»). Sui dati veri, letti in sola lettura: 133 rate già pagate in Fatture in
Cloud finivano tra le candidate e 5 rate erano aperte; tre fatture emesse risultano stornate da note di credito, con le
rate segnate `reversed` da Fatture in Cloud.

> La riconciliazione serve a chiudere ciò che è ancora da incassare o da pagare: una rata che Fatture in Cloud dà già
> pagata non va più abbinata, e un documento stornato non è più da incassare.
>
> 1. **Rata aperta**, una sola regola pura in `packages/core/src/payment-match-rules.ts`, usata da proposte, abbinamento
>    a mano, lotti e situazioni. Una rata è aperta solo se valgono tutte queste condizioni:
>    - stato `not_paid`;
>    - non rimossa e non stornata;
>    - importo maggiore di zero e residuo maggiore di zero;
>    - documento ancora presente in Fatture in Cloud (`missing_since` nullo);
>    - documento non stornato: nessuna sua rata è `reversed`.
>
>    Un documento con anche una sola rata stornata è stornato per intero: nessuna delle sue rate si abbina. Lo storno
>    lo dice Fatture in Cloud. Il codice non lo ricava mai da somiglianze tra note di credito e fatture (stesso cliente,
>    stesso importo): quelle restano solo dati.
> 2. **Codici chiusi**: i motivi per cui una rata non si abbina sono nuovi codici dei motivi di rifiuto.
>    `INSTALLMENT_PAID_IN_FIC` se è pagata in Fatture in Cloud, `DOCUMENT_REVERSED` se il documento è stornato,
>    `DOCUMENT_MISSING` se il documento non è più presente. Si aggiungono a quelli già esistenti per una rata rimossa o
>    stornata.
> 3. **Database**: migrazione nuova 0053 (mai modificare la 0052), che rifà il guardiano delle assegnazioni con le
>    stesse condizioni, sotto lo stesso lock. Gli abbinamenti già confermati restano validi e si possono annullare come
>    prima: la regola vale solo per le assegnazioni nuove.
> 4. **API**: proposte, `POST /payment-matches`, lotti e candidati dell'abbinamento a mano usano solo rate aperte; una
>    rata non aperta ⇒ 422 `PAYMENT_MATCH_INVALID` con il motivo. La situazione `paid_in_fic_without_movement` non è più
>    «da guardare»: la rata pagata in Fatture in Cloud è chiusa e si conta a parte nel riepilogo come «chiusa in Fatture
>    in Cloud, non da riconciliare». Le stornate si contano anch'esse a parte. `paid_at_bank_not_in_fic` resta, perché
>    serve alla puntata 58.
> 5. **Interfaccia**: in `/banca/riconciliazione`, nella scheda del movimento e in quella della fattura si scelgono
>    solo rate aperte. La scheda di una fattura pagata, stornata o non più presente dice in parole perché non si
>    abbina. Le note della pagina dicono la regola. Le demo vanno aggiornate.
>
> Prove: la regola su ogni caso (pagata, stornata, documento con una sola rata stornata, nota di credito stornata,
> documento non più presente, residuo zero); il guardiano su PostgreSQL reale, compreso un abbinamento confermato prima
> della 0053 su una rata pagata, che resta valido e si annulla; API e interfaccia. Nessun modello, nessuna scrittura su
> Fatture in Cloud.

### Prompt 4 — I dettagli dell'operazione

Origine: segnalazione del proprietario del 25/11/2026 («la riconciliazione non funziona, ma anche la lettura
dell'estratto conto: nella colonna C ci sono i dettagli dell'operazione»), con l'elenco movimenti di Intesa in Excel,
letto in locale e non salvato. Che cosa si vede sui dati veri:
- la colonna C «Dettagli» (fino a 244 caratteri: causale vera, ordinante, «SALDO FT 42») finisce nel riferimento, che
  tiene 140 caratteri e tronca senza dirlo;
- il confronto cerca il nome solo nella colonna «Operazione» e il numero della fattura solo nel riferimento troncato;
- nessun movimento della banca ha la controparte, perché il nome sta dentro «Operazione».

> Un estratto conto in Excel o CSV ha spesso, oltre alla descrizione breve, una colonna di dettagli lunga con la
> causale vera. Va letta per intero, conservata, mostrata e usata nella riconciliazione.
>
> 1. **Profilo**: nuova colonna facoltativa `details` («Dettagli dell'operazione») nel profilo di lettura CSV ed Excel,
>    per intestazione o lettera, fino a 2000 caratteri, mai troncata in silenzio: oltre il tetto c'è un errore di riga
>    con riga e colonna. Anche il riferimento (140 caratteri) e gli altri testi brevi non si troncano più in silenzio:
>    oltre il tetto c'è un errore. L'anteprima del profilo mostra i dettagli interpretati.
> 2. **Database**: migrazione nuova 0054 con `bank_transactions.details` (testo, al più 2000 caratteri, non vuoto se
>    c'è). I dettagli non entrano nella chiave di deduplica: lo stesso file letto con il profilo nuovo riconosce i
>    movimenti già caricati. Un movimento già presente senza dettagli li riceve una volta sola quando un file li porta
>    («arricchimento»). È l'unica modifica ammessa sui movimenti, da null a un valore, imposta da un trigger; il resto
>    resta immutabile. Il caricamento conta e mostra i movimenti arricchiti.
> 3. **Riconciliazione**: il numero della fattura si cerca anche nei dettagli, con la regola di sempre (`FT 42` vale per
>    la fattura 42). Il nome della controparte (`NAME_IN_REMITTANCE`) si cerca nella descrizione e nei dettagli insieme.
>    Il grado «sicura» tiene conto anche di questi riscontri.
> 4. **Interfaccia**: i dettagli si vedono nell'elenco dei movimenti (troncati alla vista, interi al passaggio o nella
>    scheda), nella scheda del movimento, nelle proposte e nell'abbinamento a mano; la ricerca dei movimenti cerca anche
>    nei dettagli. Il profilo ha il campo «Dettagli dell'operazione» con la spiegazione, e i valori comuni proposti per i
>    file di Intesa Sanpaolo (Data, Operazione, Dettagli, Importo) restano proposti e non salvati finché il proprietario
>    non conferma.
> 5. **Prove**: profilo con i dettagli (lunghi, vuoti, oltre il tetto); deduplica invariata tra profilo vecchio e nuovo;
>    arricchimento una volta sola, e rifiutato se il movimento ha già i dettagli; riconciliazione con il numero della
>    fattura e il nome solo nei dettagli; interfaccia e demo, telefono compreso. Fixture inventate, mai dati veri.
>
> Nessun modello, nessuna scrittura su Fatture in Cloud. Gli IBAN e i nomi delle controparti nei dettagli sono dati
> personali: mai nei log, nelle notifiche o verso i modelli.

### Prompt 5 — Ricaricare lo stesso file con un profilo nuovo

Origine: segnalazione del proprietario del 25/11/2026. Dopo aver aggiornato il profilo, ricaricando l'elenco movimenti di
Intesa compare «Questo file è già stato caricato: i suoi movimenti ci sono già. Non si è caricato nulla.», e i 294
movimenti non ricevono i dettagli.

> L'unicità dei caricamenti è `(organization_id, file_sha256, statement_index)`: lo stesso file non rientra mai, anche
> quando il profilo di lettura è cambiato e il file porterebbe i dettagli.
>
> 1. **Regola**: per CSV ed Excel lo stesso file si può caricare di nuovo solo con una versione del profilo diversa da
>    quelle dei caricamenti precedenti dello stesso file. Con la stessa versione resta 409 `BANK_STATEMENT_DUPLICATE`,
>    con il caricamento di prima e un messaggio che dice «già caricato con questo profilo». Per il CAMT.053, che non ha
>    profilo, non cambia niente.
> 2. **Database**: migrazione nuova 0055 (mai modificare le precedenti). Toglie `bank_statement_imports_file_uq` e mette
>    due indici unici parziali: `(organization_id, file_sha256, statement_index)` senza profilo e
>    `(organization_id, file_sha256, statement_index, profile_id)` con il profilo. Due caricamenti in corsa dello stesso
>    file con lo stesso profilo ⇒ uno solo.
> 3. **Esito**: il caricamento di un file già noto con un profilo nuovo dice quanti movimenti sono nuovi, già presenti e
>    arricchiti. La pagina del caricamento lo segnala come «stesso file di un caricamento precedente, letto con il
>    profilo versione N», con il rimando al caricamento precedente.
> 4. **Prove**: stesso file e stesso profilo ⇒ 409; stesso file e profilo nuovo ⇒ caricato, nessun doppione, dettagli
>    aggiunti; una terza volta con lo stesso profilo nuovo ⇒ 409; il CAMT invariato; caricamenti in corsa.

### Prompt 6 — La fattura citata nei dettagli

Origine: segnalazione del proprietario del 25/11/2026. Il movimento del 4/9 da 4.880 € ha nei dettagli «SALDO FT 38»,
ma il codice lo propone sulla fattura 42. La 42 ha lo stesso importo, è dello stesso cliente ed è l'unica rata ancora
aperta. La 38 invece è pagata in Fatture in Cloud proprio il 4/9, e la 42 è emessa il 2/11, due mesi dopo il bonifico.
Il proprietario chiede anche di usare l'AI per leggere il testo: non si fa, perché le riconciliazioni le calcola solo
codice deterministico (baseline, sezione 36) e i dettagli contengono nomi e IBAN delle controparti, che non vanno ai
modelli. La lettura del testo diventa invece più scrupolosa nel codice.

> Un movimento che nei dettagli cita una fattura precisa paga quella fattura, non un'altra con lo stesso importo.
>
> 1. **Fatture citate**: regola pura `citedInvoiceNumbers(text)` in `packages/core/src/payment-match-rules.ts`. Legge
>    descrizione e dettagli insieme e trova i numeri che seguono una parola di fattura, in ogni grafia usata nelle
>    causali: FT, FT., Fatt, Fatt., Fat, Fat., Fattura, Fatture, Fatt.n., Ft n., n., nr, num, rif, anche attaccate al
>    numero (FT38, FT.38, FT/38, FT-38, n.38). Gestisce anche gli elenchi e gli intervalli brevi: «FT 38 e 39», «FT 38,
>    39», «FT 38-39» se il secondo è maggiore e la distanza è piccola. Un numero con l'anno (38/2026, 38-2026) vale come
>    38. Non conta come numero di fattura:
>    - le date;
>    - gli importi;
>    - i codici lunghi (COD.DISP., CRO, TRN, IBAN, oltre 8 cifre);
>    - i numeri non preceduti da una parola di fattura.
> 2. **Contraddizione**: se un movimento cita almeno una fattura e nessuna delle rate della proposta è di una fattura
>    citata, la proposta non nasce. Si conta a parte come «cita un'altra fattura» (`CITES_OTHER_INVOICE`). Se le fatture
>    citate sono chiuse in Fatture in Cloud, la scheda del movimento lo dice: «Paga la fattura 38, già chiusa in Fatture
>    in Cloud», con il rimando. Se la fattura citata non esiste tra le fatture della controparte nel verso giusto, la
>    scheda lo dice e la proposta resta al più «da scegliere».
> 3. **Data**: un movimento con data precedente all'emissione della fattura non viene proposto su quella fattura
>    (`BEFORE_ISSUE_DATE`), salvo che la citi esplicitamente (acconto).
> 4. **Abbinamento a mano**: si può sempre fare, perché la scelta è del proprietario. Se però il movimento cita
>    un'altra fattura o precede l'emissione, la conferma lo avvisa in parole.
> 5. **Interfaccia**: nelle proposte, nella scheda del movimento e nell'abbinamento a mano compare «Fatture citate nei
>    dettagli: 38», con il rimando alla fattura se esiste; il riepilogo conta le proposte escluse per motivo. Demo con
>    questo caso, rese anonime.
> 6. **Prove**: tutte le grafie, numeri attaccati, elenchi, intervalli, anno, codici lunghi e date che non devono
>    contare; il caso del 4/9 ricostruito con dati inventati (citata la 38 chiusa, aperta la 42 dello stesso importo ⇒
>    nessuna proposta); un movimento senza citazioni resta come prima; prova su PostgreSQL reale e interfaccia.
>
> Nessun modello: la lettura del testo è codice puro e ripetibile.

## Scaletta

- **0:00–1:30** · Il problema: Fatture in Cloud dice «pagata», ma dov'è il movimento?
- **1:30–3:30** · L'abbinamento: rate, movimenti, importi assegnati, verso, valuta.
- **3:30–5:30** · Le proposte del codice e il punteggio che serve solo a ordinare.
- **5:30–7:30** · Che cosa non torna: le quattro situazioni delle rate e dei movimenti.
- **7:30–9:30** · Nel browser: conferma, scarto, abbinamento parziale, annullamento.
- **9:30–10:00** · Prossima puntata: scrivere in Fatture in Cloud i pagamenti trovati, con il consenso.

## Testo completo

In Fatture in Cloud quasi tutte le rate risultano pagate. Ma «pagata» è una dichiarazione: la prova è il movimento in
banca o in PayPal. Oggi colleghiamo le due cose.

Un abbinamento lega uno o più movimenti a una o più rate e dice quanto di ogni movimento va a ogni rata. Così un bonifico
che paga tre fatture dello stesso cliente è un abbinamento solo, e un pagamento in due tranche anche. Il codice controlla
il verso, gli importi e che un giroconto non diventi un pagamento. Le spese in dollari pagate con PayPal si confrontano
con l'importo d'origine.

Le proposte le calcola il codice: stesso importo, poi un punteggio che serve solo a metterle in ordine, con la data, il
nome della controparte e il numero della fattura nella causale. Nessuna proposta diventa un abbinamento da sola: conferma
il proprietario.

Alla fine la pagina dice che cosa non torna: le rate pagate in Fatture in Cloud senza un movimento, i movimenti senza
fattura e le rate già pagate in banca ma ancora aperte in Fatture in Cloud. Queste ultime, nella prossima puntata,
diventeranno scritture verso Fatture in Cloud, con il consenso del proprietario.
