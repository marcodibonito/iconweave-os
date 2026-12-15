# Puntata 92 — Gli avvisi dei compiti su Telegram

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario non deve più aprire la dashboard per scoprire che un agente sta aspettando lui.
Quando c'è un compito da accettare, una chiusura da decidere, una domanda a cui rispondere o un battito fermo, arriva un
avviso su Telegram: una frase fissa, un numero e un link. La decisione si prende sempre nella dashboard.

## Prompt ottimizzati

### Prompt 1 — Dire che qualcuno aspetta, senza dire che cosa

Origine: scelta del proprietario del 15/12/2026 («Avvisi Telegram dei compiti», verso un'autonomia simile a Paperclip);
baseline sezioni 6 e 16; puntate 22 (notifiche), 62 (compiti e battito), 87 (conversazione), 88 (sotto-compiti) e 91
(chiusura proposta); regole 1, 3, 5, 8, 9 e 11 («Telegram notifica e basta»).

> Gli agenti lavorano da soli tra un battito e l'altro, ma quando hanno bisogno del proprietario lo scrivono solo nella
> dashboard. Aggiungi gli avvisi dei compiti alle notifiche che esistono già, con le stesse regole.
>
> 1. **Quattro avvisi**, in un gruppo nuovo «Compiti degli agenti», acceso per difetto e spegnibile:
>    - un compito proposto dal CEO che aspetta la decisione (una volta per compito);
>    - una chiusura proposta che aspetta la decisione (una volta per proposta);
>    - domande di un agente rimaste senza risposta: una volta per giro, cioè un solo avviso finché il proprietario non
>      scrive nel compito, anche se il battito produce altri aggiornamenti con altre domande;
>    - il battito di un compito fermo da almeno un'ora (proposto) per un motivo che solo il proprietario può togliere:
>      modello non assegnato, agente non attivo, tetto del compito raggiunto, nessun tetto di spesa, delega non più valida.
>      Gli altri salti non avvisano: o si sciolgono da soli, o hanno già il loro avviso.
> 2. **Una sola regola per ogni fatto**: le chiusure in attesa dalla funzione della puntata 91, le proposte dallo stato
>    del compito, i salti dalla riga del battito. La regola delle domande aperte è nuova, pura, e la usa anche la pagina
>    dei compiti con un segno e un filtro, così il link dell'avviso porta dove le domande si vedono.
> 3. **Il messaggio**: frasi fisse con il solo conteggio e un link. Mai il titolo del compito, il nome dell'agente, il
>    testo delle domande o della proposta. Più avvisi dello stesso tipo diventano una riga.
> 4. **Solo se è ancora vero**: un avviso che aspetta la fine del silenzio notturno e nel frattempo è stato deciso non
>    parte.
> 5. **Nel database**: tipi, chiavi e soggetto controllati dai vincoli; l'avviso riguarda sempre un compito, una proposta
>    o un salto della stessa azienda.
> 6. **Interfaccia**: gruppo nelle preferenze con la conferma allo spegnimento, tipi in parole nell'elenco, demo in
>    `/anteprima-stile`.
> 7. **Prove**: regole pure, vincoli, worker con il Telegram finto (una volta sola, silenzio, superati, gruppo spento,
>    altra azienda), API, interfaccia e batteria dei testi ostili (titoli e domande ostili non arrivano mai nel messaggio).

## Scaletta

- **0:00 – 1:30** Il problema: l'agente aspetta, e nessuno lo sa.
- **1:30 – 3:00** I quattro avvisi, e quelli che non ci sono.
- **3:00 – 4:30** Le domande: un avviso per giro, non uno per battito.
- **4:30 – 6:00** Il battito fermo: chi può farlo ripartire?
- **6:00 – 7:30** Il messaggio: una frase fissa, un numero, un link.
- **7:30 – 8:45** Le difese: avvisi superati, database, testi ostili.
- **8:45 – 10:00** Le pagine e le scelte da confermare.

## Testo completo

Nelle ultime puntate gli agenti hanno imparato a lavorare da soli. Ricevono un compito, il battito li sveglia, scrivono un
aggiornamento, fanno domande, propongono di chiudere. Ma c'è un momento in cui si fermano: quando tocca al proprietario.
E quel momento, fino a oggi, si vedeva solo aprendo la dashboard. Se non la aprivo per due giorni, un compito poteva
restare due giorni fermo su una domanda da dieci secondi.

Il canale per avvisarmi c'è già: è Telegram. Ha già le sue regole, e oggi le riusiamo tutte. Gli avvisi nuovi sono
quattro. Il primo: il CEO ha proposto un compito e aspetta che io lo accetti o lo rifiuti. Il secondo: un agente propone
di chiudere un compito. Il terzo: un agente ha fatto delle domande e non ha avuto risposta. Il quarto: il battito di un
compito è fermo. Stanno in un gruppo, «Compiti degli agenti», che posso spegnere.

Il difficile, con le notifiche, non è mandarle. È non mandarne troppe, perché dopo una settimana di messaggi inutili non
si guardano più. Prendiamo le domande. Il battito può svegliare un agente ogni ora, e ogni volta l'agente può ripetere
la stessa domanda. Un avviso per aggiornamento vorrebbe dire ventiquattro avvisi al giorno per una domanda sola. Allora
ragioniamo per giri. Un giro comincia con la prima domanda dopo il mio ultimo messaggio, e finisce quando scrivo. Un
giro, un avviso. E se nello stesso compito c'è già una chiusura da decidere, vale solo quella.

Il battito fermo chiede un ragionamento diverso. Un compito può essere saltato per undici motivi. Alcuni si sciolgono da
soli, per esempio se non c'è nulla di nuovo. Altri hanno già il loro avviso, come l'arresto di emergenza. Ne restano
cinque che posso togliere solo io: manca il modello, l'agente non è attivo, il compito ha finito il suo tetto, non c'è un
tetto di spesa, la delega non vale più. Solo questi avvisano, e solo dopo un'ora. Nel codice ogni motivo è classificato in
una tabella. Se domani ne aggiungo uno e dimentico di classificarlo, il programma non compila.

Che cosa c'è scritto nel messaggio? Pochissimo. «Una chiusura proposta aspetta la tua decisione», e un link. Non c'è il
titolo del compito, non c'è il nome dell'agente, non c'è la domanda. Telegram è un servizio esterno, e il testo di un
modello può contenere di tutto. Le frasi le ha scritte il codice, l'unica cosa che cambia è il numero. Se le chiusure
sono tre, la riga resta una: «tre chiusure proposte aspettano la tua decisione». E dal messaggio non si approva nulla: il
link porta alla dashboard, e si decide lì.

Poi ci sono i casi scomodi. Un agente fa una domanda alle undici di sera: c'è il silenzio notturno, l'avviso aspetta le
sette. Ma a mezzanotte io rispondo dalla dashboard. Alle sette l'avviso direbbe una cosa falsa, quindi non parte. Il
sistema ricontrolla ogni avviso in attesa prima di spedirlo, e nella dashboard resta scritto che non era più necessario.

Anche il database fa la sua parte. Un avviso deve riguardare un compito, una proposta o un salto che esiste, della stessa
azienda, e del tipo giusto. E la chiave è unica: lo stesso fatto non può avvisare due volte, neanche se il programma
riparte a metà. Nella batteria dei testi ostili abbiamo messo titoli e domande che provano a infilarsi nel messaggio. Non
ci arrivano, perché il codice che scrive il messaggio non li legge.

C'è anche una novità nella pagina dei compiti. Il link dell'avviso deve portare dove la cosa si vede, e le domande aperte
non avevano un posto. Ora c'è un segno, «Domande senza risposta», e un filtro. Lo decide la stessa funzione che decide
l'avviso, così non possono dire due cose diverse.

Restano alcune scelte da confermare. Un'ora prima di avvisare che il battito è fermo è un valore proposto. E c'è un punto
aperto, che preferisco dire. Quando il tetto di spesa è esaurito il battito si ferma senza questo avviso, perché il giorno
o il mese dopo riparte da solo. Ma lo stesso motivo copre anche un caso che non si scioglie: una chiamata che costa più
del tetto per singola chiamata. Lì il compito può restare fermo in silenzio, e andrà distinto.

Da oggi, quindi, gli agenti possono lavorare mentre io faccio altro. Quando serve una mia decisione, me lo dicono. Con una
frase, un numero, e nient'altro.
