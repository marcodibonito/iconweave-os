# Puntata 102 — Diciannovemila euro e nessun indirizzo

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'importazione da Fatture in Cloud porta anche gli indirizzi email di clienti e fornitori, così i
solleciti si possono preparare, sempre con il consenso del proprietario.

## Prompt ottimizzati

### Prompt 1 — Indirizzi di clienti e fornitori da Fatture in Cloud

Origine: stato osservato nel database il 21/12/2026 (cinque fatture emesse scadute e non incassate per 19.794,50 €, nessun
indirizzo per quei clienti; senza email 29 clienti su 30 e 23 fornitori su 23); baseline, sezioni 13 e 22; scelta del
proprietario del 21/12/2026, «Email dei clienti da FIC».

> I solleciti sono pronti da settimane e non ne è mai partito uno: in anagrafica gli indirizzi mancano quasi tutti. Fatture in
> Cloud può averli, ma l'importazione legge solo i documenti, che non li portano.
>
> 1. **Leggere l'anagrafica**: dopo i documenti, l'importazione legge clienti e fornitori di Fatture in Cloud, in sola lettura,
>    dal Tool Gateway, con due operazioni e due permessi nuovi. Si chiedono solo identificativo, email e PEC.
> 2. **Riempire solo il vuoto**: si aggancia per identificativo di Fatture in Cloud, mai per nome. Un indirizzo scritto dal
>    proprietario non cambia mai; uno che il proprietario ha tolto non torna da solo. Nessun cliente nuovo nasce da qui.
> 3. **Niente indovinelli**: un indirizzo non valido o più indirizzi nello stesso campo non si usano. La PEC non si usa mai per
>    scrivere: si dice soltanto che c'è solo quella. I casi si contano, senza scrivere gli indirizzi nei registri.
> 4. **Se il permesso manca** le fatture si importano lo stesso, e un avviso dice che cosa concedere.
> 5. **Si vede da dove viene**: la scheda dice «da Fatture in Cloud», e se i due indirizzi sono diversi lo dice. La pagina dei
>    solleciti dice a quanti clienti manca l'indirizzo e che cosa fare.
> 6. Nessun invio, nessuna scrittura su Fatture in Cloud, nessun indirizzo ai modelli.

## Scaletta

- **0:00 – 1:30** Diciannovemila euro da incassare, zero solleciti.
- **1:30 – 3:00** Una funzione perfetta a cui mancava una colonna.
- **3:00 – 5:00** Riempire solo il vuoto.
- **5:00 – 6:30** L'indirizzo che ho tolto non deve tornare.
- **6:30 – 8:00** La PEC, i due indirizzi, e niente indovinelli.
- **8:00 – 10:00** Permessi piccoli, e che cosa non so ancora.

## Testo completo

Ho cinque fatture scadute. In tutto fanno diciannovemilasettecentonovantaquattro euro e cinquanta. E ho un programma che sa
preparare i solleciti: calcola quanto manca, scrive il testo, me lo fa approvare e lo spedisce. Funziona da settimane. Solleciti
partiti: zero.

Pensavo di essere io il pigro. Poi ho guardato nel database. Di quei clienti, quanti hanno un indirizzo email in anagrafica? Nessuno.
Su trenta clienti, ne manca a ventinove. Sui fornitori, a tutti e ventitré.

Il programma li aveva creati leggendo le fatture. E una fattura dice il nome, la partita IVA, l'importo. L'email no. Io avevo
costruito il postino, la busta e il francobollo. Mancava l'indirizzo sulla busta.

Ora, Fatture in Cloud ha anche una rubrica. Quindi, dopo le fatture, l'importazione legge anche quella. E chiede tre cose sole:
l'identificativo, l'email e se c'è una PEC. Non il telefono, non l'IBAN, non le note. Quello che non chiedo non lo devo proteggere.

La parte interessante è decidere quando scrivere. La regola è: solo se il campo è vuoto. Se l'indirizzo l'ho scritto io, vince il mio,
sempre. Se in Fatture in Cloud ce n'è uno diverso, la scheda me lo fa vedere e basta.

Ma c'è un caso cattivo. Metti che un indirizzo sia sbagliato, e io lo cancello. Il campo adesso è vuoto. Domattina alle sei
l'importazione lo trova vuoto, e lo riempie. Con lo stesso indirizzo sbagliato. Lo cancello di nuovo, e il giorno dopo ritorna.

Per questo il programma ricorda l'ultimo indirizzo che ha letto. Se è lo stesso di prima e il campo è vuoto, vuol dire che l'ho tolto
io, e lo lascia vuoto. Se in Fatture in Cloud ne compare uno nuovo, allora sì, lo scrive.

Poi, niente indovinelli. Se nel campo ci sono due indirizzi, quale prendo? Il primo? E se il primo è del commercialista? Non ne
prendo nessuno, e dico: qui ce ne sono due, scegli tu. Se c'è solo la PEC, non la uso. La PEC ha un valore legale, un promemoria
gentile no. E se il testo non è un indirizzo, lo dico e passo oltre.

Il programma conta questi casi, ma nei registri non scrive gli indirizzi. Sono dati di persone. Una prova mette degli indirizzi
finti riconoscibili, fa girare tutto, e poi li cerca negli avvisi, nei registri e nella storia. Non ci devono essere.

C'è anche un effetto in più, che mi piace. La mattina il programma legge la posta e cerca possibili clienti nuovi. Adesso che conosce
gli indirizzi dei clienti, una email di un cliente vecchio non la scambia più per un contatto nuovo.

Il permesso è nuovo e lo devo dare io. Senza, le fatture arrivano lo stesso, e un avviso mi dice che cosa manca. Leggere la rubrica
non deve mai mettere a rischio la contabilità.

E adesso quello che non so. Non so se quegli indirizzi in Fatture in Cloud ci sono. Magari anche lì il campo è vuoto, perché le
fatture le ho sempre mandate a mano. Allora il programma me lo dirà, cliente per cliente, e li scriverò io. Cinque indirizzi, due
minuti. Ma almeno saprò che erano quei due minuti a separarmi da diciannovemila euro.

E nessun sollecito parte da solo. Per ognuno leggo il testo, guardo a chi va, e dico sì.
