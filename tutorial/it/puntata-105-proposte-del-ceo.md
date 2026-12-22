# Puntata 105 — Il CEO chiede di pagare

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il codice scarta, col motivo, le proposte del CEO che chiedono un'azione che spetta solo al
proprietario, che contengono un dato ripulito o che ripetono un compito già aperto. Le proposte già in attesa lo dicono in
parole, così il proprietario sa che cosa rifiutare.

## Prompt ottimizzati

### Prompt 1 — Proposte del CEO pulite

Origine: richiesta del proprietario («Proposte del CEO pulite», 22/12/2026), dopo aver letto le proposte vere nel database.
Delle quattro proposte del CEO del 30/11 e del 10/12, una chiede di «avviare il pagamento» e di «procedere all'invio del
pagamento», una di «attivare la procedura di pagamento»; una ha nel titolo «[importo omesso]», il segnaposto con cui il
sistema ripulisce gli importi prima di mandarli al modello; due riguardano lo stesso pagamento in ritardo. Baseline sezioni
6 e 16, regole 1, 2, 9 e 11. Prima di concedere al CEO una delega (grado B), le sue proposte devono essere pulite.

```text
Le proposte di compito del CEO (`ceo.task_planning`, e i sotto-compiti che propone nell'aggiornamento di un suo compito)
oggi si scartano solo per doppione esatto del titolo, riferimento sconosciuto, controlli falliti, agente non attivo o tetto.
Aggiungi tre controlli deterministici, nessun modello:

1. Azione del solo proprietario: titolo, descrizione o motivo chiedono di eseguire un'azione L3 (pagare, avviare o
   disporre un pagamento o un bonifico, firmare o disdire un contratto, emettere una fattura o inviarla allo SDI,
   presentare un F24, rispondere a una PEC, rifiutare un cliente). Verificare, preparare, controllare o chiarire si può;
   le frasi negate («senza pagare») non contano. Motivo di scarto `OWNER_ONLY_ACTION`.
2. Dato ripulito: un testo contiene un segnaposto di `redactForModel` («[importo omesso]», «[indirizzo omesso]», «[numero
   omesso]») o una parentesi quadra vuota o simile. Motivo `REDACTED_TEXT`.
3. Compito simile: stesso agente e titolo molto vicino a un compito non concluso o a una proposta precedente della stessa
   risposta, con una regola sulle parole significative e una soglia proposta. Motivo `SIMILAR_TASK`.

Le regole sono pure, in un modulo di core, con l'ordine fisso dei motivi e prove su esempi veri e ostili (negazioni,
maiuscole, accenti). Si applicano prima della delega: una proposta scartata non usa la delega né il tetto. Una migrazione
allarga i motivi ammessi nel database. Le istruzioni del CEO dicono le tre regole. Le proposte già in attesa non cambiano
da sole: l'elenco e la scheda dei compiti dicono in parole che cosa hanno che non va, e il proprietario decide. Nell'esito
delle proposte di un rapporto i motivi nuovi sono in parole. Demo in `/anteprima-stile`.
```

## Scaletta

- **0:00 – 1:30** Il CEO chiede di pagare.
- **1:30 – 3:00** Perché non basta dirglielo.
- **3:00 – 5:00** Che cosa vuol dire «fare» e che cosa «preparare».
- **5:00 – 6:30** Il segnaposto copiato.
- **6:30 – 8:00** Due compiti con parole diverse.
- **8:00 – 10:00** Prima della delega, e le proposte già in attesa.

## Testo completo

Ieri mi sono chiesto a che punto è l'autonomia degli agenti. Per salire di un gradino il CEO dovrebbe aprire da solo i
compiti che propone. Così sono andato a leggere che cosa propone.

Quattro proposte. Una dice: «Confermare e avviare pagamento in ritardo per fornitori». La descrizione finisce con «procedere
all'invio del pagamento». Un'altra parla di «attivare la procedura di pagamento». Ecco: il CEO chiede di pagare.

E pagare, in questo sistema, è un'azione L3: la fa solo il proprietario, sempre. Un agente può preparare, verificare,
controllare. Non può pagare.

Nessun danno, perché quelle proposte non sono mai state accettate. Però immaginate il CEO col permesso di aprire i suoi
compiti da solo. Un compito «avvia il pagamento» assegnato al CFO non pagherebbe niente, ma sarebbe lavoro sbagliato fin
dal titolo.

Potrei scriverlo nelle istruzioni, e l'ho fatto. Ma le istruzioni le legge un modello, e un modello a volte non le segue.
Quindi la regola vale anche nel codice: prima che una proposta diventi un compito, il codice la legge, e se chiede di
pagare, firmare o disdire un contratto, emettere una fattura, presentare un F24, rispondere a una PEC o rifiutare un
cliente, la scarta e scrive perché.

La parte difficile è la differenza tra fare e preparare. «Preparare il bonifico» va bene. «Controllare che il cliente abbia
pagato» va bene. «Verificare e pagare il fornitore» no: la prima metà va bene, la seconda no. La regola guarda ogni pezzo di
frase per conto suo, e le frasi negate, tipo «senza pagare», non contano. Quando ho dovuto scegliere ho scelto la
precisione: una proposta buona scartata per sbaglio è un danno anche lei.

Seconda scoperta, quasi divertente. Una proposta ha nel titolo «[importo omesso]». È il segnaposto che il sistema mette al
posto degli importi prima di mandare i testi al modello. Il modello l'ha copiato pari pari. Un compito con un dato che manca
non si legge, quindi anche questo si scarta.

Terza: due proposte per lo stesso pagamento in ritardo, con parole diverse. «Verifica e gestione» da una parte, «Confermare
e avviare» dall'altra. Il controllo dei doppioni guardava solo il titolo identico. Adesso toglie le parole che non dicono di
che cosa parla il compito, verifica, gestione, avviare, e confronta quello che resta. Se è troppo simile, e per lo stesso
agente, la proposta si scarta.

L'ordine conta: queste regole vengono prima della delega. Una proposta scartata non usa la delega e non consuma il tetto
delle proposte del giorno. Valgono anche per i sotto-compiti che il CEO propone dentro un suo compito.

E le proposte che sono già lì, in attesa? Non le tocco. Il codice non decide al posto mio. Però adesso la pagina dei compiti
me lo dice: questa chiede di avviare un pagamento, questa ha un dato ripulito, questa assomiglia a un compito già aperto.
Poi decido io.
