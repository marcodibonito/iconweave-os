# Puntata 83 — Il primo verbale, guidato

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario ha una guida che lo porta a firmare il suo primo verbale di un gate. La guida dice
quale gate affrontare per primo e perché, che cosa manca oggi per ogni evidenza, come rimediare con i rimandi alle pagine
giuste, come verificare ciò che deve attestare (quali prove, quali comandi, quali rapporti) e che cosa comporta ciascuna
decisione possibile. La decisione resta sua: la guida non la propone e non precompila nulla.

## Prompt ottimizzati

### Prompt 1 — La guida al verbale

Origine: baseline, sezioni 27, 28 e 29 (gate, checklist e verbale di decisione); regole 9 e 11; scelta del proprietario
dell'11/12/2026, «Primo verbale guidato», perché senza verbali nessuna delega si può concedere.

> I verbali G1–G5 esistono dalla puntata 54, ma nessuno è stato firmato. La scheda di ogni gate elenca le evidenze; manca
> il percorso che spiega che cosa fare.
>
> 1. **Da dove partire**: una pagina `/impostazioni/gate/guida` che mostra per ogni gate quante evidenze del sistema sono
>    soddisfatte, quante no e quante attestazioni servono, e spiega l'ordine della baseline (G1 prima, poi G2…). Nessun
>    gate è «consigliato» dal codice per pronto o non pronto: si mostra lo stato e l'ordine.
> 2. **Per ogni evidenza del sistema non soddisfatta o non valutabile**: che cosa vuol dire, che cosa fare per cambiarla
>    (per esempio dare un giudizio a un rapporto, chiudere a mano un'azione incerta, fare una prova di ripristino) con il
>    rimando alla pagina giusta e, dove serve, il filtro. Un catalogo dei rimedi per codice e motivo, con una prova che
>    fallisce se un codice o un motivo resta senza rimedio.
> 3. **Per ogni attestazione**: come verificarla, cioè quali prove automatiche la coprono (nome del file e della prova,
>    controllati da una prova che fallisce se spariscono), quali comandi lanciare (`pnpm test:db`, `pnpm load:test`,
>    `pnpm security:test`) e quali rapporti citare. Dove un'attestazione non si può dare oggi (per esempio la modifica di
>    codice accettata e la revisione indipendente di G2, senza il Coding Agent: D01) la guida lo dice.
> 4. **Le decisioni possibili**: Go, Go limitato, No-Go, con che cosa comporta ciascuna (deleghe, revisione, condizioni
>    per ripresentarsi) e che cosa il sistema chiederà di confermare. Nessuna parola di verdetto, nessuna decisione proposta.
> 5. **Il passaggio al modulo**: la guida porta al modulo del verbale del gate scelto, senza precompilare la decisione. Le
>    note che il proprietario scrive nella guida per le attestazioni possono passare al modulo solo se le ha scritte lui.
>
> Nessuna migrazione se non serve; se l'API non dà già ciò che serve, si aggiunge una lettura. Demo in `/anteprima-stile`.

## Scaletta

- **0:00 – 1:30** Cinque gate, nessun verbale: perché senza un verbale nessuna delega si accende.
- **1:30 – 3:00** Da dove partire: l'ordine della baseline, e una guida che non sceglie al posto tuo.
- **3:00 – 5:00** Che cosa manca e che cosa fare: un rimedio per ogni evidenza e ogni motivo.
- **5:00 – 7:00** Le attestazioni: quali prove le coprono, e una prova che controlla che esistano.
- **7:00 – 8:30** G2 oggi: due voci che non si possono attestare, e che cosa comporta.
- **8:30 – 10:00** Dal foglio al modulo: le note passano solo con due clic, la decisione mai.

## Testo completo

Da settimane Iconweave OS raccoglie evidenze per i cinque gate della baseline. Prove automatiche, consensi consumati,
costi attribuiti, prove di ripristino. Ma nessun verbale è stato ancora firmato, e senza un verbale nessuna delega al CEO
si può accendere. Il motivo è semplice: la scheda di ogni gate dice che cosa manca, ma non dice che cosa fare.

Oggi aggiungiamo una guida. Si apre da Impostazioni, sotto Gate. In cima dice subito che cosa non fa: non decide, non
propone una decisione, non compila il verbale.

La prima parte si chiama «Da dove partire». La baseline mette i gate in fila: prima G1, le fondamenta, poi G2,
l'operatività, e così via. La guida mostra lo stato di tutti e cinque nello stesso ordine. Non ne indica nessuno come
pronto: quale gate affrontare e quando lo sceglie il proprietario.

Poi, per ogni gate, una scheda. Per ogni evidenza che oggi non c'è, la guida dice che cosa vuol dire e che cosa fare.
Nessun rapporto accettato? Apri quelli non giudicati e dai il giudizio che pensi davvero, perché un giudizio dato solo per
far comparire il dato non è una prova. Ogni consiglio ha il collegamento alla pagina giusta, già filtrata. E una prova
controlla che ogni evidenza e ogni motivo abbiano il loro rimedio, e che ogni collegamento porti a una pagina che esiste.

Poi le attestazioni, cioè le cose che il proprietario dichiara di persona. Qui la guida dice come verificarle: quali prove
automatiche le coprono, con il file e il titolo esatti, quali comandi lanciare, quali rapporti citare. Trenta prove
citate. Se domani una di quelle prove cambia nome o sparisce, una prova della guida fallisce: la guida non può rimandare a
qualcosa che non c'è più.

C'è un caso onesto da dire. Il gate G2 chiede due attestazioni sul Coding Agent: una modifica di codice accettata e una
revisione indipendente. Il Coding Agent oggi non esiste, perché la decisione D01 è ancora aperta. La guida lo scrive
chiaramente: quelle due voci oggi non si possono attestare. Le decisioni che lo registrano sono un Go con perimetro
limitato o un No-Go. Quale delle due, lo sceglie il proprietario.

L'ultimo passo è il modulo del verbale, che resta quello di sempre. Mentre legge la guida, il proprietario può scrivere
delle note sulle attestazioni. Le note passano al modulo solo con due clic espliciti, restano nella scheda del browser e
non vanno mai nell'indirizzo né sul server. Entrano solo nei campi vuoti. Nessuna casella «Attesto» viene spuntata, e la
decisione non è mai precompilata. Il verbale lo firma il proprietario, con le sue parole.
