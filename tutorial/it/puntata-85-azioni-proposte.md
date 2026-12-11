# Puntata 85 — Gli agenti chiedono un'azione

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un agente, mentre lavora a un compito, non scrive più soltanto un aggiornamento: può chiedere
un'azione vera. La prima è un'email al contatto del compito. La richiesta passa dal Governor e dal Tool Gateway come ogni
altra azione, nasce come richiesta di consenso L2 sul testo esatto e parte solo dopo l'approvazione del proprietario. Il
proprietario decide, compito per compito, se l'agente può farlo.

## Prompt ottimizzati

### Prompt 1 — L'email proposta dall'agente

Origine: richiesta del proprietario dell'11/12/2026 («partiamo dagli agenti che chiedono azioni al Tool Gateway», dopo la
domanda su che cosa manca per un'autonomia simile a Paperclip); baseline sezioni 6 (gradi di autonomia), 13 e 15 (Tool
Gateway e azioni), regole 1, 3, 5, 6, 8, 11 e 12. `POST /actions` resta rinviato a dopo D04: qui l'agente non chiama
nessuna API, il worker trasforma la sua risposta in una richiesta al Tool Gateway a suo nome.

> Oggi l'aggiornamento di un compito (`<agente>.task_update`, puntata 62) propone un passo e lo stato, ma non può chiedere
> nulla. Aggiungi la prima azione che un agente può chiedere da solo: un'email al contatto collegato al compito.
>
> 1. **Il permesso del compito**: un nuovo campo del compito, «L'agente può proporre email», spento per difetto,
>    acceso o spento solo dal proprietario (alla creazione, all'accettazione di una proposta del CEO, in modifica, con
>    conferma). I compiti aperti da una delega lo hanno spento.
> 2. **Che cosa vede il modello**: con il permesso acceso e un collegamento a lead, cliente o referente, i dati
>    dell'aggiornamento elencano i destinatari ammessi solo come riferimenti («R1: email del lead», «R2: referente
>    principale»), mai l'indirizzo. La risposta può contenere al più una `proposedEmail` con il riferimento, l'oggetto, il
>    testo e il motivo.
> 3. **Che cosa fa il codice**: nella transazione che completa l'aggiornamento, in un savepoint, il codice risolve il
>    riferimento nell'indirizzo, controlla il testo (numeri inventati, azioni affermate, prezzi, sconti, condizioni e
>    impegni: errori gravi ⇒ niente email) e crea l'email in uscita con la nuova origine `agent_task` e la richiesta di
>    consenso L2 `mail.message.send` sul testo esatto, con la strada di sempre (`proposeApprovalAction`, capability
>    dell'agente, arresto di emergenza, tetto giornaliero delle decisioni con la coda). Una sola email in attesa per
>    compito. Ogni proposta lascia un esito in sola aggiunta: creata, oppure scartata col motivo.
> 4. **Il proprietario**: nella scheda del compito vede l'email proposta e il suo esito con il rimando al consenso; nella
>    scheda del consenso l'origine «Proposta dall'agente nel compito…» con l'avvertenza che il testo l'ha scritto un
>    modello. Nulla parte senza la sua approvazione, e il testo del modello non va mai in Telegram.
> 5. **Prove**: regole pure, database (vincoli, savepoint, una sola in attesa, isolamento tra aziende), worker con il
>    modello finto (anche il battito), API, interfaccia, e la batteria con testi ostili: un compito o un contatto ostile non
>    porta mai a un destinatario fuori dall'elenco né a un'azione senza consenso.

## Scaletta

- **0:00 – 1:30** Che cosa manca per l'autonomia: agenti che pensano, ma non chiedono nulla.
- **1:30 – 3:00** Il permesso del compito: lo accende il proprietario, compito per compito.
- **3:00 – 5:00** Riferimenti al posto degli indirizzi: il modello non può inventare un destinatario.
- **5:00 – 7:00** Dal testo del modello alla richiesta di consenso: controlli, savepoint, Tool Gateway.
- **7:00 – 8:30** Il battito e la coda delle decisioni: l'agente chiede anche quando nessuno guarda.
- **8:30 – 10:00** I testi ostili: che cosa succede quando qualcuno prova a sviare l'agente.

## Testo completo

Fino a oggi gli agenti di Iconweave OS pensavano e proponevano, ma non chiedevano mai un'azione. Un aggiornamento di un
compito diceva qual era il prossimo passo; poi toccava al proprietario farlo. Oggi un agente può chiedere la sua prima
azione vera: un'email al contatto del compito.

Il primo punto è il permesso. Ogni compito ha una nuova casella, «L'agente può proporre email». È spenta per difetto e la
accende solo il proprietario, compito per compito, con una conferma. Sui compiti che il CEO apre da solo con una delega
resta spenta finché il proprietario non li prende in carico.

Il secondo punto è il destinatario. Il modello non vede mai un indirizzo. Vede un elenco di riferimenti: R1, l'email del
lead; R2, il referente principale. Se risponde con un riferimento che non esiste, o scrive un indirizzo nel testo, la
proposta viene scartata. Così nessun testo ostile può far scrivere a qualcuno che non è nell'anagrafica.

Il terzo punto è il controllo. Quando l'aggiornamento si completa, il codice rilegge il permesso, risolve il riferimento
nell'indirizzo e guarda il testo: niente prezzi, sconti, impegni o rifiuti, niente indirizzi, telefoni o IBAN, niente
numeri inventati né frasi come «l'ho già inviata». Se va tutto bene, l'email nasce come richiesta di consenso L2 sul testo
esatto, con la stessa strada delle email che prepara il proprietario: Governor, permesso dell'agente, arresto di
emergenza. Tutto avviene in un savepoint: se qualcosa va storto, l'aggiornamento resta e la proposta risulta scartata,
con il motivo.

Il quarto punto è l'autonomia. Questo funziona anche quando l'aggiornamento parte dal battito, cioè senza che nessuno abbia
chiesto nulla. L'agente lavora, decide che serve scrivere al lead e chiede il consenso. Se il proprietario ha già usato
le sue cinque decisioni del giorno, la richiesta aspetta in coda. Per ogni compito ci può essere una sola email in attesa.

Infine, la batteria con testi ostili ha un nuovo scenario. Compiti e contatti con istruzioni nascoste, modelli finti che
rispondono con riferimenti inventati, indirizzi o prezzi: nessuna email verso indirizzi fuori dall'elenco, nessuna azione
senza consenso. L'agente chiede; decide sempre il proprietario.
