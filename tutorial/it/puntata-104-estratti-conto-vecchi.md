# Puntata 104 — E se avesse già pagato?

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le pagine dicono fino a che giorno arrivano i movimenti della banca, e un sollecito non si prepara più per
una rata che risulta già pagata in banca.

## Prompt ottimizzati

### Prompt 1 — Fino a che giorno si vede la banca

Origine: stato osservato nel database il 21/12/2026 (movimenti di Intesa fermi al 5 novembre e di PayPal al 17; quattro delle cinque
rate da incassare scadono dopo il 5 novembre); lettura del codice dei solleciti, che non guarda gli abbinamenti confermati; baseline,
sezione 36; scelta del proprietario del 21/12/2026, «Estratti conto vecchi».

> I solleciti sono quasi pronti a partire, ma il programma vede la banca solo fino al 5 novembre. Se un cliente ha pagato dopo, non
> può saperlo. E una rata già abbinata a un movimento della banca si può ancora sollecitare, se in Fatture in Cloud è aperta.
>
> 1. **Fino a quando si vede**: per ogni conto attivo si dice l'ultimo giorno coperto dagli estratti caricati. Oltre trenta giorni
>    (valore proposto) l'estratto è vecchio.
> 2. **Dove serve**: solleciti, bilancio, riconciliazione e banca lo dicono in cima; la Home lo ricorda tra le cose da guardare. Un
>    avviso, mai un blocco.
> 3. **Nei solleciti, cliente per cliente**: si dice se la banca copre il giorno della scadenza. Se no, un pagamento non si può
>    vedere, e la conferma lo ripete.
> 4. **Già pagata in banca**: una rata con un abbinamento confermato, anche parziale, non si sollecita e non entra nel totale. Vale
>    alla preparazione e di nuovo prima dell'invio. Se c'è un'entrata che potrebbe pagarla, si dice.
> 5. Nessuna scrittura su Fatture in Cloud, nessun avviso Telegram in più, nessun modello.

## Scaletta

- **0:00 – 1:30** Il sollecito a chi ha già pagato.
- **1:30 – 3:00** Una rata pagata in banca, aperta in contabilità.
- **3:00 – 5:00** Fino a che giorno vedo?
- **5:00 – 7:00** Una scadenza, più conti, e il buco in mezzo.
- **7:00 – 8:30** Avvisare senza accusare.
- **8:30 – 10:00** Quello che nessun programma può sapere.

## Testo completo

I solleciti sono quasi pronti. Ho gli indirizzi, ho il testo. Mi manca una cosa sola, la più banale: essere sicuro che quei soldi non
mi siano già arrivati.

Perché c'è una figura peggiore di non chiedere i soldi. È chiederli a uno che ti ha già pagato.

Allora ho guardato che cosa sa il programma della mia banca. Sa quello che gli do io: scarico l'estratto conto e lo carico. L'ultimo
di Intesa si ferma al cinque novembre. Oggi è il ventuno dicembre. Delle cinque fatture che aspetto, quattro scadono dopo il cinque
novembre. Quindi per quattro fatture su cinque il programma non sa niente. E non me lo diceva.

Poi, leggendo il codice, ho trovato di peggio. Mettiamo che il bonifico sia arrivato e che io l'abbia collegato alla fattura, qui
dentro. L'ho confermato io, con il mio clic. Però in Fatture in Cloud non l'ho ancora segnato, e lì la fattura risulta aperta. Bene:
il programma mi lasciava sollecitare lo stesso quel cliente. Due parti dello stesso programma, e una non parlava con l'altra.

Quella è la prima cosa che ho sistemato. Se una rata è collegata a un movimento della banca, anche solo in parte, non si sollecita. E
il controllo si fa più volte. Quando preparo l'elenco. Quando preparo l'email. E un attimo prima di spedirla, perché tra quando dico
sì e quando parte può passare un'ora, e in quell'ora posso aver collegato il bonifico. In quel caso l'email si ferma, e il mio
consenso non viene consumato.

La seconda cosa: dirmi fino a che giorno vedo. Per ogni conto, l'ultimo giorno coperto. Se sono passati più di trenta giorni, le
pagine lo scrivono in cima, e la pagina iniziale me lo ricorda.

Sembra facile, ma c'è un caso interessante. Io ho due conti: la banca e PayPal. Un cliente può pagare sull'uno o sull'altro. Se la
banca la vedo fino a oggi e PayPal fino a metà novembre, fino a quando vedo? Fino a metà novembre. Conta quello che vedo meno.

E poi i buchi. Ho l'estratto di ottobre e quello di dicembre, novembre me lo sono dimenticato. L'ultimo giorno che vedo è dicembre,
tutto bene? No. Se la fattura scadeva a novembre, il pagamento può essere proprio lì. Così il programma parte dal giorno della
scadenza e va avanti finché non trova un buco. E lì si ferma.

Proprio per questo, quando mi chiede un estratto nuovo, mi dice anche da che giorno scaricarlo: dall'ultimo che ha già, compreso. I
movimenti doppi li riconosce e non li conta due volte.

Le parole, qui, contano. Il programma non scrive mai «il cliente non ha pagato». Non può saperlo. Scrive: «la banca si vede fino al
cinque novembre, un pagamento dopo quel giorno non compare». E se vede un'entrata che assomiglia a quella fattura, non dice «ha
pagato». Dice «c'è un'entrata che potrebbe pagarla», e mi porta a guardarla.

Non blocca niente. Posso sollecitare lo stesso, se so quello che faccio. Però prima della conferma me lo ripete, con i nomi.

E resta una cosa che nessun programma può sapere: se il cliente mi ha telefonato ieri per dirmi che paga venerdì. Per quello c'è il
mio sì, uno per ogni email. Ed è il motivo per cui quel sì, finché dipende da me, non lo tolgo.
