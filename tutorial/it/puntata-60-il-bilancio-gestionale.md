# Puntata 60 — Il bilancio gestionale

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario apre `/bilancio`, sceglie l'anno e vede:

- il conto economico per competenza e quello per cassa, mese per mese;
- il confronto con l'anno prima;
- i saldi dei conti a fine mese;
- i crediti e i debiti aperti.

Ogni numero porta all'elenco che lo forma, e tutto si scarica in un file CSV per il commercialista. Non è il bilancio
civilistico: lo dice la pagina, e lo dice il file. È l'ultimo passo del blocco banca, spese e riconciliazione.

## Prompt ottimizzati

### Prompt 1 — Competenza, cassa, saldi, crediti e debiti, con il file

Origine: decisione del proprietario del 23/11/2026 in `docs/DECISIONI.md`, sezione «Banca, spese, riconciliazione e
bilancio gestionale». Il bilancio gestionale comprende il conto economico per competenza e per cassa, i saldi dei conti
e i crediti e debiti aperti, per mese e per anno; non è il bilancio civilistico, che resta del commercialista.

Scelte del proprietario del 27/11/2026:

- **IVA delle spese senza IVA separata.** Le comuni spese e commissioni bancarie sono esenti (art. 10, comma 1, n. 1,
  D.P.R. 633/1972); per il resto vale il 22%.
- **Cassa dai movimenti** di banca e PayPal.
- **Vista**: anno con dodici mesi, più un file da scaricare.

> Il proprietario vuole il bilancio gestionale dell'anno: per mese e in totale, per competenza e per cassa, con i saldi
> e i crediti e debiti aperti. Lo vuole leggibile in una pagina e scaricabile in CSV per il commercialista.
>
> Tutto è calcolato alla lettura dal codice e mai salvato (regola 1); nessun modello vede questi dati. Gli importi sono
> in centesimi esatti con arrotondamento half-up, e solo in euro: le altre valute sono contate a parte e mai convertite.
> Le regole stanno in `packages/core`, pure; le letture in `packages/database`, in una transazione
> `repeatable read, read only`; gli schemi in `packages/contracts/src/management-accounts.ts`.
>
> 1. **Aliquota presunta delle spese per categoria.**
>    - Il proprietario indica per una categoria delle spese l'aliquota presunta: 22, 10, 5, 4 o 0, come `VAT_RATES`.
>      Senza indicazione vale il 22%, valore proposto e detto «presunto».
>    - Le commissioni `fee` di PayPal valgono 0% per natura, senza indicazione e senza leggere il testo.
>    - Tabella nuova in sola aggiunta, a versioni per azienda e categoria: aliquota, motivo facoltativo, autore, ora.
>      Vale l'ultima. Nessuna cancellazione, nessun audit.
>    - La regola pura `presumedNet(gross, ratePercent)` dà l'imponibile presunto lordo ÷ (1 + aliquota), in centesimi
>      half-up. L'IVA presunta è la differenza.
>    - Si applica solo alle spese di banca, a quelle a mano e alle commissioni. Le fatture ricevute hanno imponibile e IVA
>      veri, come arrivano.
> 2. **Conto economico per competenza**, per mese della data del documento o della spesa:
>    - **ricavi**: l'imponibile delle fatture emesse, con le note di credito emesse sottratte;
>    - **costi**: l'imponibile delle fatture ricevute, con le note di credito ricevute sottratte, più l'imponibile
>      presunto delle spese classificate, di quelle a mano e delle commissioni;
>    - documenti stornati e non più presenti esclusi e contati a parte, come nelle spese;
>    - **risultato** = ricavi − costi; **margine %** con una cifra half-up, null su ricavi zero o negativi;
>    - costi divisi per categoria. «Da classificare» sono le fatture ricevute senza categoria; le uscite ancora da
>      classificare non entrano nei costi, si contano a parte e si dicono.
>    - Ogni valore presunto si dice tale, con il conteggio delle righe presunte.
> 3. **Conto economico per cassa**, dai movimenti di banca e PayPal per mese della data contabile, giroconti confermati
>    esclusi. Entrate e uscite sono divise per origine:
>    - incassi abbinati a fatture emesse;
>    - altre entrate;
>    - pagamenti abbinati a fatture ricevute;
>    - spese classificate e spese a mano col movimento, per categoria;
>    - commissioni;
>    - «non è una spesa», per motivo;
>    - da classificare.
>
>    Un movimento abbinato solo in parte conta per la parte abbinata nella sua origine, e per il resto in «altre
>    entrate» o «da classificare». Il saldo netto del mese = entrate − uscite.
>
>    **Copertura**: per conto e per mese si dice se il periodo è coperto da un estratto caricato. Un mese scoperto è
>    detto in parole e non si spaccia per zero.
> 4. **Saldi dei conti a fine mese**, per conto e in totale.
>    - Il saldo a una data si ricava da un caricamento con i saldi che copre quella data: saldo finale del caricamento
>      meno i movimenti successivi fino alla fine del suo periodo.
>    - Senza un caricamento che copra la data il saldo vale null, con il motivo.
>    - Il totale si dà solo se tutti i conti hanno il saldo, altrimenti si dice quali mancano.
> 5. **Crediti e debiti aperti**, oggi nel fuso Europe/Rome: residuo delle rate aperte delle fatture emesse e ricevute
>    (vista `invoice_balances`, stornate escluse), con la parte scaduta (il giorno della scadenza non è scaduto) e il
>    conteggio dei documenti.
> 6. **Confronto con l'anno prima**: gli stessi totali dell'anno precedente, con la variazione e la quota (null sulla base
>    zero o negativa).
> 7. **API** (sotto `OwnerSessionGuard`, azienda dalla sessione):
>    - `GET /management-accounts?year=AAAA` (anni 2000–2099, altrimenti 400 con `field`; predefinito l'anno in corso a
>      Roma);
>    - `GET /management-accounts/export.csv?year=AAAA`: separatore `;`, decimali con la virgola, UTF-8 con BOM, intestazione
>      con azienda, anno, ora di generazione e la frase «Bilancio gestionale, non civilistico»; una riga per voce e una
>      colonna per mese più il totale. Nessuna cella inizia con `=`, `+`, `-` o `@`: i testi si proteggono con l'apice,
>      gli importi negativi sono numeri. Nessun nome di controparte né IBAN nel file;
>    - `GET|PUT /expenses/categories/{id}/vat-rate` (`expectedVersion`, 409 sul conflitto, 422 con `field`).
> 8. **Interfaccia.**
>    - Voce «Bilancio» nel gruppo Amministrazione e pagina `/bilancio?anno=AAAA` con l'anno prima e dopo.
>    - Sezioni: competenza, cassa, saldi a fine mese, crediti e debiti aperti, confronto, «Come leggere questi numeri».
>    - Tabelle con una colonna per mese e il totale, in `.ui-card-table` (forma a schede sul telefono); importi negativi
>      in rosso col meno.
>    - Ogni numero porta all'elenco che lo forma: `/fatture`, `/spese` con mese e categoria, `/banca/movimenti` con il
>      periodo.
>    - «Scarica il CSV» con una route di solo inoltro (solo GET, cookie inoltrato, nessuna cache, nessuna logica), come le
>      route del PDF dell'offerta.
>    - Aliquota presunta modificabile per categoria in `/spese/categorie`, con conferma.
>    - Demo in `/anteprima-stile`, provate anche a 375 px.
> 9. **Prove**: la regola dello scorporo; competenza e cassa sugli stessi dati senza doppioni (abbinamento parziale,
>    giroconto, spesa a mano col movimento); copertura e saldi; il CSV (BOM, separatore, protezione delle formule);
>    altra azienda ⇒ 404.

### Prompt 2 — Le sezioni del bilancio comprimibili

Origine: richiesta del proprietario del 27/11/2026, «anche nel bilancio inserisci il collapsable». È la stessa scheda
comprimibile già usata in `/rapporti` (puntata 51, `CollapsibleCard`) e nei pareri sull'iniziativa (puntata 53).

> In `/bilancio` le sei sezioni diventano schede comprimibili con `CollapsibleCard`: competenza, cassa, saldi a fine
> mese, crediti e debiti aperti, confronto con l'anno prima, «Come leggere questi numeri».
>
> 1. All'apertura le schede sono chiuse. Nella riga chiusa ci sono il titolo e lo stato in breve, presi dai numeri
>    dell'API senza ricalcolarli:
>    - competenza: il risultato dell'anno;
>    - cassa: il saldo netto, con «estratti incompleti» se un mese è scoperto;
>    - saldi: il totale dei conti all'ultimo mese chiuso, oppure quali conti mancano;
>    - crediti e debiti: il residuo aperto e lo scaduto;
>    - confronto: la variazione del risultato;
>    - «Come leggere questi numeri»: nessuno stato.
> 2. Un'ancora dell'indirizzo che punta dentro una scheda la apre, come in `/rapporti`. Gli avvisi che non si possono
>    perdere restano fuori dalle schede, sempre visibili:
>    - l'avvertenza «non civilistico»;
>    - l'anno con i rimandi;
>    - «Scarica il CSV».
> 3. Anche le demo di `/anteprima-stile` usano le schede. Prove:
>    - lo stato in breve di ogni sezione;
>    - il fatto che le schede sono chiuse all'apertura;
>    - l'avvertenza fuori dalle schede;
>    - la pagina provata anche a 375 px.

## Scaletta

- **0:00 – 1:00** Che cosa è e che cosa non è: un bilancio gestionale, non quello del commercialista.
- **1:00 – 2:30** L'IVA delle spese senza fattura: commissioni bancarie esenti, il resto al 22%, un'aliquota presunta per
  categoria decisa dal proprietario.
- **2:30 – 4:00** La competenza: ricavi e costi all'imponibile, per mese, con le spese presunte dette tali.
- **4:00 – 5:30** La cassa: il denaro vero dei movimenti, diviso per origine, con l'abbinamento parziale.
- **5:30 – 6:30** La copertura: un mese senza estratto non è un mese a zero.
- **6:30 – 7:30** I saldi a fine mese ricavati dagli estratti, crediti e debiti aperti, il confronto con l'anno prima.
- **7:30 – 8:30** Il CSV per il commercialista: separatore, virgola, BOM e la protezione contro le formule.
- **8:30 – 10:00** Le prove, la demo a 375 px e la fine del blocco banca.

## Testo completo

Con questa puntata chiudiamo il blocco che abbiamo aperto con gli estratti conto: banca, PayPal, giroconti,
riconciliazione, scrittura su Fatture in Cloud, spese. Manca il quadro d'insieme, il bilancio gestionale. Prima di
tutto diciamo che cosa non è: non è il bilancio civilistico, quello resta del commercialista. Lo dice la pagina, e lo
dice anche il file che scarichiamo. È lo strumento con cui il proprietario guarda come va l'azienda, mese per mese.

Il primo problema è l'IVA. Le fatture ricevute hanno imponibile e IVA separati, ma una spesa pagata in banca senza
fattura no: c'è solo il lordo. Il proprietario ha dato la regola: le spese e le commissioni bancarie sono esenti, il resto
paga il 22%. Non la applichiamo leggendo il testo del movimento, che sbaglierebbe: ogni categoria delle spese ha
un'aliquota presunta, decisa da lui e salvata a versioni, e finché non la indica vale il 22%. Le commissioni che PayPal
separa dal pagamento sono commissioni per natura, quindi zero. Lo scorporo è una regola pura: lordo diviso uno più
l'aliquota, al centesimo. E ogni numero che ne esce è detto «presunto».

La competenza guarda la data del documento: ricavi dalle fatture emesse, costi dalle ricevute e dalle spese, tutti
all'imponibile, note di credito sottratte, documenti stornati fuori. Il risultato è la differenza, il margine la sua
quota sui ricavi. Le uscite che il proprietario non ha ancora classificato non entrano nei costi: la pagina le conta e
lo dice, invece di indovinare.

La cassa invece guarda il denaro vero: i movimenti di banca e PayPal, giroconti esclusi, divisi per origine. Incassi
abbinati alle fatture, altre entrate, pagamenti abbinati, spese per categoria, commissioni, non spese, da classificare.
Un bonifico abbinato in parte conta la parte abbinata nella sua origine e il resto tra le altre entrate o le uscite da
classificare. Lo stesso euro non compare due volte: riusiamo le regole delle spese.

C'è un rischio sottile: un mese senza estratto caricato sembra un mese a zero. Per questo per ogni conto e ogni mese
diciamo se è coperto, coperto in parte, senza estratto o non ancora arrivato. Lo stesso per i saldi a fine mese: li
ricaviamo da un estratto che copre quel giorno, partendo dal saldo finale e togliendo i movimenti successivi. Se nessun
estratto lo copre il saldo non c'è, e la pagina dice perché. Il totale dei conti compare solo se ci sono tutti.

Chiudono la pagina i crediti e i debiti aperti di oggi, con la parte scaduta, e il confronto con l'anno prima. Ogni
numero porta all'elenco che lo forma: le fatture, le spese del mese e della categoria, i movimenti del periodo.

E il file per il commercialista. Lo genera l'API, l'interfaccia lo inoltra soltanto. Punto e virgola come separatore,
virgola per i decimali, la marca BOM perché Excel legga bene le lettere accentate. E una protezione che si dimentica
spesso: una cella che comincia con uguale, più, meno o chiocciola diventa una formula quando la apri. I testi sono tra
virgolette con un apostrofo davanti, gli importi negativi restano numeri. Nel file non ci sono nomi di controparti né
IBAN.

Le prove coprono lo scorporo, la competenza e la cassa sugli stessi dati senza doppioni, la copertura e i saldi, il CSV;
le demo sono provate anche sul telefono.

Ultimo ritocco, chiesto dal proprietario: la pagina è lunga, e le sei sezioni diventano schede comprimibili come
quelle dei rapporti. Chiuse all'apertura, ognuna dice nella riga il suo numero chiave: il risultato, il saldo netto con
«estratti incompleti» se serve, il totale dei conti, crediti e debiti con lo scaduto, la variazione sull'anno prima.
L'avvertenza e il file restano sempre in vista. Con questo il blocco banca è completo.
