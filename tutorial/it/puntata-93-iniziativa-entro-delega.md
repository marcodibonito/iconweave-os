# Puntata 93 — L'iniziativa seguita entro una delega, misurata

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'ultima voce del Go/No-Go ancora «non misurata», «Almeno un'iniziativa seguita senza prompt per
ogni attività, entro delega concessa», ha la sua evidenza. Il sistema la ricava da ciò che già registra: gli usi delle
deleghe, i compiti collegati a un'iniziativa, gli aggiornamenti chiesti dal battito e la chiusura decisa dal proprietario.
Finché nessuna delega è concessa l'evidenza resta «non valutabile», e lo dice.

## Prompt ottimizzati

### Prompt 1 — L'evidenza dell'iniziativa entro delega

Origine: baseline, sezione 28 (checklist di accettazione: «almeno un'iniziativa seguita senza prompt per ogni attività,
entro delega concessa»; G4), sezione 6 (gradi di autonomia e deleghe), sezione 16 (iniziative); regole 1, 6, 9 e 11; punto
lasciato aperto nella puntata 84; scelta del proprietario del 16/12/2026, «Iniziativa entro delega».

> Nel dossier del Go/No-Go la voce `initiative_within_delegation` non ha evidenze. Le deleghe per le iniziative
> (`initiative.draft`, `research.start`) non sono ancora concedibili, ma dalla puntata 80 il CEO può aprire da solo, entro
> una delega `task.open`, un compito collegato a un'iniziativa, e il battito lo segue senza che il proprietario chieda
> ogni aggiornamento.
>
> 1. **Una nuova evidenza del sistema** in G4, `INITIATIVE_WITHIN_DELEGATION`, calcolata alla lettura sugli usi ammessi
>    delle deleghe degli ultimi `GATE_DELEGATED_INITIATIVE_DAYS` = 90 giorni (proposto). Un compito conta come «seguito
>    entro delega» se: è collegato a un'iniziativa; ha almeno `GATE_DELEGATED_INITIATIVE_MIN_UPDATES` = 2 (proposto)
>    aggiornamenti chiesti dal battito e completati con i controlli superati; il proprietario non l'ha preso in carico; la
>    spesa sta nel tetto impegnato dalla delega; il proprietario l'ha chiuso come concluso, che è la verifica umana.
> 2. **I motivi**, in ordine fisso e solo quelli osservabili: nessun compito aperto con una delega ⇒ non valutabile;
>    almeno uno con tutti i requisiti ⇒ soddisfatta; altrimenti il motivo del compito arrivato più avanti.
> 3. **Nessuna sopravvalutazione**: un compito delegato su una trattativa o su un lead si conta a parte ma non soddisfa la
>    voce, perché la baseline chiede un'iniziativa. Gli aggiornamenti chiesti a mano sono solo informativi.
> 4. **Il Go/No-Go e la guida**: la voce si lega alla nuova evidenza; un verbale di prima la vede come «aggiunta», non come
>    un cambio; la guida al verbale ha il rimedio per ogni motivo. Se nessuna voce resta «non misurata», i testi che lo
>    danno per scontato si correggono.
> 5. Nessuna migrazione, nessuna scrittura, nessuna parola di verdetto; solo conteggi, mai titoli; demo aggiornata.

## Scaletta

- **0:00 – 1:30** L'ultima voce della checklist ancora «non misurata».
- **1:30 – 3:00** Che cosa chiede la baseline, parola per parola: iniziativa, senza prompt per ogni attività, entro delega.
- **3:00 – 5:30** I cinque requisiti di un compito, e chi verifica che il lavoro ci sia davvero.
- **5:30 – 7:00** L'imbuto: un solo motivo, quello del compito arrivato più avanti.
- **7:00 – 8:30** Che cosa non conta, e perché non gonfiamo il dato.
- **8:30 – 10:00** Le prove coi trigger veri, la guida e che cosa vediamo oggi.

## Testo completo

La checklist del Go/No-Go ha undici voci. Dieci hanno già un'evidenza o un'attestazione. Ne restava una, «non misurata»:
almeno un'iniziativa seguita senza prompt per ogni attività, entro una delega concessa. Oggi la misuriamo.

Leggiamola parola per parola. «Iniziativa»: nel nostro registro è un'ipotesi strategica o di ricerca, con un obiettivo e un
criterio di conclusione. «Senza prompt per ogni attività»: il proprietario non deve chiedere ogni singolo passo. «Entro
delega concessa»: qualcuno ha dato quel potere, con un limite, e il limite è stato rispettato.

Una delega per aprire iniziative non esiste ancora. Ma dalla puntata 80 ne esiste una per aprire compiti: il CEO propone un
compito e, se la delega lo permette, lo apre da solo. Quel compito può essere collegato a un'iniziativa. E il battito lo
segue: a intervalli regolari l'agente torna sul lavoro e scrive un aggiornamento. I dati, quindi, ci sono già tutti.

Un compito conta se ha cinque cose. È collegato a un'iniziativa; se è un sotto-compito, vale l'iniziativa del padre. Il
proprietario l'ha chiuso come concluso. Il proprietario non l'ha preso in carico, perché da quel momento lo segue lui e non
più la delega. Ha almeno due aggiornamenti chiesti dal battito, completati e senza errori gravi nei controlli. E la spesa dei
modelli sta nel tetto della delega.

Il requisito più importante è la chiusura. Nessun agente può concludere un compito: lo fa solo il proprietario. È la verifica
umana, e senza quella avremmo solo una macchina che dice di aver lavorato bene.

Quando nessun compito ha tutti i requisiti, il codice ne dice uno solo: il motivo del compito arrivato più avanti. Se un
compito è concluso ma ha un solo aggiornamento, dirà «pochi aggiornamenti», non «nessun compito concluso». Ogni compito sta in
una sola fase, così i conteggi tornano sempre.

Ci sono poi le cose che non contano. Un compito delegato su una trattativa è lavoro vero, ma la baseline chiede
un'iniziativa: lo contiamo a parte. Gli aggiornamenti chiesti a mano li mostriamo, ma non valgono come lavoro seguito da solo.
Sarebbe stato facile allargare la regola e far comparire prima il dato. Ma un'evidenza gonfiata non serve a chi deve firmare.

Le prove girano su PostgreSQL vero, senza spegnere nessun trigger: verbale, delega, compito, aggiornamenti e chiusura passano
dai guardiani del database. Così sappiamo che ogni motivo può capitare davvero. Anche la spesa oltre il tetto: il battito si
ferma prima, ma un aggiornamento chiesto a mano lo può superare.

Che cosa vediamo oggi nel dossier? «Non valutabile», perché nessuna delega è stata concessa. Ed è la risposta giusta. La guida
lo dice chiaramente: non si concede una delega, e non si chiude un compito, per far comparire un dato. Adesso ogni voce della
checklist ha chi la misura o chi la attesta. La decisione resta nei verbali del proprietario.
