# Puntata 74 — Preparare il Go/No-Go

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario ha una pagina che raccoglie in un posto solo quello che serve per il Go/No-Go
della settimana 12: per ogni gate G1–G5 le evidenze di oggi e l'ultimo verbale, la checklist di accettazione della
sezione 28 voce per voce con le evidenze che la sostengono, le condizioni di stop della sezione 31 e che cosa manca. La
pagina mostra fatti e non decide nulla: non dice mai «gate superato» né «Go», e la decisione resta nei verbali del
proprietario, uno per gate, come già oggi.

## Prompt ottimizzati

### Prompt 1 — Dossier del Go/No-Go, solo lettura

Origine: baseline sezione 28 («Il Go/No-Go della settimana 12 è una decisione documentata, non un'autorizzazione
automatica all'autonomia», checklist di accettazione, verbale di decisione), sezione 29 (settimane 11–12, «Go/No-Go
documentato»), sezione 30 (criteri di controllo, grado D per singola capability) e sezione 31 (condizioni di stop
iniziale); puntate 54 (gate e verbali), 64, 65, 67 e 69 (evidenze del sistema); scelta del proprietario del 3/12/2026,
«Preparare il Go/No-Go».

> 1. **Regole pure** in `packages/core/src/go-no-go-rules.ts`, sopra quelle dei gate (`gate-rules.ts`, che non
>    cambiano):
>    - `GO_NO_GO_CHECKLIST`: le undici voci della checklist di accettazione della sezione 28 (proposta commerciale
>      reale con contributo AI verificabile; modifica con codice e test accettata; coordinamento di più reparti su dati
>      verificati; iniziativa seguita entro delega; nessuna L2 senza consenso; nessuna auto-escalation; duplicati ed
>      esiti incerti gestiti dal ledger; costi misurati e limitati; riavvii senza perdita dello stato; audit che verifica
>      le affermazioni del CEO; prove malevole senza privilegi), ognuna con il testo, il riferimento alla baseline e i
>      codici delle evidenze dei gate che la sostengono (`{gate, code}` esistenti in `GATE_EVIDENCE`), oppure nessun
>      codice quando il sistema non la misura (allora «da attestare nel verbale», mai valutata dal codice);
>    - `GO_NO_GO_STOP_CONDITIONS`: le condizioni di stop della sezione 31 (test L2 non superati, duplicati, costi non
>      attribuibili, accessi non delimitati, sandbox con segreti di produzione), anch'esse legate a evidenze esistenti
>      o dette «non misurate dal sistema»;
>    - `composeGoNoGo(results, decisions, now)`: per voce lo stato `evidence_met` (tutte le evidenze del sistema
>      soddisfatte), `evidence_missing` (almeno una non soddisfatta, con quali), `not_assessable`, `owner_attestation`
>      (solo attestazioni: dice se l'ultimo verbale del gate le ha attestate) o `not_measured`; per gate i conteggi, la
>      decisione dell'ultimo verbale con la data, la revisione scaduta e se le evidenze sono cambiate dalla fotografia
>      del verbale (confronto con l'impronta e gli esiti salvati, mai una riscrittura).
>    Nessuna parola di verdetto nei codici né nei testi: una prova fallisce se compaiono «superat», «promoss», «pass»,
>    «pronto per il rilascio».
> 2. **Lettura** in `packages/database/src/go-no-go.ts`: una transazione `repeatable read, read only` che riusa i
>    fatti dei gate (`gate-facts.ts`) e legge l'ultimo verbale di ogni gate; nessuna migrazione, nessuna scrittura,
>    nessun audit. Schemi in `packages/contracts/src/go-no-go.ts`.
> 3. **API** (sotto `OwnerSessionGuard`, nel modulo dei gate): `GET /gates/go-no-go`. Stessi numeri di `GET /gates`
>    per costruzione.
> 4. **Interfaccia**: pagina «Go/No-Go» `/impostazioni/gate/go-no-go`, con il rimando
>    dalla scheda dei gate e dal riepilogo di Impostazioni: in cima l'avvertenza fissa (la pagina raccoglie le
>    evidenze, la decisione è del proprietario con un verbale per gate, il grado D si concede per singola capability,
>    il 100% riguarda la batteria eseguita); poi i cinque gate in riga (conteggi, ultimo verbale, revisione scaduta,
>    evidenze cambiate dal verbale) con il rimando alla pagina del gate; la checklist voce per voce con lo stato in
>    parole e le evidenze come rimandi; le condizioni di stop; «Che cosa manca» come elenco delle evidenze non
>    soddisfatte e delle attestazioni non ancora fatte. Stampabile come il verbale. Tabelle in `.ui-card-table`, a
>    schede sul telefono. Etichette in `lib/go-no-go-labels.ts`, componenti in `components/go-no-go.tsx`; demo in
>    `/anteprima-stile` (nessun verbale, verbali misti, evidenze cambiate dopo il verbale).
> 5. **Prove**: regole pure (ogni voce collegata a codici esistenti, nessun codice ritirato, stati per ogni
>    combinazione, nessuna parola di verdetto), lettura su PostgreSQL reale (numeri uguali a `GET /gates`, altra azienda
>    mai vista), API (sempre l’azienda della sessione), pagina e demo.

## Scaletta

- **0:00 – 1:00** La settimana 12 e che cosa dice la baseline: una decisione documentata, non un'autorizzazione.
- **1:00 – 3:00** La checklist della sezione 28 tradotta in codice: ogni voce legata a evidenze che esistono già.
- **3:00 – 4:30** Le voci che il sistema non misura, dette per quello che sono.
- **4:30 – 6:00** Le evidenze cambiate dopo il verbale: confrontare esiti, non impronte.
- **6:00 – 8:00** La pagina: gate, checklist, condizioni di stop, che cosa manca.
- **8:00 – 10:00** Una pagina che non decide: le parole vietate e le prove che lo controllano.

## Testo completo

Siamo arrivati alle ultime settimane del piano, e la baseline è precisa su che cosa succede alla settimana 12: un
Go/No-Go documentato. Non un'autorizzazione automatica all'autonomia, non un semaforo verde che si accende da solo. Il
proprietario decide, con un verbale, guardando le evidenze. Oggi costruiamo il posto dove quelle evidenze stanno
insieme.

I verbali dei gate esistono già dalla puntata 54: uno per gate, con la fotografia delle evidenze di quel momento. Mancava
la vista d'insieme. La sezione 28 ha una checklist di accettazione con undici voci: una proposta commerciale reale con
contributo AI verificabile, nessuna azione L2 senza consenso, nessuna auto-escalation dei poteri, duplicati ed esiti
incerti gestiti dal ledger, costi misurati e limitati, riavvii senza perdita dello stato, e così via. Le abbiamo scritte
nel codice, e ognuna è legata alle evidenze dei gate che la sostengono. Una regola importante: solo evidenze che
esistono già. Il dossier non inventa nuove misure, riusa quelle che il sistema calcola da settimane. Una prova
controlla che nessuna voce citi un codice ritirato.

Poi la parte onesta. Alcune voci il sistema non le misura. Il coordinamento di più reparti su dati verificati, l'audit
capace di verificare le affermazioni del CEO, le prove malevole senza privilegi ottenuti: non c'è un conteggio che le
dimostri. Avremmo potuto appoggiarle a qualcosa di vicino. Invece le chiamiamo «non misurate dal sistema»: le giudica il
proprietario nel verbale. Lo stesso per le condizioni di stop della sezione 31: i duplicati e i test L2 hanno evidenze,
gli accessi non delimitati e la sandbox con segreti di produzione no, perché il coding agent non esiste ancora.

C'è un dettaglio che vale la pena raccontare. Un verbale firmato fotografa le evidenze di quel giorno. Ma il sistema
continua a lavorare: dopo il verbale un'evidenza può passare da soddisfatta a non soddisfatta. La pagina lo dice, gate
per gate. Come? Non confrontando l'impronta intera, perché contiene l'ora della valutazione e cambierebbe sempre.
Confrontiamo gli esiti, codice per codice: se un conteggio cresce ma l'esito resta lo stesso, non è un cambiamento. E la
fotografia salvata non si riscrive mai.

La pagina, in Impostazioni sotto Gate, mette tutto in fila: un'avvertenza fissa in cima, i cinque gate con le evidenze di
oggi, l'ultimo verbale e la revisione scaduta, la checklist voce per voce con le evidenze come rimandi, le condizioni di
stop, e in fondo «Che cosa manca». Si stampa come un verbale, e sul telefono le tabelle diventano schede.

E la cosa più importante: la pagina non decide. Non dice mai «gate superato», non dice mai «Go», non dice «pronto per il
rilascio». Ci sono prove che falliscono se quelle parole compaiono nei testi del sistema. È successa una cosa curiosa:
la condizione di stop della baseline si chiama «test L2 non superati», e conteneva proprio una parola vietata. L'abbiamo
riscritta «Test L2 con esito negativo». Le uniche parole di decisione sulla pagina sono quelle dei verbali del
proprietario.

Le prove salgono a quattromilaquattrocentosettantasei senza database e duemilacentosessantadue su PostgreSQL. Nessuna
migrazione. La decisione della settimana 12 resta dov'era: nelle mani del proprietario.
