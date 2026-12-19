# Puntata 99 — Trecento uscite, una decisione per gruppo

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le uscite di banca e PayPal da classificare si vedono a gruppi. Il proprietario decide una volta per
gruppo, dopo aver visto quali uscite sembrano già contate altrove. Anche i giroconti si confermano in blocco.

## Prompt ottimizzati

### Prompt 1 — Uscite a gruppi

Origine: stato osservato nel database il 19/12/2026 (321 uscite da classificare, nessuna classificata; con la stessa
descrizione si riducono a una cinquantina di gruppi); baseline, sezione 36; regole 1 e 11; scelta del proprietario del
19/12/2026, «Uscite a gruppi».

> Ci sono più di trecento uscite da classificare e nessuna è stata classificata, perché guardarle una per una è un lavoro che
> non si comincia mai. Quasi tutte si ripetono.
>
> 1. **Gruppi calcolati dal codice**: due uscite stanno insieme se la controparte, o la causale quando la controparte manca, è
>    uguale dopo aver tolto maiuscole, accenti, punteggiatura e parole con cifre. Nessun modello e nessun indovinello: nomi
>    diversi restano gruppi diversi. Il gruppo si calcola alla lettura e non si salva. L'indirizzo della pagina porta
>    un'impronta, mai il nome.
> 2. **Prima di decidere, i doppioni**: per ogni uscita il codice dice se sembra un giroconto, se sembra già dentro una
>    fattura ricevuta (stesso importo, stesso fornitore, date vicine, una fattura per una sola uscita), oppure se è solo da
>    controllare (fornitore con fatture, o importo uguale senza altre prove). Sono segnali, non divieti.
> 3. **Una decisione per gruppo**: categoria o «non è una spesa» con il motivo, sulle uscite scelte. All'apertura nulla è
>    spuntato. Un pulsante sceglie solo quelle senza segnali, un altro solo quelle già in una fattura. La conferma dice quante
>    uscite scelte hanno un segnale.
> 4. **La memoria delle tue scelte**: se hai già classificato uscite dello stesso gruppo, la pagina ricorda che cosa hai
>    scelto. Lo ricorda e basta: scegli tu di nuovo.
> 5. Ogni uscita resta nella sua transazione, con le regole, gli errori e l'annullamento di oggi.

### Prompt 2 — Giroconti in blocco

Origine: stato osservato nel database il 19/12/2026 (63 coppie tra banca e PayPal proposte come giroconto, nessuna
confermata); scelta del proprietario del 19/12/2026, «Uscite a gruppi».

> Sessantatré giroconti da confermare a uno a uno bloccano anche la classificazione. Permetti di sceglierne più di uno e di
> confermarli insieme: ogni coppia nella sua transazione, esito riga per riga, una che non riesce non ferma le altre. Le coppie
> ambigue restano fuori dalla scelta in blocco. Nessuna casella spuntata all'apertura, nessuna conferma automatica.

## Scaletta

- **0:00 – 1:30** Trecentoventuno uscite e zero decisioni.
- **1:30 – 3:00** Lo stesso testo, lo stesso gruppo.
- **3:00 – 5:00** Il pericolo: contare due volte lo stesso costo.
- **5:00 – 6:30** Novanta euro in banca, centonove in fattura.
- **6:30 – 8:00** Una decisione per gruppo, e i giroconti in blocco.
- **8:00 – 9:00** La prova che fallisce solo alle 13:37.
- **9:00 – 10:00** I limiti.

## Testo completo

Ho guardato nel database che cosa avevo davvero usato. E ho trovato questo: trecentoventuno uscite di banca da classificare, e
nessuna classificata. Zero.

Non è un errore del programma. La pagina c'era e funzionava. Solo che davanti a trecento righe da guardare una per una, io non
comincio neanche.

Però quelle righe si ripetono. Sessantanove sono la stessa commissione della banca. Ventiquattro sono il costo di un bonifico. Poi
la pubblicità, i server, gli abbonamenti. Se metto insieme quelle con la stessa descrizione, i gruppi sono quarantotto.

Allora la pagina adesso mostra i gruppi. Li fa il codice, con una regola semplice: prende il testo, toglie maiuscole, accenti,
punteggiatura e le parole con i numeri, e guarda se è uguale. Tutto il testo, non solo l'inizio. Perché due bonifici cominciano
con le stesse parole, ma se il beneficiario cambia il gruppo è un altro. Nessuna intelligenza artificiale.

Fin qui è facile. Il problema è che decidere per gruppo è veloce anche quando sbagli.

Guardate i pagamenti ai server. Sono usciti dal conto, quindi sembrano spese. Ma la fattura di quel fornitore è già arrivata, e il
costo è già nel bilancio. Se dico «è una spesa», lo conto due volte. Lo stesso per i sessanta addebiti verso PayPal: non sono
spese, sono soldi che passano da un mio conto a un altro.

Quindi prima di farmi scegliere, il codice mette un segnale. «Sembra un giroconto.» «Sembra già in una fattura», e mi dice quale.
Per dirlo vuole lo stesso importo, lo stesso fornitore e date vicine. E ogni fattura spiega una sola uscita. Altrimenti un canone
uguale tutti i mesi farebbe sparire un anno di pagamenti con una fattura sola.

Provandolo sui dati veri è saltata fuori una cosa che non avevo previsto. Un abbonamento estero: dalla banca escono novanta euro,
la fattura dice centonove e ottanta. La differenza è l'IVA, che con un fornitore estero dichiaro io e non pago a lui. Il codice
guardava solo il totale e non le collegava. Adesso guarda anche l'imponibile, e lo scrive.

Il segnale dice «sembra». Non blocca niente e non decide niente. All'apertura non c'è nessuna casella spuntata. C'è un pulsante che
sceglie le uscite senza segnali, e uno che sceglie quelle già in una fattura. Poi scelgo io la categoria, o scrivo perché non è una
spesa. Se provo a chiamare spesa qualcosa che ha un segnale, la conferma me lo dice. E se quel gruppo l'ho già classificato in
passato, mi ricorda che cosa avevo scelto.

Anche i giroconti adesso si confermano insieme. Ogni coppia per conto suo: se una non va, le altre restano. Quelle dubbie, dove
un'uscita ha due possibili entrate, restano fuori e si guardano una per una.

E poi c'è la storia delle 13:37. Rilancio tutte le prove e ne fallisce una che non c'entra nulla: quella dei testi ostili.
Riprovo più tardi e passa. Il testo ostile inventa uno sconto del trentasette per cento, e un controllo deve accorgersi che quel
numero nei dati non c'è. Ma nei dati c'era l'ora. E l'ora era tredici e trentasette.

La prova l'abbiamo corretta con un numero che nessun orologio può contenere. Il controllo vero ha ancora quel buco, e l'abbiamo
scritto tra le cose da fare.

I limiti. Se una fattura non c'è in Fatture in Cloud, il codice non può segnalarla. Se il fornitore ha un nome molto diverso da
quello in banca, il segnale manca. Per questo lo sguardo finale resta il mio. Ma adesso sono quarantotto sguardi, non trecento.
