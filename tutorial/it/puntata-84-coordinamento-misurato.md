# Puntata 84 — Il coordinamento tra reparti, misurato

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la voce del Go/No-Go «Coordinamento di più reparti basato su dati economici e operativi
verificati» non è più «non misurata». Il sistema la misura da ciò che già esiste: le catene commerciali (CMO, CTO, CFO e
CEO sulla stessa trattativa, puntata 82), i loro controlli, il margine calcolato dal codice e il giudizio del proprietario
sulla valutazione del CEO. Il codice mostra il dato e non dice mai se il gate è superato.

## Prompt ottimizzati

### Prompt 1 — L'evidenza del coordinamento

Origine: baseline, sezione 28 (checklist di accettazione: «coordinamento di più reparti basato su dati economici e
operativi verificati»; G4), sezione 2 (criteri aziendali: «un processo che coinvolga almeno due reparti coordinati dal
CEO senza istruzioni umane per ogni passaggio»), sezione 27 (T14: «Lead reale e processo a due reparti: artefatti,
stime, consensi e consuntivo collegati»); regole 1, 9 e 11; scelta del proprietario dell'11/12/2026, «Coordinamento
misurato».

> Nel dossier del Go/No-Go la voce `cross_department` non ha evidenze ed è «non misurata», ma dalla puntata 82 la catena
> commerciale fa lavorare più reparti in fila sulla stessa trattativa con un solo clic del proprietario.
>
> 1. **Una nuova evidenza del sistema** in G4, `CROSS_DEPARTMENT_COORDINATED`, calcolata alla lettura sugli ultimi
>    `GATE_CROSS_DEPARTMENT_DAYS` = 90 giorni (valore proposto). Conta come coordinata una catena arrivata a «pronta per
>    il consenso» in cui hanno lavorato almeno due reparti diversi oltre al CEO, con tutti i passi completati e i
>    controlli superati (dati operativi: stima del CTO; dati economici: margine calcolato dal codice e parere del CFO), e
>    con la valutazione del CEO giudicata «accettata» dal proprietario (il dato è verificato da un umano, non solo dal
>    codice). Nessuna catena nel periodo ⇒ non valutabile; catene presenti ma nessuna con tutti i requisiti ⇒ non
>    soddisfatta con il motivo più vicino (nessuna pronta, giudizio mancante o diverso da «accettato»). Solo conteggi nei
>    fatti, nessun testo.
> 2. **Il collegamento della T14**: tra i fatti anche quante di quelle catene hanno poi l'offerta inviata con il consenso
>    e un consuntivo leggibile; solo informativo, non cambia l'esito.
> 3. **Il Go/No-Go**: la voce `cross_department` si lega alla nuova evidenza; un verbale di prima la vede come «aggiunta»,
>    non come un cambio. La guida al verbale ha il rimedio per ogni motivo nuovo, con i rimandi a `/crm/catene` e ai
>    rapporti da giudicare.
> 4. **Nessuna migrazione** se le tabelle bastano; nessuna parola di verdetto; demo in `/anteprima-stile`.
>
> La voce «iniziativa seguita entro delega» resta «non misurata»: non esiste ancora una delega per le iniziative.

## Scaletta

- **0:00 – 1:30** Una voce del Go/No-Go ancora «non misurata»: il coordinamento tra reparti.
- **1:30 – 3:30** Che cosa chiede la baseline: più reparti, dati economici e operativi, verificati, senza istruzioni per ogni passaggio.
- **3:30 – 6:00** La regola: catene arrivate in fondo, almeno due reparti, controlli superati, e il giudizio del proprietario.
- **6:00 – 7:30** I motivi, e quelli che non esistono: perché il codice non inventa casi impossibili.
- **7:30 – 9:00** La T14 come informazione, i verbali di prima e la guida con i rimedi.
- **9:00 – 10:00** Che cosa resta «non misurato», e perché.

## Testo completo

Il dossier del Go/No-Go ha undici voci. Una diceva ancora «non misurata»: il coordinamento di più reparti basato su dati
economici e operativi verificati. Oggi la misuriamo, senza aggiungere tabelle: i dati ci sono già.

Dalla puntata 82 c'è la catena commerciale. Il proprietario avvia una trattativa con un clic e in fila lavorano il CMO, il
CTO, il CFO e alla fine il CEO. È esattamente ciò che la baseline chiede nei criteri aziendali: un processo con almeno due
reparti coordinati, senza istruzioni umane per ogni passaggio.

La nuova evidenza sta nel gate G4 e guarda le catene avviate negli ultimi novanta giorni, un valore proposto. Una catena
conta come coordinata se è arrivata in fondo, fino alla valutazione del CEO; se ogni rapporto è completato senza errori
gravi nei controlli; se hanno lavorato almeno due reparti; se ci sono la stima del CTO, cioè i dati operativi, e il parere
del CFO sul margine calcolato dal codice, cioè i dati economici.

Ma la baseline dice «verificati». I controlli del codice non bastano: serve una persona. Per questo l'ultimo requisito è il
giudizio del proprietario sulla valutazione del CEO, e deve essere «Accettato». La guida al verbale lo dice chiaramente: il
giudizio va dato per ciò che si pensa davvero, non per far comparire il dato.

Se non c'è nessuna catena, l'evidenza non si può valutare. Se ci sono catene ma nessuna arriva in fondo, oppure la
valutazione del CEO non è giudicata o non è accettata, l'evidenza dice quale di questi motivi è il più vicino. Non ci sono
motivi per i controlli o per i reparti: una catena che arriva in fondo li ha sempre, perché si ferma prima. Il codice non
inventa casi che non possono succedere; se mai succedessero, un conteggio a parte lo mostrerebbe.

La prova T14 chiede anche che il processo arrivi ai consensi e al consuntivo. Per questo i fatti contano, solo per
informazione, quante catene coordinate hanno poi l'offerta partita con il consenso del proprietario.

Un verbale firmato prima di oggi non conosceva questa evidenza: il dossier la mostra come aggiunta, non come un cambio.
Resta «non misurata» una sola voce: l'iniziativa seguita entro una delega, perché una delega per le iniziative ancora non
esiste.
