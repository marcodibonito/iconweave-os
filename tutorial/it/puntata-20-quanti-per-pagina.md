# Puntata 20 — Quanti per pagina

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni elenco dell'interfaccia lascia scegliere quanti elementi mostrare: 25, 50, 100 o tutti,
con 50 come scelta predefinita.

## Prompt ottimizzati

### Prompt 1 — La scelta in tutti gli elenchi

Origine: richiesta del proprietario ("su tutti gli elenchi inserisci il numero di elementi 25/50/100/tutti, standard
50"). Eseguito da un agente con il modello Opus 5.5.

```text
Dai a tutti gli elenchi a pagine la scelta di quanti elementi mostrare: 25, 50, 100 o tutti. Predefinito 50.

Contesto: l'interfaccia ha una ventina di elenchi a pagine, ognuno con la sua dimensione di pagina scritta nel codice.
L'API accetta un numero di elementi con un massimo, e non accetta richieste senza limite.

Decisioni già prese:
- Una sola regola e un solo componente per tutti gli elenchi: niente copie pagina per pagina.
- La scelta sta nell'indirizzo della pagina e si conserva cambiando pagina, filtro, ricerca o ordine; cambiandola si
  torna alla prima pagina. Un valore non ammesso nell'indirizzo vale come quello predefinito.
- «Tutti» non è «senza limite»: l'API ha un tetto dichiarato, uguale per tutti gli elenchi. Se un elenco lo supera,
  la pagina lo dice e offre le pagine, invece di tagliare in silenzio.
- I totali e i conteggi che riguardano l'intero insieme filtrato non cambiano con la scelta.
- Le sezioni brevi dentro le schede, che non hanno pagine, restano come sono.
- Il comando si usa da tastiera e dice a un lettore di schermo cosa fa; da telefono non allarga la pagina.

Cosa fare:
1. Elenca tutti gli elenchi a pagine dell'interfaccia e, per ciascuno, il limite che l'API accetta oggi.
2. API: il massimo comune e il tetto di «tutti», con le prove.
3. Interfaccia: il componente, la lettura del parametro, e ogni elenco che li usa.

Vincoli: prove prima del codice; nessun elenco dimenticato; nessun cambio a ciò che gli elenchi mostrano.

Verifica: typecheck, build, prove e prove su database; nel browser tre elenchi diversi con le quattro scelte, e un
elenco che supera il tetto.
```

### Prompt 2 — La tabella delle fatture su tablet

Origine: difetto notato durante le prove della puntata 19 e richiesto dal proprietario ("correggi la tabella delle
fatture su tablet"). Eseguito da un agente con il modello Opus 5.5.

```text
Correggi la tabella delle fatture sugli schermi da tablet: oggi scorre in orizzontale dentro il suo riquadro.

Contesto: la tabella delle fatture è la più larga dell'interfaccia: otto colonne, con importi lunghi. Su schermo largo
entra, su telefono diventa a schede. In mezzo, intorno ai 768 punti, non entra: nella scheda di un cliente esce di
circa 127 punti e scorre dentro il riquadro. La stessa tabella è usata nell'elenco delle fatture e nelle schede di
clienti e fornitori.

Cosa fare:
1. Trova a quali larghezze la tabella non entra, in ciascuno dei tre posti in cui è usata, misurando nel browser.
2. Falla entrare senza scorrimento orizzontale e senza rimpicciolire il carattere: passa alla forma a schede a una
   larghezza più alta, oppure stringi o impila le colonne meno importanti. Scegli il modo che lascia leggibili importi
   e stato, e che vale per tutti e tre i posti.
3. Controlla che la riga di totale resti allineata e leggibile in ogni forma.

Vincoli: solo impaginazione; la tabella resta una sola, condivisa; nessun dato nascosto senza un altro modo di
vederlo.

Verifica: typecheck, build e prove; nel browser a 600, 768, 834, 1024 e 1180 punti, nei tre posti, con importi lunghi
e note di credito.
```

### Prompt 3 — Quando il database è spento

Origine: errore incollato dal proprietario il 15/11/2026 dopo un riavvio del computer (accesso fallito con il
database spento) e sua richiesta ("correggi l'errore di accesso con il database spento"). Eseguito da un agente con
il modello Opus 5.5.

```text
Quando il database non è raggiungibile l'API deve dirlo in modo pulito, e il registro non deve contenere dati
personali.

Contesto: con PostgreSQL spento, l'accesso risponde con un errore generico del server e nel registro finisce l'intero
errore: la query, i suoi parametri, cioè l'indirizzo email del proprietario, e una lunga traccia. Lo stesso succede
per qualunque indirizzo dell'API, e per qualunque errore inatteso del database: query e parametri vengono scritti
per intero.

Decisioni già prese:
- Database non raggiungibile: risposta «servizio non disponibile» con un codice chiaro, uguale per tutti gli
  indirizzi. Non è un errore dell'utente e non è un difetto del codice: è un servizio che manca.
- Nel registro una riga sola che dice cosa è successo e dove, senza query, senza parametri, senza traccia ripetuta a
  ogni richiesta.
- Per ogni altro errore inatteso del database: nel registro restano le informazioni utili a capire, mai i valori dei
  parametri.
- L'interfaccia mostra «Servizio non raggiungibile», come già fa quando è l'API a non rispondere, anche nella pagina
  di accesso. Niente dettagli tecnici a schermo.
- Quando il database torna, tutto riprende senza riavviare l'API.

Cosa fare:
1. Riconoscere in un punto solo gli errori di connessione al database, distinguendoli dagli altri.
2. La risposta, il registro, e le prove con un database che non risponde.
3. L'interfaccia: accesso e una pagina riservata.

Vincoli: prove prima del codice; nessun dato personale nei registri delle prove; nessun cambio agli errori di dominio
già esistenti.

Verifica: typecheck, build, prove e prove su database; a mano, con un database di prova spento e poi riacceso.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Un elenco con venti righe e «pagina 1 di 7» | Una richiesta di una riga che tocca ventuno pagine |
| 0:50–2:10 | Prompt 1: l'inventario prima di tutto | Non si può cambiare «tutti gli elenchi» senza sapere quali sono |
| 2:10–3:40 | «Tutti» non è «senza limite»: il tetto e l'avviso | Una promessa che non si può mantenere va detta |
| 3:40–5:10 | Una regola sola, e la prova che conta gli elenchi | Come si fa a non dimenticarne uno, oggi e domani |
| 5:10–6:50 | Il difetto nascosto: una richiesta per riga | Mille righe hanno mostrato ciò che venti nascondevano |
| 6:50–8:20 | Nel browser: le quattro scelte, i filtri, il ritorno a pagina uno | La scelta vive nell'indirizzo |
| 8:20–9:20 | Mille clienti in un decimo di secondo; oltre il tetto | Misurare, non sperare |
| 9:20–10:00 | Cosa resta fuori e perché | Anche l'elenco di ciò che non è cambiato è un risultato |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Apro l'elenco dei clienti: venti righe, pagina uno di sette. Per trovarne uno devo sfogliare. La
richiesta di oggi sta in una riga: su tutti gli elenchi voglio scegliere quanti elementi vedere. Venticinque,
cinquanta, cento, tutti. È una riga per me. Per il sistema sono ventuno pagine.

**L'inventario (0:50–2:10)**

«Tutti gli elenchi» è una frase pericolosa. Quanti sono? Io non lo sapevo. E nemmeno l'assistente lo dava per
scontato: la prima cosa che il prompt chiede è l'elenco degli elenchi. Pagina, dimensione attuale, limite dell'API.

Sono usciti ventuno elenchi a pagine, tutti con venti righe e un massimo di cento. E una lista più corta di cose che
elenchi a pagine non sono: le sezioni dentro le schede, il mese del calendario, le tendine dei moduli. Quelle restano
come sono, e c'è scritto perché.

**«Tutti» non è «senza limite» (2:10–3:40)**

Ho chiesto «tutti». Ma un elenco senza limite, il giorno in cui avrà centomila righe, blocca la pagina e il server.
L'API oggi rifiuta le richieste senza limite, ed è una buona regola.

Quindi «tutti» chiede un tetto dichiarato: mille. Con i miei numeri di oggi è davvero tutto. E se un giorno un
elenco lo supera, la pagina non taglia in silenzio: dice «mostrati i primi mille di tremiladuecento, usa le pagine
per vedere gli altri». La differenza tra un limite e una bugia è una frase.

**Una regola sola (3:40–5:10)**

Ventuno pagine da cambiare. Il modo sbagliato è cambiarle una per una, con ventuno piccole copie. Fra un mese nasce
il ventiduesimo elenco e qualcuno si dimentica.

Il prompt chiede una funzione sola e un componente solo. E una cosa in più: una prova di inventario. Guarda i
sorgenti delle pagine, e se ne trova una con la paginazione ma senza la regola comune, fallisce. Non controlla un
calcolo: controlla una dimenticanza.

**Il difetto nascosto (5:10–6:50)**

Questa è la parte che non mi aspettavo. Nell'elenco dei contratti, accanto a ogni riga c'è il nome del cliente. Quel
nome veniva letto con una richiesta per riga. Con venti righe, venti richieste: non si nota. Con mille righe, mille
richieste.

Nessuno aveva chiesto di cercarlo. Era scritto nel prompt come domanda: con mille righe, qualche lettura diventa
pesante? L'agente l'ha trovato e corretto: sotto i cinquanta nomi si legge come prima, sopra si legge l'elenco
intero in una volta. Alzare un limite ha fatto emergere un difetto che il limite basso copriva.

**Nel browser (6:50–8:20)**

Eccolo, sotto la tabella: elementi per pagina, quattro scelte, quella attiva in evidenza. Scelgo cento. Guarda
l'indirizzo: la scelta è lì. Cambio filtro: resta. Cerco: resta. Cambio la scelta mentre sono a pagina tre: torno a
pagina uno, perché pagina tre di un'altra misura non vuol dire niente.

Scrivo a mano un valore assurdo nell'indirizzo: vale cinquanta, senza errori. E se chiedo all'API più del tetto,
risponde che il massimo è mille, indicando il campo.

I totali in fondo alle fatture non cambiano: riguardano tutto l'insieme, non la pagina.

**Misurare (8:20–9:20)**

Mille clienti in pagina: un decimo di secondo. Mille contratti con i nomi: poco più. Non lo dico a sensazione: sono
i tempi misurati nel browser, e stanno nel rapporto.

Con milleduecento clienti, «tutti» mostra i primi mille e l'avviso. Come promesso.

**Chiusura (9:20–10:00)**

Cosa resta fuori. Nel registro delle azioni c'è ancora una lettura per ogni riga in stato incerto: ora sono in
parallelo, ma ci sono. E le due schede fisse delle fatture, emesse e ricevute, quando le cambi perdono la scelta:
lo facevano già con gli altri filtri.

La scelta non viene ricordata tra una visita e l'altra: vive nell'indirizzo. Se la voglio ricordata, è un'altra
decisione. Ci vediamo alla prossima.
