# Puntata 103 — Due indirizzi, un clic

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il programma dice quali clienti e fornitori sono senza email e perché, e quando in Fatture in Cloud ci sono
più indirizzi il proprietario ne sceglie uno con un clic.

## Prompt ottimizzati

### Prompt 1 — Scegliere tra gli indirizzi trovati

Origine: stato osservato nel database il 21/12/2026 dopo la prima lettura vera della rubrica (21 email riempite; 5 anagrafiche con
più indirizzi e 2 con la sola PEC, solo contate; senza email i due clienti con lo scaduto più alto, 9.760,00 € e 6.832,00 €);
puntata 102; scelta del proprietario del 21/12/2026, «Scegli l'indirizzo».

> L'importazione dice «cinque anagrafiche hanno più indirizzi», ma non dice quali. Per saperlo bisogna aprire Fatture in Cloud e
> cercare a mano. E i due clienti che devono di più sono ancora senza indirizzo.
>
> 1. **Ricordare il motivo**: per ogni cliente e fornitore si salva com'era il campo email all'ultima lettura: più indirizzi, testo
>    non valido, solo la PEC, vuoto. Con più indirizzi si salvano quelli validi. La PEC non si salva.
> 2. **Un clic**: dove l'email manca, la scheda mostra gli indirizzi trovati e il proprietario ne sceglie uno. Il programma non ne
>    consiglia nessuno. Si può scegliere solo tra quelli trovati, e solo se nel frattempo il campo è rimasto vuoto.
> 3. **L'elenco**: clienti e fornitori si filtrano per «senza email», con il motivo accanto al nome.
> 4. **Dai solleciti**: i clienti con rate scadute e senza indirizzo compaiono con il motivo, e la scelta si fa lì.
> 5. Lo stesso indirizzo scritto due volte non è una scelta: vale come uno solo.
> 6. Nessun invio, nessuna scrittura su Fatture in Cloud, nessun indirizzo nei registri o ai modelli.

## Scaletta

- **0:00 – 1:30** Ventuno indirizzi arrivati, e i due che servivano no.
- **1:30 – 3:00** Un conteggio non è un'informazione.
- **3:00 – 5:00** Perché il programma non sceglie per me.
- **5:00 – 6:30** Un clic, e tutto quello che c'è dietro.
- **6:30 – 8:00** Due volte lo stesso, e un indirizzo tagliato a metà.
- **8:00 – 10:00** Il motivo accanto al nome.

## Testo completo

Nella puntata scorsa il programma ha letto la rubrica di Fatture in Cloud. Ventuno indirizzi email riempiti in cinque secondi. Ero
contento. Poi ho guardato chi mi deve dei soldi. Quattro clienti. Due adesso hanno l'indirizzo: insieme fanno tremiladuecento euro.
Gli altri due no. E quei due fanno sedicimilacinquecento.

L'importazione mi aveva lasciato un avviso. Diceva: cinque anagrafiche restano senza email, perché ci sono più indirizzi nello stesso
campo. Vero. Ma quali cinque? Non lo diceva. Dovevo aprire l'altro programma e cercarle a mano, una per una.

È un errore che faccio spesso quando scrivo software. Il programma sa una cosa, me la riassume in un numero, e butta via il resto. Un
numero mi dice che c'è un problema. Un nome mi dice dove andare.

Quindi, prima cosa: ricordare. Per ogni cliente il programma adesso salva com'era il campo quando l'ha letto. Più indirizzi. Un testo
sbagliato. Solo la PEC. Oppure vuoto. E se gli indirizzi sono più di uno, tiene quelli validi.

Poi me li mostra, e io ne scelgo uno. Ogni indirizzo ha il suo pulsante.

Potevo farlo scegliere al programma. Prendi il primo, no? O quello che comincia con «amministrazione». Ma il primo è il primo perché
qualcuno lo ha scritto per primo, magari tre anni fa. Quel sollecito dice quanto mi deve un'azienda. Se arriva alla persona
sbagliata, ho raccontato i conti di un cliente a chi non doveva saperli. Così il programma mostra e non consiglia. C'è scritto
proprio: non ne consiglia nessuno.

Dietro quel clic ci sono due controlli. Il primo: l'indirizzo deve essere uno di quelli trovati. Il pulsante non è una porta per
scrivere qualunque cosa. Il secondo: il campo deve essere ancora vuoto. Magari ho due finestre aperte, e nell'altra l'ho già scritto a
mano. In quel caso vince quello scritto a mano, e il programma me lo dice.

I casi strani, come sempre, sono i più divertenti. Se nel campo c'è lo stesso indirizzo due volte, una maiuscolo e una minuscolo, non
è una scelta: è uno solo, e si riempie da sé. Se ce n'è uno buono e accanto un pezzo di testo, il programma non fa finta di niente.
Me lo mostra e dice: usalo solo se è quello giusto.

E poi ne è uscito uno che non avevo previsto. Il programma legge al massimo mille caratteri di quel campo. Se il taglio cade in mezzo
a un indirizzo, ne resta metà. E la metà di un indirizzo a volte sembra un indirizzo intero: «punto it» invece di «punto italia».
Adesso il pezzo tagliato si butta.

La scelta posso farla in due posti. Nella scheda del cliente, e nella pagina dei solleciti. Lì vedo il nome, quanto mi deve, perché
manca l'indirizzo e i pulsanti. Scelgo, e il cliente entra nell'elenco di quelli a cui posso scrivere.

E negli elenchi c'è un filtro nuovo: «senza email». Con il motivo sotto il nome. È lo stesso avviso di ieri, solo che ieri diceva
cinque, e oggi dice chi.

Non è partita nessuna email, e niente è cambiato in Fatture in Cloud. Se lì il campo ha due indirizzi, ne ha ancora due. Ho soltanto
deciso a chi scrivere io.
