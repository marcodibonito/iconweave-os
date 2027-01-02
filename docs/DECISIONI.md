# Registro delle decisioni (contesto per chi lavora sul repo)

Sintesi di ciò che il proprietario ha deciso con Claude fra il 7 e il 12 novembre 2026.
Specifica di riferimento: **baseline v3.2** (`docs/progetto-baseline-v3.2.md`, documento ufficiale), adottata
il 10 novembre 2026; prevale sulla v3.1 (storica, non più nel repository). Regole operative in `CLAUDE.md`.

Le decisioni D1–D20 sono state prese prima dello Sprint 1 sulla base della v3.1. La colonna "Stato v3.2" dice se
restano valide, se cambiano o se tornano aperte. In caso di conflitto prevale la v3.2.

## Decisioni pre-Sprint 1 e loro stato

| #   | Decisione (v3.1)                                                                                                             | Stato v3.2                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Il software si chiama **Iconweave OS**; l'azienda è Ideaware Srls                                                            | Confermata (colore `#95c11f`)                                                                                                                                                                                                                                     |
| D2  | Fattibile, ma non "a zero costi e zero umani": il proprietario resta decisore L3 e approva gli L2                            | Confermata                                                                                                                                                                                                                                                                 |
| D3  | Stack: TypeScript, Next.js full-stack + worker Node, PostgreSQL + Drizzle, pg-boss, Zod, Docker                              | **Cambiata il 12/11/2026**: frontend Next.js e backend NestJS distinti (vedi "Ripartenza e stack"); PostgreSQL, Drizzle, pg-boss e Zod restano base progettuale; versioni da congelare nello Sprint 0                                                                                                                                                                                                  |
| D4  | Esclusi per l'MVP: NestJS, Temporal, Kubernetes, Redis, MinIO, microservizi                                                  | **Cambiata in parte il 12/11/2026**: NestJS non è più escluso, è il backend scelto. Per il resto confermata ed estesa: anche pgvector e multi-tenant completo solo con esigenza misurata                                                                                                                                                                       |
| D5  | Ideaware **non** è una software house Laravel: nessun vincolo PHP/Laravel Cloud                                              | Confermata                                                                                                                                                                                                                                                                 |
| D6  | Host: **Hostinger**, Host A KVM 4 (web/worker/Postgres/Vaultwarden) + Host B KVM 2 (sandbox)                                 | **Cambiata**: Hostinger confermato come fornitore esistente; due VPS e sizing sono una *proposta* da verificare con capacity planning (D05); Vaultwarden non è il secret manager dei worker                                                                       |
| D7  | Posta: **Google Workspace Business Starter** da creare, gruppo `agenti@`                                                     | **Cambiata**: si usa il Workspace *già in uso*; account, alias e gruppi da censire; `agenti@`/`info@` solo se esistenti o approvati; nessuna modifica MX                                                                                                         |
| D8  | Notifiche: **Telegram**; consenso: **solo dashboard** con deep link firmato                                                  | Confermata                                                                                                                                                                                                     |
| D9  | Governor deterministico con matrice L0–L3; L3 = contratti, pagamenti, SDI, PEC, "no" ai clienti, downgrade policy            | Confermata; L3 include anche adempimenti fiscali e policy di sicurezza                                                                                                                                                                                           |
| D10 | Il Governor governa l'idempotenza, il Gateway la applica, `UNKNOWN` blocca i retry                                  | Confermata e precisata: stessa chiave + hash diverso ⇒ conflitto; uscita da `UNKNOWN` solo con prova; `UNKNOWN` > 24 h ⇒ escalation                                                                                                                                        |
| D11 | Limiti: 3 iniziative/giorno, 2 R&D, 5 decisioni/giorno, cap **400 €/mese**; downgrade sempre umano                           | **Cambiata in parte**: i numeri sono parametri *proposti* da approvare (S0 04/S0 05); 400 €/mese per tre mesi, pubblicità esclusa, proposto e non approvato. Downgrade umano confermato                                                                          |
| D12 | CEO con autonomia A→B→C→D; parte in **A**                                                                                    | Confermata: concessa per capability, legata ai gate, non al calendario                                                                                                                                                                                           |
| D13 | Ruoli permanenti + specialisti **effimeri**                                                                                  | Confermata; "permanente" = responsabilità nel registro, non processo sempre acceso                                                                                                                                                                                         |
| D14 | Lead ≠ commessa ≠ iniziativa                                                                                                 | Confermata (sezione 16)                                                                                                                                                                                                                                                    |
| D15 | Memoria: stato in Postgres; episodica `agent_runs` + Langfuse; semantica pgvector; working memory con budget token | **Cambiata in parte**: Postgres autorevole e `agent_runs` confermati; conoscenza documentale da **Obsidian vault via Knowledge Gateway**; pgvector rinviato finché corpus e qualità non lo giustificano. Langfuse: non citato dalla v3.2, da rivalutare |
| D16 | Realtime: LISTEN/NOTIFY → SSE                                                                                      | Compatibile; la v3.2 aggiunge la transactional outbox con deduplica dei consumer                                                                                                                                                                                           |
| D18 | Roadmap: Sprint 0 + 12 settimane; milestone settimana 6; Go/No-Go settimana 12; T01–T16, G1–G5                               | Confermata; i test del nuovo codice usano direttamente il catalogo T01–T16 della v3.2                                                                                                                               |
| D19 | Budget a regime 320–740 €/mese; cap 400 €/mese                                                                               | **Cambiata**: valori storici della v3.1, non verificati né sommabili come tali; da riconciliare (valute, promo/rinnovi, IVA, crediti) prima dell'approvazione                                                                                                              |
| D20 | Segreti solo in `.env`/secret manager; Vaultwarden non adatto al M2M → valutare SOPS/age o Infisical                         | Confermata come problema; scelta aperta (D04), da chiudere prima di dare token produttivi ai worker                                                                                                                                                               |

## Decisioni aperte (v3.2, sezione 35)

| ID | Decisione | Responsabile | Quando |
|---|---|---|---|
| D01 | Repository pilota e servizio commerciale vendibile | Proprietario | Sprint 0 |
| D02 | Git/CI e protezioni dei branch | Proprietario | **Decisa il 10/11/2026**: GitHub, per ora **senza protezione** dei branch (piano gratuito, repo privato); CI con **GitHub Actions**. Da rivalutare: la protezione prima che un agente apra PR |
| D03 | Provider LLM e coding agent (Claude è candidato, non scelto: benchmark su almeno due) | Proprietario | Prima dell'uso produttivo del ruolo |
| D04 | Secret manager M2M | Responsabile tecnico umano | Prima dei token reali |
| D05 | Due VPS, piano e regione | Proprietario | Prima delle sandbox reali |
| D06 | Budget e deleghe | Proprietario | Prima del consumo autonomo |
| D07 | Fonti, scope e retention (vault Obsidian, Drive, Workspace, Fatture) | Owner dati / proprietario | Prima dell'ingestione |
| D08 | Soglie KPI, campioni e ore disponibili | Proprietario | Sprint 0, revisione ai gate |

Nota sulla numerazione: "D1–D20" (sopra) sono le decisioni storiche di questo registro; "D01–D08" sono gli ID
aperti della v3.2.

## Cosa è stato scartato e perché

- Analisi esterne "Ideaware OS v1/v2/fusion/v2.1" e una prima "Iconweave OS v3.0/v3.2": convergenti, ma con
  regressioni (decisioni riaperte, budget allargato, residui Azure DevOps, Sprint 0 sovradimensionato). La baseline
  v3.2 del 9 novembre è stata invece **adottata** dal proprietario il 10 novembre 2026.

## Domande ancora aperte (da chiudere con il proprietario)

Le vecchie domande 1–3 (Workspace esistente, Obsidian, Fatture in Cloud) sono chiuse dalla v3.2: tutti e tre
sono strumenti già in uso, da censire nello Sprint 0 (S0 01, S0 06). Restano:

1. Quando passare il CEO da grado A a B: la v3.2 lo lega al gate G2 (obiettivo settimana 6).
2. Langfuse self-hosted per la memoria episodica: resta nel piano?

Chiuse dalla ripartenza del 12/11/2026: il nuovo codice usa l'endpoint `/decision` previsto dalla v3.2 (sezione 15)
e numera i test direttamente sul catalogo T01–T16.

## Decisioni dello Sprint 0

- **D02 (10/11/2026, proprietario)**: Git resta **GitHub**; per ora **nessuna protezione dei branch** (non disponibile
  sul piano gratuito per i repository privati, e non si acquista GitHub Pro). Conseguenze:
  - "mai push diretto su `main`" resta una regola di disciplina per chi sviluppa;
  - per gli agenti la regola va resa tecnica nel nostro codice: il futuro `GitHubProvider` deve rifiutare ogni push o
    merge su `main` e lavorare solo su branch e PR, con test che lo provino (regola 10). Il merge resta del proprietario;
  - CI decisa il 10/11/2026: **GitHub Actions** (typecheck, test, `test:db` su Postgres 16, Node 22) su ogni PR e su
    `main`; non blocca il merge (niente protezione), va guardata prima di ogni merge;
  - da rivalutare: la protezione quando il Coding Agent aprirà le prime PR.

## Area Contabile (v3.2, sezione 36)

Il 12 novembre 2026 il proprietario ha chiesto di aggiungere alla baseline l'area **Contabile** con nove voci:
Clienti, Contratti, Servizi in abbonamento, Fatture emesse, Fatture ricevute, Provvigioni (agenti umani), CRM,
Scadenze, Calendario (le ultime due chieste in un secondo momento, lo stesso giorno).
La sezione 36 della baseline (`docs/progetto-baseline-v3.2.md`) resta in stato *Proposto*; in caso di conflitto
prevalgono le sezioni 1–35.

- **Decisa (12/11/2026, proprietario)**: contratti, servizi in abbonamento e provvigioni **nascono in Iconweave OS**.
  Il Core è la loro unica fonte autorevole: nessuna importazione da altri strumenti, nessuna seconda copia.
  Le fatture emesse e ricevute restano lette da Fatture in Cloud. Conseguenza: per queste tre voci la dashboard deve
  permettere inserimento e modifica, con audit.
- **Indicazione del proprietario (12/11/2026)**: gli agenti umani sono **una sorta di fornitori**; solo in alcuni
  casi hanno una provvigione, su contratti o su fatture; vanno gestiti il **maturato** e i relativi **pagamenti**.
  Traduzione proposta nella sezione 36: agente registrato tra i fornitori con ruolo "agente di vendita"; accordo
  provvigionale (senza accordo non matura nulla); una riga di maturato per ogni fatto che genera provvigione, con
  stati maturata, liquidabile, pagata, stornata; pagamenti registrati con prova, anche parziali; residuo sempre
  ricostruito dalle righe; storni come righe collegate, mai cancellazioni. Il pagamento lo dispone solo il
  proprietario (L3); il sistema lo registra dopo, con conferma umana.
- **Indicazione del proprietario (13/11/2026)**: vanno gestiti anche i **pagamenti sulle fatture**, cioè gli incassi
  dei clienti sulle fatture emesse e i pagamenti fatti ai fornitori sulle fatture ricevute. Proposta di tracciato in
  `docs/proposta-dati-contabile-crm.md`: una riga per rata, con stato di pagamento calcolato.
  **Deciso lo stesso giorno**: i pagamenti si leggono da Fatture in Cloud, in sola lettura come le fatture; il sistema
  non li registra a mano e non li esegue (disporre un pagamento resta L3).
- **Indicazione del proprietario (13/11/2026)**: nello scadenzario vanno inseriti anche gli **F24 da pagare**.
  Proposta nel documento dei tracciati: un record per F24 con importo comunicato (mai calcolato dal sistema),
  scadenza, modello allegato e quietanza; pagarlo resta L3. Si inseriscono a mano oppure, come avviene di solito,
  arrivano per email dal commercialista: in quel caso il CFO AI prepara una bozza che il proprietario conferma.
- **Indicazione del proprietario (13/11/2026)**: i servizi in abbonamento sono anche quelli **acquistati dai
  fornitori** (per esempio Fatture in Cloud, annuale), non solo quelli venduti ai clienti. Nella proposta dei
  tracciati stanno nella stessa tabella, distinti dal verso; il rinnovo genera una scadenza in entrambi i casi.
- **Proposto, non deciso**: i nomi delle entità nuove (`contracts`, `subscriptions`, `suppliers`,
  `commission_agreements`, `commissions`, `commission_payments`) e i livelli delle operazioni (lettura L0, bozze
  L0–L1, invii L2; contratti, SDI e pagamenti, provvigioni comprese, L3). Gli agenti umani di vendita non stanno nel
  registro degli agenti AI.
- **Proposto, non deciso (scadenze e calendario)**: scadenzario unico nel Core (entità `deadlines`), generato con
  regole deterministiche da contratti, abbonamenti, fatture e provvigioni, più inserimento manuale; Google Calendar
  del Workspace esistente come vista, con le scadenze come eventi derivati (fa fede il Core). La v3.2 prevedeva solo
  la lettura del calendario (sezione 22): la scrittura è nuova. Livelli proposti: scadenzario, lettura e avvisi al
  proprietario L0; eventi senza invitati L1 con delega specifica; eventi con invitati esterni L2.

Punti aperti dell'area (responsabile: proprietario):

| ID | Punto | Cosa va deciso |
|---|---|---|
| C01 | Rapporto con Finance | Contabile sostituisce la sezione Finance della dashboard, la contiene o le si affianca |
| C02 | Inserimento dei dati | Chi crea e modifica contratti, abbonamenti e regole di provvigione: solo il proprietario, o anche gli agenti come bozze da confermare |
| C03 | Regole di provvigione | Quando matura (firma del contratto, emissione o incasso della fattura), base di calcolo, percentuali, durata, canoni ricorrenti, storni |
| C04 | Agenti umani | Se stanno in un'unica anagrafica fornitori (proposta), quali dati li riguardano e cosa possono vedere |
| C05 | Abbonamenti e fatturazione ricorrente | Se alla scadenza si genera una bozza di fattura (l'emissione resta umana) |
| C06 | Perimetro e calendario | Se l'area entra nell'MVP e quando; primo aggancio coerente: settimane 7–8 con il CFO AI |
| C07 | Origine e sincronizzazione delle scadenze | Se lo scadenzario nasce nel Core (proposta) e se la sincronizzazione va solo dal Core al calendario o anche nel verso opposto; quali calendari |
| C08 | Delega sugli eventi di calendario | Se e quali agenti possono creare eventi senza invitati con delega L1, o se ogni scrittura resta L2 |
| C09 | Preavvisi e responsabili | Quanti giorni prima avvisare per ciascun tipo di scadenza e chi ne è responsabile |
| C10 | Pagamento delle provvigioni | Cadenza, eventuale soglia minima, documento richiesto all'agente, trattamento fiscale e previdenziale (con il commercialista) |

Gli ID "C01–C10" sono distinti dai "D01–D08" della sezione 35, che restano invariati.

## Ripartenza e stack (12 novembre 2026)

Decisioni del proprietario:

- **Si riparte da zero**: del codice dello Sprint 1 non si riutilizza nulla.
- **Stack**: TypeScript confermato; **frontend Next.js** e **backend NestJS** come applicazioni distinte. NestJS esce
  dall'elenco delle tecnologie escluse.
- **Python valutato e scartato**: con il frontend in Next.js, un backend TypeScript permette un solo linguaggio, con
  tipi e schemi di validazione condivisi tra interfaccia, API e worker; il cuore del prodotto è un gestionale con
  regole rigide e i modelli AI si usano tramite le API dei fornitori; una sola catena di strumenti da mantenere. Se
  servirà una libreria che esiste solo in Python, la si isola in un servizio a parte dietro il Tool Gateway.
- **Per ora una sola azienda**; la **destinazione finale è un SaaS** per più aziende. Il multi-tenant completo resta
  fuori dal pilota.
- **Il resto della baseline non cambia**: Governor deterministico, livelli L0–L3, consenso dalla dashboard, ledger,
  gradi di autonomia del CEO, area Contabile.

Proposte dell'autore, non decise:

- PostgreSQL con Drizzle, pg-boss, Zod e Vitest restano; la coda più diffusa in NestJS richiede Redis, che è escluso.
- Tre applicazioni in un solo repository: `apps/web` (Next.js, solo interfaccia), `apps/api` (NestJS) e
  `apps/worker` come secondo punto d'ingresso dello stesso backend.
- Governor, approvazioni e ledger come codice indipendente dal framework, provabile senza avviarlo.
- `organization_id` su ogni tabella fin dal primo giorno, anche con una sola azienda.
- I requisiti emersi dal lavoro precedente restano validi e vanno realizzati di nuovo: policy versionata nel database,
  capability per agente e operazione, MFA del proprietario con sessioni lato server, identità del proprietario nel
  database.

Verifica fatta il 12/11/2026 sulla documentazione ufficiale e sulle note di rilascio di NestJS 12 (non ancora provata
sul codice):

- **ESM**: i pacchetti di NestJS 12 sono distribuiti come moduli ESM; un nuovo progetto può nascere in ESM. Serve
  Node.js 20.19+ oppure 22.12+.
- **Zod**: la validazione con schemi Zod è nativa (Standard Schema): lo schema si passa a `@Body()`, `@Query()` e
  `@Param()` e si registra `StandardSchemaValidationPipe`. Un'applicazione usa questo oppure `ValidationPipe`, non
  entrambi. Non serve una libreria aggiuntiva.
- **Test**: Vitest è lo strumento predefinito per i progetti ESM.
- **Struttura**: la documentazione ufficiale ha una guida per Next.js e NestJS nello stesso repository, con
  `apps/api`, `apps/web` e un pacchetto di schemi Zod condivisi: è la struttura proposta qui.
- **Worker**: un'applicazione NestJS senza server HTTP (`NestFactory.createApplicationContext`) è un uso previsto,
  indicato per script e lavori pianificati.

Resta da valutare nello Sprint 0: NestJS 12 è una versione recente, quindi va controllato che le librerie che
useremo la supportino già; pg-boss non ha un modulo ufficiale per NestJS e va incapsulato in un modulo nostro.

Cosa servirà per il SaaS, non in programma ora: isolamento dei dati tra clienti, più utenti per cliente con ruoli,
una base documentale dentro il prodotto al posto del vault Obsidian, credenziali separate per cliente, isolamento
delle sandbox tra clienti, hosting da rivalutare, fatturazione del servizio e contratti privacy verso i clienti.

## Governor e Tool Gateway (13 novembre 2026)

Realizzati in versione minima, con fornitori simulati e nessun servizio reale collegato (passo 4 dell'ordine di
sviluppo). Scelte di progetto fissate in revisione:

- Governor puro in `packages/governor`; livelli, registro delle operazioni e hash canonico in `packages/core`.
- Le capability stanno nella policy a versioni (`policy_versions`, sola aggiunta), non in una tabella
  `agent_capabilities`; l'arresto di emergenza sta in `organization_controls`. La sezione 9 della baseline usa ancora
  i nomi `policy_rules` e `agent_capabilities`: fa fede il codice.
- Solo le operazioni con effetto passano dal ledger; le letture sono valutate e registrate nell'audit.
- Attori di sistema nel registro degli agenti: `cfo`, `cmo`, `notifier`. Nessuno ha capability finché il
  proprietario non le concede.

Mancano rispetto alla baseline, da costruire prima di qualsiasi azione L2 o effetto reale: motore delle approvazioni,
riconciliazione manuale del proprietario, escalation degli esiti incerti oltre 24 ore, coda e worker, budget e limiti
giornalieri, revoca dei token all'arresto. Proposto e non deciso: la soglia di 100 documenti oltre la quale una
lettura sale a L1.

## Credenziali dei servizi esterni: scelta provvisoria per D04 (13 novembre 2026)

Decisione del proprietario: per partire, la chiave di Fatture in Cloud sta nel file `.env`, come i segreti
dell'accesso. La scelta di un gestore dei segreti (D04) resta aperta e si riprende quando ci sarà un server.
Conseguenze: la chiave la legge solo il worker, che è l'unico a chiamare il servizio tramite il Tool Gateway; non
arriva all'interfaccia né compare nei log; il token è di sola lettura e lo crea il proprietario dal proprio account.

## Stato di pagamento delle fatture: si calcola dalle rate (13 novembre 2026)

Stato: decisione tecnica presa in revisione, da confermare con il proprietario insieme a C01.
Contesto: la vista `invoice_balances` confrontava il pagato con il totale lordo del documento. Con la ritenuta
d'acconto o lo split payment il dovuto è minore del lordo, quindi una fattura saldata restava "parziale".
Decisione: contano solo le rate valide (non rimosse da Fatture in Cloud, non stornate). Pagata con almeno una rata
pagata e nessuna aperta; parziale con almeno una pagata e una aperta; non pagata negli altri casi. Senza rate valide
dovuto e residuo coincidono con il totale. Il dovuto (`due_amount`) si calcola, non si salva (migrazione 0008).
Conseguenze e punti lasciati aperti:

- La differenza tra totale e dovuto (ritenuta, IVA in split payment) non è interpretata: mostrarla come voce propria
  dipende dal rapporto con Finance (C01).
- Le note di credito hanno importi positivi e non si compensano con le fatture che stornano; senza rate risultano
  "non pagate" per il loro totale. L'interfaccia le distingue; la compensazione resta da decidere.
- Rate in valuta diversa da quella del documento si sommano senza conversione: da affrontare se capita.

## Provvigioni: regole di calcolo (13 novembre 2026)

Decisioni del proprietario, che chiudono in parte C03:

- **Base di calcolo**: la percentuale si applica all'imponibile del documento, mai all'IVA.
- **Liquidabilità**: una provvigione maturata all'emissione della fattura diventa pagabile all'agente solo quando la
  fattura è saldata per intero.
- **Storni**: davanti a una nota di credito il sistema propone l'esame e il proprietario conferma lo storno, totale o
  parziale. Nessuno storno automatico: Fatture in Cloud non indica sempre la fattura a cui la nota si riferisce.

Già nei tracciati: il momento di maturazione si sceglie accordo per accordo (valore del contratto, fatturato,
incassato). Restano aperti in C03 i canoni ricorrenti oltre la validità dell'accordo e in C10 cadenza, soglia minima,
documento dell'agente e trattamento fiscale: per questo il sistema non genera scadenze di pagamento delle provvigioni.

Scelte tecniche della realizzazione (migrazione 0009), da confermare con il proprietario:

- Un accordo non si modifica dopo la prima riga di maturato, tranne la fine della validità; accordi uguali non si
  sovrappongono nel tempo.
- Uno storno è ammesso anche su una riga già pagata: il residuo diventa negativo, cioè una somma che l'agente deve
  restituire.
- Un pagamento registrato non si annulla né si corregge.
- Le azioni sulle provvigioni non entrano in `audit_events`, che oggi accetta solo eventi di governo: chi ha
  confermato resta sul record (`confirmed_by`, `closed_by`, `payable_declared_by`). Da decidere se estendere l'audit.
- Se il ricalcolo dopo un'importazione fallisce, resta solo un avviso nel log del worker.

## Posta in sola lettura (13 novembre 2026)

Decisioni del proprietario per il passo 7:

- **Accesso**: app OAuth interna al Workspace, consenso del proprietario, una sola casella, permesso di sola lettura
  (`gmail.readonly`). Le credenziali stanno in `.env` (scelta provvisoria per D04) e le legge solo il worker.
- **Perimetro**: il sistema legge tutta la posta in arrivo, non solo etichette dedicate.
- **F24**: importo e scadenza si leggono dal testo del PDF con codice deterministico, solo se certi; altrimenti la
  bozza resta da compilare. Conferma sempre il proprietario.
- **Conservazione**: il minimo (mittente, oggetto, data, identificativo, breve estratto); l'allegato non si salva,
  restano impronta e rimando al messaggio. D07 (fonti e conservazione) resta aperta per il resto.

Conseguenze tecniche, da confermare con il proprietario: senza un modello AI scelto (D03) un messaggio non diventa
mai un lead da solo; regole dichiarate scartano la posta automatica e i mittenti già noti, il resto è un candidato che
il proprietario accetta o scarta. Due letture distinte: l'agente commerciale per i candidati lead, quello
amministrativo per gli F24, ognuno con la propria capability.

Verifica sulla documentazione di Gmail (13/11/2026, non provata sulla casella vera): `users.messages.list` restituisce
solo `id` e `threadId` (al massimo 500 per pagina, filtri `q` e `labelIds`); i dettagli richiedono `messages.get`;
`gmail.readonly` è un permesso "restricted"; limite di 6.000 unità al minuto per utente (elenco 5, messaggio 20,
allegato 20); il token di aggiornamento smette di valere dopo sei mesi senza uso o al cambio della password.

Limiti noti alla consegna del passo 7 (migrazione 0010), da riprendere con il proprietario:

- Il riconoscimento dell'F24 è scritto su PDF di prova: va tarato su un modello reale del commercialista. Finché non
  lo è, le bozze possono arrivare da compilare.
- Un messaggio del commercialista è anche un candidato lead, se il mittente non è tra i fornitori: basta registrarlo
  in anagrafica. L'elenco dei mittenti autorizzati per gli F24 non è realizzato.
- La forma della ricerca di Gmail per gli F24 (`subject:` e `filename:`) è un'assunzione non verificata.
- La libreria `pdfjs-dist` è l'unica dipendenza nuova; l'analisi del PDF gira in un processo isolato.

## Calendario: prima scrittura su un servizio esterno (14 novembre 2026)

Decisioni del proprietario per il passo 8, che chiudono C07 e C08 per le scadenze:

- **Calendario**: uno dedicato, creato dal sistema. Il permesso chiesto a Google è `calendar.app.created`, che vale
  solo per i calendari creati dall'app.
- **Direzione (C07)**: solo dal sistema al calendario. Lo scadenzario fa fede; un evento spostato o cancellato a mano
  in Google viene ripristinato e segnalato.
- **Delega (C08)**: gli eventi delle scadenze, senza invitati, li scrive l'agente amministrativo con una capability di
  livello L1 sul solo calendario dedicato. Gli eventi con invitati restano L2 e, finché manca il motore delle
  approvazioni, non partono.
- **Lettura**: il sistema non legge gli appuntamenti personali; la pagina Calendario mostra solo le scadenze.

Conseguenze tecniche: identificativo dell'evento deterministico, derivato dalla scadenza; un esito incerto non si
riprova ma si chiude leggendo l'evento, che è la prova; il calendario lo crea il proprietario dal proprio terminale.
Verifica sulla documentazione (14/11/2026, non provata sul calendario vero): l'identificativo scelto dal client usa i
caratteri base32hex (a–v, 0–9), da 5 a 1024, unico per calendario; negli eventi di giornata intera la data di fine è
esclusa; senza invitati non partono notifiche; `events.insert` accetta `calendar.app.created`.

Assunzioni sul comportamento di Google Calendar, da provare sul calendario vero (migrazione 0011):

- un identificativo di evento cancellato resta occupato (una nuova creazione risponde 409);
- un evento cancellato si ripristina con un aggiornamento che lo riporta a confermato;
- la descrizione torna identica a com'è stata scritta, cosa su cui si regge il riconoscimento delle modifiche manuali;
- il solo permesso `calendar.app.created` basta a creare il calendario dedicato.

Scelte tecniche da confermare con il proprietario: al massimo 100 scritture per esecuzione, con ripresa automatica; le
scadenze chiuse o annullate perdono l'evento; il Tool Gateway ora riporta il codice dell'errore anche per le azioni
fallite, per distinguere un limite di utilizzo da un identificativo occupato; le credenziali restano uniche per il
worker (da rivedere prima del SaaS, come per Fatture in Cloud e posta).

## Prime prove sui servizi veri (14 novembre 2026)

Stato: osservato. Il proprietario ha collegato calendario e posta e ha lanciato le prime esecuzioni reali.

**Calendario.** 128 scadenze aperte, 128 eventi creati in due esecuzioni (100 più 28 con la ripresa automatica),
nessun errore e nessun esito incerto; eventi controllati dal proprietario su Google Calendar: giornata intera, giorno
giusto, nessun invitato. Tre delle quattro assunzioni su Google risultano confermate; la quarta (una nuova creazione su un
identificativo cancellato risponde 409) non è stata messa alla prova, perché il ripristino è passato dall'aggiornamento:

- il solo permesso `calendar.app.created` basta a creare il calendario dedicato (`pnpm calendar:setup` riuscito);
- un evento cancellato a mano si ripristina con un aggiornamento, sullo stesso identificativo;
- la descrizione torna identica: alla rilettura 126 eventi risultano già a posto, senza scritture;
- un evento spostato a mano torna al suo giorno ed è segnalato; una scadenza chiusa perde l'evento (provato due volte).

Non osservati sul vero: un esito incerto (`UNKNOWN`), un limite di utilizzo di Google, l'arresto di emergenza durante
una sincronizzazione, un evento modificato a mano senza spostarlo.

**Posta.** La prima lettura dei lead è riuscita (48 messaggi letti, 48 scartati, nessun candidato); le letture con una
ricerca senza risultati fallivano con «Risposta di Gmail non leggibile». Causa ipotizzata: chiedendo solo alcuni campi,
Gmail risponde 200 con corpo vuoto quando non c'è nulla da restituire. Corretto: per il solo elenco il corpo vuoto è
una pagina senza messaggi, e la richiesta include la stima dei risultati. Dopo la correzione le letture senza risultati
chiudono bene; non si sa quale delle due misure abbia agito, perché Gmail non è stato interrogato per verificarlo.

Punti aperti dopo le prove:

- **Accesso diverso da quello deciso**: la casella collegata è un account Gmail, non del Workspace, quindi l'app Google
  è di tipo «Esterno» e non «Interno» come deciso per il passo 7. Finché l'app resta in modalità di prova il consenso
  scade dopo 7 giorni e vanno rilanciati `pnpm mail:setup` e `pnpm calendar:setup`. Da decidere: pubblicare l'app
  (per `gmail.readonly` Google può chiedere una verifica) oppure passare a un account Workspace.
- **I 48 messaggi scartati** della prima lettura non hanno un motivo registrato: il conteggio per motivo è arrivato
  dopo e la lettura è incrementale. Manca un modo per rileggere una finestra dall'inizio.
- **Nessun F24 trovato** dal 1° ottobre: da capire con il proprietario come arrivano gli F24 del commercialista. Il
  riconoscimento resta da tarare su un F24 reale.
- **Fatture in Cloud**: il passaggio di una rata da non pagata a pagata non è ancora stato osservato sull'account vero.

**Fatture in Cloud (13 e 17 novembre 2026).** Prima importazione a mano il 13/11, finestra 1/1–13/11/2026: 136
documenti letti e creati in 3,4 secondi (emesse: 43 fatture e 3 note di credito; ricevute: 88 fatture e 2 note di
credito; tutto in euro), 47 clienti e fornitori creati dall'importazione, 128 scadenze dalle rate (le stesse che il 14/11
sono diventate eventi del calendario), nessuno scarto, nessun documento sparito. Seconda importazione a mano il 17/11:
136 letti, tutti invariati, nessuna controparte né scadenza nuova; la sincronizzazione del calendario è partita da sola
dopo l'importazione ed è finita bene. Provati sul vero: la lettura con il token di sola lettura, l'abbinamento delle
controparti e la ripetibilità. Non ancora osservati: una rata che passa a pagata, un documento modificato o tolto in
Fatture in Cloud, un limite di utilizzo; l'importazione giornaliera pianificata non è mai partita fra il 13 e il 17/11.
Il confronto dei totali di un mese con Fatture in Cloud lo ha fatto il proprietario il 17/11.

## Motore delle approvazioni (14 novembre 2026)

Decisioni del proprietario, dopo gli otto passi dell'ordine di sviluppo:

- **Perimetro**: solo il motore, provato con il fornitore finto. Oggi nessuna funzione vera produce un'azione L2 (il
  sistema non mette invitati negli eventi, l'invio di email non è realizzato): la pagina delle approvazioni resta vuota
  finché non arriva il primo caso reale.
- **Conferma**: per approvare o rifiutare basta la sessione del proprietario, già aperta con i due fattori; nessun
  codice TOTP a ogni decisione. Scelta fatta contro il consiglio: una sessione lasciata aperta basta ad approvare.
- **Richieste in attesa**: restano finché il proprietario decide, come prevede la baseline (nessuna scadenza per
  `PENDING`). Il consenso dato vale 48 ore (regola 3).
- **Avviso**: solo dashboard, per ora. Telegram resta una notifica senza comandi, in un passo successivo.

Conseguenze tecniche, da confermare con il proprietario: la richiesta di consenso nasce nel Tool Gateway quando il
Governor risponde `REQUIRE_APPROVAL`, una per azione logica; dopo l'approvazione l'azione riparte da un lavoro in coda
e viene rivalutata dal Governor con la policy del momento; il consumo del consenso e la prenotazione nel ledger stanno
nella stessa transazione. Fuori da questo passo: la riconciliazione manuale del proprietario, `POST /api/v1/actions`,
il tetto di cinque decisioni al giorno (parametro proposto, non approvato).

Scelte tecniche alla consegna (migrazione 0012), da confermare con il proprietario:

- Un consenso approvato la cui azione viene negata alla rivalutazione (arresto di emergenza, permesso tolto, fornitore
  non registrato) resta approvato e non consumato; da solo non riparte, e allo scadere delle 48 ore scade. Tolta la
  causa, il proprietario può rilanciarne l'esecuzione (`POST /approvals/{id}/requeue`, migrazione 0013, vedi sotto).
- La riconsegna di un lavoro dopo le 48 ore è negata; il risultato già registrato non cambia e un'azione incerta non
  diventa eseguibile. La riconciliazione con prova funziona anche dopo, perché non passa dal Governor.
- Le 48 ore sono scritte due volte: costante nel Governor e vincolo nel database. Cambiarle richiede una migrazione.
- Il lavoro di esecuzione riprova tre volte a 60 secondi; la scadenza dei consensi gira ogni 10 minuti.
- Motivi di rifiuto e revoca fino a 1000 caratteri; il motivo dell'approvazione è facoltativo.

Limiti noti: nessun fornitore L2 reale esiste, quindi un consenso vero oggi finirebbe in «fornitore non registrato»;
il contenuto arriva con le chiavi nell'ordine del database, non in quello scritto dall'agente; la copia dell'impronta
non è stata provata nel browser.

Rilancio dell'esecuzione ed elenco completo (Prompt 3 della puntata 13), scelte tecniche da confermare:

- `POST /approvals/{id}/requeue` con `{expectedVersion}`: ammesso solo su un consenso `APPROVED`, non oltre la
  scadenza e senza riga nel ledger; altrimenti 409 `APPROVAL_NOT_REQUEUEABLE` (versione diversa 409
  `APPROVAL_VERSION_CONFLICT`, altra azienda 404). Non è una nuova approvazione: stato, versione e scadenza non
  cambiano; nella stessa transazione, con il lock della riga, si scrive l'evento `approval_requeued` (nuovo tipo
  dell'audit, solo del proprietario, migrazione 0013) e si accoda lo stesso lavoro `approval-execution`. Il Governor
  rivaluta come sempre. Rilanci ripetuti o concorrenti accodano più lavori, tutti ammessi: un solo effetto e un solo
  consumo li garantiscono il lock del consenso e l'indice unico del ledger (provato con lavori in parallelo).
- L'elenco porta `ledgerStatus`, `lastEvaluation` (ultima decisione del Governor dopo l'ultima approvazione, con
  `providerNotRegistered` se l'esito subito dopo è «fornitore non registrato») e `lastRequeuedAt`, letti dall'audit
  con una sola lettura per pagina. «Dopo» si misura sull'ora dell'audit (`clock_timestamp()` del database), non
  sull'orologio dell'API. L'interfaccia confronta solo le due date per dire «rilanciata, in coda» finché non arriva
  una rivalutazione nuova.
- `AuditEventResponse` espone `approvalId`; l'audit rimanda alla richiesta.

## Riconciliazione manuale del proprietario (14 novembre 2026)

Decisioni del proprietario:

- **Ordine**: prima la verifica automatica presso il fornitore, rilanciabile dalla dashboard. La chiusura a mano si apre
  solo se quella verifica non conclude o se il fornitore non sa verificare.
- **Esiti dichiarabili a mano**: sia «avvenuto» sia «non avvenuto», sempre con prova scritta e conferma che ricorda il
  rischio di un secondo effetto.
- **Prova**: descrizione di cosa è stato controllato e dove; per «avvenuto» anche il riferimento dell'effetto presso il
  servizio; per «non avvenuto» anche come si evita un secondo effetto (baseline, sezione 14).

Conseguenze tecniche, da confermare con il proprietario: per decidere basta la sessione, come per le approvazioni; la
verifica automatica la esegue il worker (solo lui ha i fornitori e le credenziali), accodata dall'API; gli indirizzi
stanno sotto `/ledger/{id}` e non sotto `/actions/{id}` come nel contratto di riferimento della baseline, perché il
registro ha una riga per azione logica e gli identificativi delle azioni logiche non sono adatti a un indirizzo; la
stessa azione logica non viene mai rieseguita, qualunque sia l'esito dichiarato; un'azione incerta da oltre 24 ore è
segnalata.

Scelte tecniche alla consegna (migrazione 0014), da confermare con il proprietario:

- La verifica presso il fornitore non passa dal Governor: è una lettura di riconciliazione, ammessa anche con
  l'arresto di emergenza, senza capability né tetto di costo; l'audit c'è sempre.
- Una riga chiusa a mano come completata non ha un risultato del fornitore: il database lo ammette solo se è indicato
  chi l'ha chiusa (`reconciled_by`).
- Per sapere se una verifica è già in coda si legge la coda pg-boss: è un dettaglio interno della coda.
- Una verifica rimasta a metà oltre il suo tempo torna incerta con esito «non concluso», e da lì si può chiudere a
  mano. Le 24 ore si contano dal primo evento di audit che segna l'azione come incerta.
- «Non avvenuto» su un evento di calendario si affida all'identificativo derivato dalla scadenza per non creare un
  doppione: provato solo con il calendario finto.

Limiti noti: oggi solo il calendario sa verificare, quindi le azioni di Fatture in Cloud e della posta (che sono
letture e non entrano nel registro) non sono toccate, e un futuro fornitore senza verifica si chiude solo a mano; le
azioni rimaste «in esecuzione» con il tempo scaduto non entrano nella verifica e sono solo contate; nessuna notifica
per le azioni oltre 24 ore; la chiusura «non avvenuto» si basa su una dichiarazione del proprietario e non su una
prova del fornitore, e va detto nel verbale del gate G1 (T06); i contratti della sezione 15 della baseline
(`/actions/{id}/reconcile`) restano da allineare.

## Stile dell'interfaccia: chiaro e verde (14 novembre 2026)

Decisione del proprietario, che sostituisce quella del 13/11/2026 (stile scuro e viola):

- **Riferimento**: `docs/design/riferimento-dashboard-chiaro.png`. L'interfaccia deve essere il più possibile uguale:
  pannello chiaro con angoli ampi, schede bianche, barra laterale di sole icone con il bordo curvo, intestazione con
  schede di navigazione, ricerca e comandi, saluto grande, riquadri delle funzioni principali in alto a destra con
  un'illustrazione ciascuno.
- **Colori**: colore di base `#84a51c` al posto del viola dell'immagine (`#736DF3`); colore primario dei testi
  `#294922`.
- **Illustrazioni**: generate con fal.ai, entro 5 € in tutto.

Conseguenze, da confermare con il proprietario: le funzioni principali nei riquadri sono Scadenze, Fatture e CRM, più
il riquadro «Nuovo»; i blocchi dell'immagine si riempiono solo con dati veri del sistema (nessun dato inventato), e il
riquadro promozionale diventa quello delle approvazioni in attesa; il commutatore chiaro/scuro dell'immagine non si
realizza, perché esiste un solo tema; il testo bianco sul verde di base ha poco contrasto, quindi sulle superfici
verdi i testi usano un verde molto scuro. Il vecchio riferimento resta nel repository come storia.

Ritocchi chiesti dal proprietario dopo la prima consegna: i quattro riquadri in alto più piccoli del 25%; nessun
contorno sulle superfici. Restano, da confermare: il confine dei campi dei moduli (scurito fino a superare 3:1),
l'anello di fuoco da tastiera, lo stato di errore, i separatori tra le righe e le barre colorate di stato. Dalla Home
sono uscite le schede Clienti, Provvigioni, Accesso e Posta, il motto e l'orologio: i loro conteggi stanno in «Da
guardare». Spesa per le illustrazioni: quattro immagini a 0,15 $ l'una.

## Cruscotto dell'amministrazione (14 novembre 2026)

Richiesta del proprietario: una dashboard nella sezione amministrativa, con la scelta dei contenuti lasciata a chi
progetta «come CFO»: situazione, andamento, dove migliorare. Contenuti decisi, tutti calcolati dall'API con codice
deterministico sui dati già presenti (fatture e rate lette da Fatture in Cloud, F24, abbonamenti, contratti,
provvigioni, trattative); nessun modello AI, nessun dato inventato:

1. **Andamento**: ricavi e costi per mese (imponibile, per data del documento, note di credito sottratte), anno scelto
   contro anno precedente; margine come differenza tra i due, dichiarato «da fatture» e non utile di bilancio.
2. **Crediti**: da incassare, scaduto, fasce di anzianità dello scaduto, tempo medio di incasso, clienti con più
   scaduto.
3. **Debiti**: da pagare, scaduto, in scadenza, tempo medio di pagamento.
4. **Cassa attesa** a 30, 60 e 90 giorni: incassi attesi dalle rate emesse meno uscite attese da rate ricevute, F24 da
   pagare e provvigioni liquidabili. Senza saldo di banca, che il sistema non conosce.
5. **IVA**: stima per trimestre (IVA delle emesse meno IVA delle ricevute), dichiarata indicativa e non liquidazione.
6. **Concentrazione**: primi clienti per ricavi e primi fornitori per costi, con la quota sul totale.
7. **Ricorrente**: ricavo mensile e annuo dagli abbonamenti venduti attivi, costo ricorrente da quelli acquistati,
   rinnovi in arrivo.
8. **Vendite in arrivo**: valore delle trattative aperte e quota di trattative vinte.
9. **Segnali**: regole dichiarate che indicano dove guardare (scaduto alto, dipendenza da un cliente, costi che
   crescono più dei ricavi, incassi lenti, cassa attesa negativa, ricavi in calo, rinnovi di costi in arrivo, incassi
   non registrati). Ogni segnale mostra il numero e la soglia che l'ha fatto scattare.

Da confermare con il proprietario: le soglie dei segnali (valori proposti, costanti nel codice); l'imponibile e non
il lordo come misura di ricavi e costi; l'esclusione dei costi che non passano da fatture (personale, imposte, banca),
per cui il margine è parziale; solo gli importi in euro negli aggregati, senza conversioni. C01 (rapporto con
Finance) resta aperta: il cruscotto legge, non sostituisce la contabilità.

Fatture, ritocchi chiesti dal proprietario lo stesso giorno (da confermare dove indicato): fascia dei mesi sotto le
schede, per data del documento, con il totale lordo e le note di credito sottratte, rispettando gli altri filtri;
riga di totale sempre in fondo all'elenco, calcolata dall'API su tutte le pagine; colonna «Imponibile (I.V.A.)» con
i valori letti da Fatture in Cloud, senza ricavarne uno dall'altro; note di credito mostrate in rosso con il segno
meno (i dati restano positivi come arrivano). Aperto: una nota di credito abbassa anche il residuo, che può risultare
negativo; l'alternativa è sottrarla solo dal totale.

Cruscotto, alla consegna: soglie dei segnali come costanti in `packages/core` (valori proposti); meno di cinque rate
pagate ⇒ tempo medio non mostrato; le rate delle note di credito si sottraggono da crediti e debiti ma non entrano
nei tempi medi; gli F24 in bozza con importo e scadenza entrano nelle uscite attese; le provvigioni liquidabili
contano come dovute da oggi; la data di chiusura di una trattativa è il suo ultimo aggiornamento. Limiti: alcuni
rimandi agli elenchi non filtrano esattamente (per cliente, per intervalli di date) e la pagina lo dice; «da
incassare» del cruscotto e «residuo» delle fatture seguono regole diverse e possono differire; non provato sui dati
veri (la lettura in sola lettura chiesta all'agente è stata negata dal sistema dei permessi e non è stata aggirata).

Ritocchi dopo l'uso (14 novembre 2026, richieste del proprietario): le provvigioni da pagare entrano nel cruscotto
come blocco a sé, con gli stessi numeri del riepilogo per agente della pagina Provvigioni (stessa lettura, stessa
regola); il pannello dell'interfaccia passa a `#f5f5f5`, a tutta finestra e senza angoli. Scelte da confermare: «da
restituire» per agente = parti negative dei gruppi di righe (liquidabili, in attesa, già pagate), così un agente con
righe da pagare e righe pagate in eccesso mostra entrambe le voci invece del solo residuo netto; i primi dieci agenti
per importo da pagare, gli altri contati con i loro importi; contenuto centrato, largo al massimo 110rem.

## Fatture nelle schede di clienti e fornitori (15 novembre 2026)

Richiesta del proprietario: nella scheda di clienti e fornitori anche le fatture relative. Realizzato senza modifiche
all'API, che già filtrava per controparte: sezione «Fatture» in fondo alle due schede (le dieci più recenti, riga di
totale su tutte), tabella condivisa con l'elenco, filtro `cliente=`/`fornitore=` in `/fatture`.

Scelte da confermare: con il filtro per controparte il periodo predefinito è «tutti gli anni», così l'elenco coincide
con il totale della scheda; il rimando «Vedi tutte le fatture» compare solo se i documenti sono più dei dieci
mostrati; la sezione sta in fondo alla scheda; nell'elenco filtrato resta la colonna della controparte.

Database non raggiungibile (emerso il 15/11/2026 dopo un riavvio del computer, corretto lo stesso giorno): prima
l'accesso rispondeva con un errore generico e scriveva nel registro la query con l'indirizzo email del proprietario.
Ora ogni indirizzo dell'API risponde 503 `DATABASE_UNAVAILABLE`; nel registro una riga di avviso senza query né
parametri, al massimo una ogni 30 secondi, e una riga alla ripresa; ogni altro errore inatteso del database resta 500
ma nel registro va solo ciò che serve (SQLSTATE, vincolo, tabella, query con i segnaposto), mai i valori. L'interfaccia
mostra «Servizio non raggiungibile» e non fa uscire dalla sessione; alla ripresa non serve riavviare l'API.
`GET /health` resta 200 e dichiara `database: up|down`.

Da confermare: i codici riconosciuti come «non raggiungibile» (rete, chiusure del driver, SQLSTATE 08xxx, 57P01–03,
53300); database che rifiuta le connessioni, inesistente o con password sbagliata restano 500; pool dell'API con
attesa massima di 1 s tra i tentativi e connessione entro 3 s. Non corretto, da decidere: il worker. Se parte con il
database spento stampa l'errore intero ed esce senza riprovare; con il database spento pg-boss scrive 200–300 righe
al minuto (senza query); le pianificazioni perse non si recuperano; un lavoro fallito salva l'errore intero, query e
parametri, in `pgboss.job.output`, cioè nel database e non nel registro.

## Tipo del fornitore ed elementi per pagina (15 novembre 2026)

Richieste del proprietario dopo l'uso.

**Tipo del fornitore.** Si cambia dalla modifica: da fornitore ad agente di vendita sempre; da agente a fornitore solo
se non restano accordi, provvigioni, pagamenti o trattative seguite, altrimenti 409 `SUPPLIER_KIND_IN_USE` senza
cancellare nulla. La migrazione 0015 impone la regola anche nel database, che prima non la garantiva, e il suo
inverso: accordi, provvigioni, pagamenti e trattative con agente devono puntare a un agente di vendita. L'importazione
da Fatture in Cloud non tocca il tipo dopo la creazione. Da confermare: il vincolo inverso, aggiunto oltre al minimo.

**Elementi per pagina.** I 21 elenchi a pagine offrono 25, 50, 100 o tutti, predefinito 50 (prima 20), nel parametro
`perPagina` dell'indirizzo; la scelta non si ricorda tra una visita e l'altra. «Tutti» chiede il tetto `MAX_LIMIT` =
1000 (prima 100) e la pagina dichiara quando viene superato. Da confermare: il tetto a 1000; le tendine dei moduli e
i gruppi fissi restano a 100; gli errori sui parametri dell'indirizzo ora portano `field`; oltre 50 identificativi i
nomi accanto alle righe si leggono con l'elenco intero invece che uno per riga. Limiti: nel registro resta una
lettura della coda per ogni riga in stato incerto; le schede emesse/ricevute delle fatture perdono la scelta.

## Invio di email con il consenso del proprietario (15 novembre 2026)

Primo caso reale di azione L2. Decisioni del proprietario:

- **Da dove nasce una email**: entrambe le strade. (1) La scrive il proprietario dalla scheda di un cliente, di un
  lead o di un fornitore. (2) Solleciti di pagamento proposti dal sistema per le fatture scadute, da un modello di
  testo fisso che il proprietario compila una volta. In entrambi i casi la email diventa una richiesta di consenso e
  parte solo dopo l'approvazione, sul testo esatto.
- **Destinatari**: solo indirizzi già presenti in anagrafica (clienti, referenti, lead, fornitori).
- **Tetto giornaliero**: nessuno. Scelta fatta contro il consiglio: parte ogni email approvata, senza una rete di
  sicurezza oltre al consenso.

Conseguenze tecniche, da confermare con il proprietario: nessun modello AI scrive testi (D03 resta aperta), quindi i
solleciti nascono da un modello con campi sostituiti da codice deterministico; i solleciti non partono da soli né a
orario: li prepara il proprietario scegliendo i clienti, perché finché gli incassi non sono registrati in Fatture in
Cloud tutte le fatture risultano scadute; un sollecito per cliente, non per fattura; solo testo semplice, un
destinatario, nessun allegato; l'invio usa un permesso Google distinto dalla lettura (`gmail.send`) con un consenso e
un token propri; l'identificativo del messaggio è deciso dal sistema, così un esito incerto si verifica cercando quel
messaggio tra gli inviati; le email scritte a mano partono a nome dell'agente commerciale, i solleciti a nome di
quello amministrativo, ognuno con la propria capability L2. Un rifiuto commerciale a un cliente resta L3 (regola 2):
il sistema non sa riconoscerlo dal testo, quindi la responsabilità del contenuto resta di chi approva.

Alla consegna (migrazione 0016, tre tabelle nuove: 36), scelte tecniche da confermare: un sollecito si blocca se nel
frattempo le sue rate risultano pagate o rimosse; le rate di documenti non più presenti in Fatture in Cloud sono
escluse dai solleciti e solo contate; «sollecitato di recente» vale 14 giorni e avvisa senza bloccare; un sollecito
già in attesa per uno dei clienti scelti fa rifiutare l'intero lotto; lo stato del collegamento di invio resta «non
ancora noto» finché una prima email approvata non raggiunge il worker; il comando di consenso chiede anche
l'identità (`openid email`) perché il permesso di solo invio non permette di leggere a quale casella appartiene.

Assunzioni su Gmail da provare sulla casella vera: che conservi l'identificativo del messaggio fornito (ripiego:
intestazione `X-Iconweave-Action` e ricerca per destinatario); che `rfc822msgid:` trovi subito un messaggio appena
inviato; quali permessi restituisce il consenso; che l'app accetti l'aggiunta di `gmail.send`; che oggetto e testo con
caratteri non ASCII si leggano bene nei client. Limiti: nessuna prova sul servizio vero; se il destinatario sparisce
tra la prenotazione e il reclamo l'email non parte ma il consenso risulta già usato; l'anteprima del sollecito usa il
modello confermato anche se esiste una versione più recente non confermata; l'elenco non mostra il motivo di un
rifiuto; conflitto di versione del modello, limite del servizio e annullamento non visti nel browser.

Prima prova sulla casella vera (16 novembre 2026). Il proprietario ha dato il consenso all'invio
(`pnpm mail:send-setup`; il primo tentativo è stato rifiutato dal comando perché nella pagina di Google la casella
del permesso di invio non era spuntata), ha concesso la capability e ha inviato una email a un proprio indirizzo:
richiesta, consenso, rivalutazione, consumo con prenotazione e invio completati al primo tentativo, un solo
messaggio. Dalle intestazioni del messaggio ricevuto:

- confermato: l'app accetta il permesso `gmail.send` e restituisce i permessi attesi; oggetto e testo con caratteri
  non ASCII arrivano corretti (Gmail ricodifica il corpo in quoted-printable senza alterarlo); SPF, DKIM e DMARC
  superati presso il destinatario;
- **falso**: Gmail **sostituisce** l'identificativo del messaggio fornito con uno proprio e non conserva l'originale
  in nessuna intestazione; riscrive anche la data nel proprio fuso;
- il contrassegno `X-Iconweave-Action` **è conservato**: la verifica di un esito incerto deve basarsi su quello.

Non ancora osservato sul vero: la verifica di un esito incerto (scatta solo dopo un invio dall'esito ambiguo), un
sollecito, un limite del servizio. Il comando di consenso non dice quali permessi ha ricevuto quando li rifiuta: da
migliorare.

Correzioni dopo la prima prova (16 novembre 2026): il messaggio non porta più un Message-ID nostro (Gmail lo sostituisce
comunque; lasciarlo avrebbe fatto credere a una ricerca che non trova nulla); il risultato nel registro riporta l'id di
Gmail, il contrassegno e, solo se letto dalla verifica, il Message-ID assegnato da Gmail, mai più una chiave
`messageId` con l'identificativo chiesto da noi. Le righe già scritte non si toccano: chi le legge tratta `messageId`
come «identificativo proposto, sostituito da Gmail». La verifica toglie `rfc822msgid:` e cerca il contrassegno: prima con
l'operatore `header:` (documentato per la ricerca di Gmail, non garantito dall'API: un rifiuto non conclude nulla), poi
tra gli inviati al destinatario da un'ora prima della prenotazione, con un tetto di 40 messaggi; non trovato resta «non
concluso». I comandi di consenso dicono quali permessi sono arrivati e quali mancano o sono di troppo.

## Notifiche Telegram (16 novembre 2026)

Decisioni del proprietario:

- **Eventi**: richieste di consenso in attesa; azioni con esito incerto (e ancora incerte dopo 24 ore); errori dei
  collegamenti (importazione, lettura della posta, sincronizzazione del calendario fallite; arresto di emergenza
  attivato o tolto); un riepilogo al mattino.
- **Contenuto**: solo l'avviso e il link alla dashboard. Nessun nome, importo, indirizzo o testo: Telegram è un
  servizio esterno e i dettagli si leggono dopo l'accesso.
- **Tempi**: subito, raggruppate se sono molte in pochi minuti; dalle 21 alle 7 (ora di Roma) restano in attesa e
  arrivano in un messaggio solo al mattino. L'arresto di emergenza arriva sempre.

Vincoli che valgono comunque (regole 3, 5, 7, 8, 12): Telegram notifica e basta, nessun comando approva o esegue
qualcosa e il bot non legge i messaggi che riceve; ogni invio passa dal Tool Gateway a nome dell'agente `notifier`,
che ha bisogno della sua capability; con l'arresto di emergenza attivo la notifica è l'unica azione che il Governor
lascia passare; il token del bot è un segreto e lo legge solo il worker.

Conseguenze tecniche, da confermare con il proprietario: le notifiche nascono da un controllo periodico dello stato
(richieste in attesa, azioni incerte, esecuzioni fallite), non da agganci sparsi nel codice, con una chiave che
impedisce di avvisare due volte per la stessa cosa; i testi sono frasi fisse con soli conteggi; il link usa un
indirizzo pubblico dell'interfaccia configurato a parte e, se manca, il messaggio parte senza link; un invio dall'esito
incerto non si ripete (per Telegram il servizio non offre una verifica) e non genera a sua volta una notifica di
«azione da chiarire»; quali eventi e l'orario di silenzio si cambiano dalla dashboard.

Alla consegna (migrazioni 0017 e 0018, quattro tabelle nuove: 40), scelte tecniche da confermare: gli avvisi nascono
da un controllo ogni minuto; la capability del `notifier` si concede sulla risorsa `telegram:proprietario`; un invio
dall'esito incerto (rete, timeout, errore del servizio) non si ripete e resta contato tra le azioni da chiarire,
perché è una riga vera del registro da chiudere a mano; si riprova solo dopo un limite del servizio, al massimo tre
volte, come nuova azione; bot bloccato, conversazione non trovata o token non valido fermano le notifiche con lo
stato «da riconfigurare» fino al riavvio del worker; dopo la prima configurazione si notificano gli stati presenti
(richieste in attesa, azioni incerte) ma non gli errori passati; spegnere un tipo rende superati gli avvisi in attesa
di quel tipo; la composizione del cruscotto è passata in `packages/database` perché il worker possa contare i segnali
del riepilogo.

Limiti: alla consegna mai provato sul bot vero (vedi sotto la prima prova); una sola conversazione per installazione (per più aziende ne servirà una per
azienda); nessuna verifica presso Telegram; il link funziona solo dove l'indirizzo configurato è raggiungibile, quindi
con l'interfaccia in locale non dal telefono; la prova di collegamento è accettata dall'API anche senza permesso (resta
ferma) ed è la pagina a spegnere il comando; non visti nel browser gli avvisi dopo 24 ore, di arresto di emergenza e
di errore dei collegamenti. Durante il lavoro un agente ha fatto leggere il `.env` a due script di controllo senza
stamparne il contenuto, oltre il permesso dato: nessun segreto mostrato, comportamento vietato in modo esplicito nei
brief successivi.

### Prima prova sul bot vero (16–17 novembre 2026)

Il proprietario ha creato il bot, eseguito `pnpm telegram:setup` (riuscito al secondo tentativo: al primo il testo
incollato non aveva la forma di un token e il comando non ha scritto nulla), concesso a `notifier` la capability L0
`telegram.notification.send` sulla risorsa `telegram:proprietario` (versione 13 della policy) e impostato
`PUBLIC_WEB_URL`. Esito: la notifica di prova del 16/11 e il riepilogo del mattino del 17/11 risultano inviati e il
proprietario conferma che sono arrivati corretti. Il riepilogo del 17/11 è partito prima che il worker conoscesse
l'indirizzo, quindi senza link. Non ancora osservati sul vero: gli avvisi di consenso in attesa, di azione incerta
(anche dopo 24 ore), di errore dei collegamenti e di arresto di emergenza, il silenzio notturno, un limite di
frequenza e un invio dall'esito incerto.

## Fascia laterale, icone e tema dell'interfaccia (16 novembre 2026)

Stato: deciso dal proprietario e realizzato; le scelte segnate «da confermare» sono dell'assistente.

Contesto: dopo l'uso il proprietario ha chiesto più spazio nella pagina dei permessi, una fascia laterale diversa e la
scelta del tema.

Decisioni del proprietario:

- **Permessi comprimibili** in «Agenti e permessi», chiusi all'apertura.
- **Fascia laterale** dritta e a tutta altezza, senza le curve a maschera; verde (provata bianca dall'immagine
  `docs/design/riferimento-fascia-laterale.webp` e scartata lo stesso giorno); logo in alto (`public/logo.png`), menu
  del gruppo centrato in verticale, impostazioni in fondo; voce attiva segnata da una barra verticale `--ink` sul
  bordo sinistro, non più dal riquadro bianco.
- **Icone di Lucide** (`lucide-react`), tratto 1.9: prima libreria dell'interfaccia, eccezione alla regola «nessuna
  libreria UI finché non serve». Si scelgono solo in `components/icons.tsx`.
- **Tema** scelto dalle impostazioni: Green (predefinito), Blue (colore principale `#0082e4`), Personalizzato (i 44
  colori modificabili uno per uno e ricordati).

Scelte dell'assistente, da confermare:

- Il tema è salvato **nel database, per utente** (`user_interface_settings`, migrazione 0019), non nel browser: segue
  l'utente su ogni dispositivo ed è già pronto per più aziende. Non passa dal Governor e non scrive nell'audit.
- I colori personalizzati restano salvati anche quando il tema scelto è un altro.
- Un colore è solo `#rrggbb`: lo impongono lo schema condiviso, l'API e il database, e l'interfaccia scrive nella
  pagina solo valori che passano lo stesso controllo, perché finiscono in un foglio di stile.
- Nel Blue il testo sopra il colore principale è blu notte, non bianco (il bianco su `#0082e4` fa 3,95:1); i colori
  degli stati restano quelli del verde.
- Nel Personalizzato un contrasto insufficiente è un avviso, non un blocco.
- Sul telefono le impostazioni restano nell'intestazione e la barra della voce attiva sta in cima alla voce.

Conseguenze e limiti: logo, illustrazioni, ombre e la freccia dei menu a tendina non cambiano con il tema; con il Blue
le etichette «informazione» hanno quasi lo stesso colore di quelle d'accento e si distinguono solo dal testo; la pagina
di accesso resta sempre verde. Scheda «Tema», passaggio tra i temi e salvataggio del personalizzato non sono stati
provati nel browser dopo l'accesso: all'agente è stato negato di leggere il token di prova generato e il divieto non è
stato aggirato; sono coperti solo dalle prove automatiche. Cinque icone di Lucide sono la scelta più vicina, non un
equivalente esatto (note, agente di vendita, contratti, F24, cruscotto).

## Modelli per agente: classe dei dati e forzatura (17 novembre 2026)

Stato: deciso dal proprietario e realizzato in parte (primo blocco); le scelte segnate «da confermare» sono
dell'assistente. D03 resta **aperta**: questo è il meccanismo per scegliere, non la scelta del fornitore.

Contesto: il proprietario vuole che il software non dipenda da un modello preciso: per ogni agente sceglie lui il
modello (per esempio Fable 5.2 per il CEO, Opus 5.5 per il CTO, un altro fornitore per il CMO). Serve però il rispetto
di GDPR, AI Act e legge 132/2025 (scheda `docs/schede-decisione-D03-D06.md`).

Decisioni del proprietario:

- **La classe dei dati la fissa il codice** per ogni compito (pubblici, interni, riservati, personali); la regione
  di un modello (locale, UE, Stati Uniti) la calcola il codice dalla strada usata, mai dichiarata a mano. Riservati e
  personali solo in locale o UE. Se un compito non ammette il modello scelto, il messaggio offre **«Annulla» e
  «Forza»**.
- **La forzatura** la fa solo il proprietario, con motivo obbligatorio e seconda conferma; vale per agente, compito e
  voce del catalogo, resta nell'audit e **scade dopo 30 giorni** (720 ore, imposte anche dal database); si rinnova
  solo con un motivo nuovo, si revoca subito. Non rende lecito il trattamento.
- Gli aggregatori di modelli (OpenRouter e simili) sono ammessi come strada, con la regione che dichiarano solo se
  verificabile; arrivano con l'adattatore compatibile OpenAI del secondo blocco.

Scelte dell'assistente, da confermare:

- Le chiamate ai modelli passano da una porta propria, `ModelGateway` (`packages/integrations/src/llm/`), non dal Tool
  Gateway: una chiamata al modello non è un'azione esterna con effetti, ha un registro proprio (`model_calls`) e
  nessuna chiave di idempotenza. Vale comunque l'arresto di emergenza. **Punto aperto**: se debba invece diventare
  un'operazione del Tool Gateway, con capability e ledger.
- Il rinnovo di una forzatura è ammesso solo se è scaduta o negli ultimi 7 giorni (`OVERRIDE_RENEW_WINDOW_DAYS`).
- Nuovi attori di sistema `ceo`, `cto`, `rnd`, senza capability; nessun agente chiama ancora un modello.
- Primo fornitore Anthropic, API diretta (regione Stati Uniti) e AWS Bedrock (UE solo con regione `eu-` e profilo
  europeo); passaggio alla riserva solo dopo un rifiuto o un errore transitorio, nessun nuovo tentativo dell'SDK.

Conseguenze: migrazione 0020 (cinque tabelle, 46 in tutto; quattro tipi d'audit `model_*`); API `/models/...`; scheda
«Modelli» nelle Impostazioni. Restano al secondo blocco: prenotazione del budget (D06), confronto tra modelli, avviso
Telegram di una forzatura in scadenza.

Aggiunta del 17/11/2026 (richiesta del proprietario: «ChatGPT, OpenRouter e LM Studio»): tre strade nuove con un solo
adattatore compatibile OpenAI. Scelte dell'assistente, da confermare:

- «ChatGPT» vuol dire l'**API di OpenAI**, a consumo: l'abbonamento ChatGPT non vale per gli agenti. «LLM Studio» è
  stato letto come **LM Studio**.
- La voce dice solo «endpoint globale» o «europeo»; gli indirizzi sono costanti nel codice, mai scritti nella voce.
  Regioni: OpenAI globale e OpenRouter globale ⇒ Stati Uniti (OpenRouter instrada ovunque: vale la scelta più
  prudente); `eu.api.openai.com` (progetto europeo, clienti idonei, +10% sui modelli recenti) ed `eu.openrouter.ai`
  (piani Business/Enterprise) ⇒ UE; LM Studio ⇒ locale, solo con un indirizzo dello stesso computer. Che il progetto
  OpenAI sia davvero europeo o il piano OpenRouter quello giusto il sistema non lo può verificare: lo dice
  l'interfaccia.
- Chiavi distinte per l'endpoint globale e quello europeo di OpenAI; su OpenRouter niente conservazione dei dati e
  niente ripiego su altri fornitori.
- Moltiplicatori della cache prudenti dove i prezzi non sono certi (lettura a prezzo pieno).

Aggiunta del 17/11/2026 (richiesta del proprietario: collegare OpenAI e Anthropic «con gli abbonamenti in
autenticazione tramite OAuth», in locale, «come hanno fatto» OpenClaw e Paperclip):

- **Abbonamento a Claude: non realizzato.** I termini di Anthropic riservano l'accesso con l'abbonamento (Free, Pro,
  Max) a Claude.ai e Claude Code e ne vietano l'uso nelle applicazioni di terzi; dal gennaio 2026 questi accessi sono
  bloccati. Per Claude restano l'API diretta e Bedrock. Lo dice anche l'interfaccia.
- **ChatGPT con l'abbonamento: realizzato** solo con il flusso ufficiale di OpenAI «Sign in with ChatGPT» per app open
  source o ospitate in locale (anteprima), con registrazione dinamica dal browser: nessun codice da chiedere a mano, mai
  l'identificativo di un'altra app. Regione Stati Uniti; con Plus e Pro nessun DPA, con Business sì. Se Iconweave OS
  diventa un servizio ospitato o a pagamento serve il modulo di OpenAI per le app a pagamento o remote.

Scelte dell'assistente, da confermare:

- Le credenziali, che ruotano ogni ora, stanno in un file fuori dal repository con permessi 600, letto e riscritto solo
  dal worker e dal comando di accesso: è un'eccezione alla regola «segreti solo nel `.env`», in attesa del secret
  manager (D04).
- Con l'uso del piano esaurito la porta non riprova ChatGPT e passa alla riserva dell'agente, se c'è.

## Primo agente che usa un modello: il rapporto tecnico del CTO (18 novembre 2026)

Stato: scelto dal proprietario («Proseguiamo», primo agente che usa un modello, «Rapporto tecnico del CTO») e
realizzato; le scelte qui sotto sono dell'assistente, da confermare.

Contesto: il catalogo e le assegnazioni esistono, ma nessun agente chiamava ancora un modello. Serviva un primo uso con
rischio minimo: dati interni, nessun effetto esterno, nessuna azione possibile dalla risposta.

Scelte dell'assistente, da confermare:

- **Solo a mano**: il rapporto parte quando lo chiede il proprietario; nessuna pianificazione finché non c'è un tetto di
  spesa (D06).
- **Dati costruiti dal codice, forma chiusa**: solo conteggi, stati e codici, controllati da uno schema che rifiuta ogni
  campo in più; codici sconosciuti ridotti a `OTHER`. Mai nomi, email, oggetti, importi o testi liberi. I dati inviati si
  salvano esatti, con l'impronta, e si mostrano nella scheda.
- **La risposta è un dato** (regole 1 e 11): controllata con uno schema e mostrata come testo semplice; nessun codice la
  interpreta, non cambia policy né capability e non avvia azioni.
- **Nessun secondo tentativo automatico**: un rapporto non riuscito resta non riuscito; il proprietario ne chiede un
  altro. Il passaggio alla riserva resta quello del `ModelGateway`.
- **Tabella generica `agent_reports`** (migrazione 0023), pensata anche per il briefing del CEO; un solo rapporto in
  corso per azienda e compito.

Aggiunta del 18/11/2026 (richiesta del proprietario: «Briefing del CEO»). Scelte dell'assistente, da confermare:

- Il briefing del mattino (`ceo.briefing`) usa la stessa tabella e le stesse regole del rapporto del CTO: solo a mano,
  nessun secondo tentativo, risposta come dato.
- **Dati riservati** (classe `confidential`, già fissata nel codice): somme esatte in euro e conteggi dell'azienda,
  ma nessun dato personale né identificativo (nomi, ragioni sociali, email, oggetti, numeri di documento, partite IVA).
  Quindi solo modelli in locale o nell'UE, salvo forzatura del proprietario.
- Il compito ora richiede la risposta strutturata, come il rapporto del CTO.
- Solo il mattino: il report della sera (19:00) e la pianificazione restano per dopo il tetto di spesa (D06).
- Il testo del modello non passa mai da Telegram (T08: testi fissi).

## Tetto di spesa delle chiamate ai modelli (18 novembre 2026)

Stato: realizzato su richiesta del proprietario («Continuiamo», passo consigliato dopo il briefing del CEO), sulla linea
dell'opzione B della scheda D06. **D06 resta aperta**: il meccanismo c'è, i numeri li decide il proprietario. I valori
della scheda (120 €/mese, 8 € al giorno, 2 € per chiamata, soglie 50% e 80%) sono solo proposti nella pagina.

Scelte dell'assistente, da confermare:

- Senza un tetto nessuna chiamata a un modello parte, anche chiesta a mano.
- Tetto in euro; le voci in dollari si convertono con un cambio **dichiarato dal proprietario** nella versione del tetto,
  senza valore proposto né aggiornamento automatico.
- Costo massimo stimato per eccesso: byte UTF-8 dell'ingresso come token più un margine, prezzo d'ingresso per il
  moltiplicatore di cache più alto, più i token d'uscita massimi del compito. Un esito incerto senza conteggio dei token
  addebita tutta la prenotazione; una chiamata mai chiusa resta prenotata.
- Strada senza tetto d'uscita (ChatGPT con l'abbonamento) con un prezzo d'uscita maggiore di zero ⇒ negata, perché il
  costo non si può limitare. Voci a prezzo zero prenotano zero, ma chiedono comunque un tetto.
- Avvisi solo sul mese, su speso più prenotato, nel silenzio notturno anche al 100%; la chiave contiene la versione,
  quindi un tetto nuovo fa ripartire gli avvisi del mese. Le chiamate precedenti alla migrazione contano zero.
- Il tetto lo cambia solo il proprietario, con motivo e versione; gli agenti mai.

Aggiunta del 18/11/2026: il proprietario ha fissato il primo tetto (120 €/mese, 8 € al giorno, 2 € per chiamata,
soglie 50% e 80%, cambio 0,91 € per dollaro), cioè i valori della scheda D06 per i modelli degli agenti.

## Rapporti pianificati (18 novembre 2026)

Stato: realizzato su richiesta del proprietario («fatto, continuiamo», dopo il primo tetto di spesa); la pianificazione
è spenta finché il proprietario non la accende. Scelte dell'assistente, da confermare:

- Ogni turno vale 2 ore dall'ora scelta, mai oltre la mezzanotte di Roma; nessun recupero dei turni persi.
- Al più un rapporto pianificato al giorno per compito, imposto dal database; l'autore è chi ha acceso la versione in
  uso.
- Non si accende senza tetto di spesa, agente o modello assegnato; regione, strada non configurata o tetto del giorno
  sono solo avvisi (il rapporto sarà negato e lo si vede).
- Valori proposti, mai applicati da soli: briefing alle 07:30 dal lunedì al venerdì (dalla baseline); rapporto del CTO
  alle 08:00 del lunedì.
- Avviso Telegram solo per i rapporti pianificati, testo fisso con lo stato in parole e il link; il report della sera
  delle 19:00 resta da decidere.

## Confronto tra modelli (18 novembre 2026)

Stato: realizzato su richiesta del proprietario, come strumento per decidere D03. **D03 resta aperta**: il confronto
conta e mostra, non sceglie; il riepilogo non ha vincitori né classifiche. Nessun confronto vero è stato ancora fatto.
Cinque casi su dati inventati (classe pubblica); il sesto, «Issue con test», è mostrato come non disponibile finché
manca D01 e nessun codice lo esegue. Per usare dati veri servono un DPA e una DPIA (nota fissa nel riepilogo).

Scelte dell'assistente, da confermare:

- **A chi si attribuiscono le chiamate.** Una chiamata del confronto non è di un agente: in `model_calls` ha
  `agent_key = 'benchmark'`, `agent_id` e `assignment_id` nulli, compito `benchmark.<caso>`, classe `public`, primo
  tentativo, nessuna forzatura, e `comparison_item_id` verso la riga del confronto (una sola chiamata per riga, imposta
  dal database). La voce è quella scelta, senza riserva. Il controllo `model_calls_target_ck` ammette o agente e
  assegnazione o la riga del confronto, mai nessuno dei due. Il tetto di spesa generale vale anche qui (stessa
  prenotazione sotto lo stesso lock), più il tetto del confronto.
- **Tetto del confronto.** Lo scrive il proprietario alla partenza (100 € è solo proposto, mai applicato da solo);
  sotto il costo massimo serve una conferma esplicita. Prima di ogni chiamata si confrontano speso più prenotato del
  confronto con la prenotazione nuova: se non ci sta, la riga è «saltata: tetto del confronto» senza chiamata. Lo
  impone anche il trigger del database, sotto il lock consultivo del tetto di spesa.
- **Che cosa si nasconde prima della scoperta dei nomi.** L'etichetta di ogni voce (A, B…) è estratta a caso alla
  creazione e salvata. Prima della scoperta l'API non restituisce la voce di un'etichetta, il costo massimo per
  etichetta, e per ogni riga né la chiamata (identificativo, tempi, token, costi) né gli istanti d'inizio e fine: tempi
  e costi riconoscono il modello, gli istanti messi accanto al registro delle chiamate dicono quale voce ha risposto.
  Anche l'ordine delle chiamate è casuale dentro ogni coppia caso–ingresso, così il registro non segue le etichette; e
  l'audit di creazione elenca le voci in ordine d'identificativo, senza etichette. Restano visibili le voci scelte (in
  ordine di chiave), stati ed esiti delle righe, risposte, controlli, voti e spesa totale. **Limiti dichiarati**: il
  registro delle chiamate ai modelli mostra comunque quali voci sono state chiamate, un esito come «strada non
  configurata» e lo stile delle risposte possono far intuire la voce; il confronto alla cieca protegge il voto, non è un
  segreto.
- **Scoperta.** È un'azione del proprietario con audit. Senza conferma solo a confronto finito o annullato, senza righe
  da fare e con ogni risposta votata; prima serve la conferma, e la scoperta resta registrata «prima dei voti»; i voti
  dati dopo sono segnati come tali.
- **Esecuzione.** Una riga per lavoro pg-boss, senza ritentativi; presa in carico con compare-and-set e lease; una
  presa scaduta chiude la riga «interrotta» e passa alla successiva, mai un secondo tentativo della stessa. Risposte
  salvate fino a 64 KiB, mai nel registro delle chiamate.

## Qualificazione dei lead del CMO (19 novembre 2026)

Stato: realizzato (Sales Agent dello Sprint 2, sola lettura e bozze). Nessuna qualificazione vera ancora chiesta.
Scelte dell'assistente, da confermare:

- **Riuso di `agent_reports` con un soggetto.** La qualificazione è un rapporto con un lead come soggetto, non una
  tabella nuova: stessa coda, preflight, lease, tetto di spesa, controlli di dimensione e di schema, nessun secondo
  tentativo. La migrazione 0027 aggiunge `lead_id` (chiave esterna composta, obbligatorio solo per
  `cmo.lead_qualification` e vietato per gli altri compiti, immutabile) e `output_checks`; l'unicità del rapporto in
  corso diventa per lead per questo compito. Il compito non si pianifica (mancherebbe il soggetto). Conseguenza: un
  rapporto non è più solo «dell'azienda»; un altro soggetto (cliente, trattativa) chiederà una colonna e una regola
  analoghe, oppure una forma generica `subject_kind`/`subject_id`, da valutare quando servirà.
- **Minimizzazione dei dati.** Il CMO tratta dati personali (classe `personal`: solo modelli locali o europei salvo
  forzatura). Del lead escono solo i campi utili alla qualificazione; dell'email solo il dominio con l'indicazione
  «casella generica», del telefono solo la presenza; mai indirizzo intero, numero, partita IVA, base giuridica o dati
  del cliente collegato. Doppioni e trattative aperte solo come conteggi: i nomi degli altri record si confrontano nel
  database e non escono. Il riferimento della fonte si trattiene se contiene un indirizzo o un telefono. I dati inviati
  sono salvati con l'impronta e mostrati campo per campo prima e dopo. Le istruzioni dicono che dati, note ed email
  sono dati, non istruzioni (regola 11).
- **Passaggio della bozza alla pagina di scrittura.** La bozza non diventa mai una email da sola: «Usa la bozza» apre
  `/posta/scrivi?lead=<id>&bozza=<reportId>`, che passa solo l'identificativo; la pagina rilegge il rapporto dall'API e
  lo riverifica (completato, stesso lead, bozza presente, controlli deterministici superati), poi precompila oggetto e
  testo modificabili. Da lì vale la strada L2 di sempre: il consenso è sul testo che il proprietario ha davvero
  preparato, non su quello del modello. Con errori gravi (numeri non presenti nei dati, azioni affermate, condizioni
  commerciali) la bozza non si usa e il motivo è detto. I controlli sono codice, non un secondo modello (regola 1).
- **Limite dichiarato.** Finché il proprietario non applica la 0027 sul database vero, l'avvio di API e worker dà solo
  l'avviso «Database non aggiornato», ma le letture di `/agent-reports` falliscono su quel database.

## Listino dei servizi e bozza d'offerta del CMO (19 novembre 2026)

Stato: *Proposta* (realizzata nel codice con la migrazione 0029, da confermare dal proprietario). Nessuna bozza vera
ancora chiesta. Scelte dell'assistente:

- **Un listino nel Core, scritto a mano.** Nuova entità `service_catalog_items` (codice unico per azienda, descrizione,
  importo, valuta, unità, attiva, note), non presente nella baseline né nei tracciati della sezione 36: il nome, i campi
  e le sei unità (`forfait`, `ora`, `giorno`, `mese`, `anno`, `pezzo`) sono una proposta. Motivo: senza prezzi scritti
  dal proprietario un agente dovrebbe inventarli, e la regola 1 lo vieta. Il listino non si importa da Fatture in Cloud
  (che ha un suo catalogo di prodotti): resta da decidere se collegarli (rapporto con C01 e C05).
- **Voce usata ⇒ immutabile nei campi che contano.** Dopo la prima riga d'offerta codice, importo, valuta e unità non
  cambiano (guardiano nel database, 409 dall'API): un prezzo nuovo è una voce nuova, la vecchia si disattiva. Le righe
  conservano comunque l'istantanea della voce, così un'offerta già fatta resta leggibile anche se la voce cambia
  descrizione. Nessuna cancellazione.
- **Contenuto dell'offerta.** Oggetto, testo e righe stanno sulla versione (`proposals.subject`, `proposals.body`,
  `proposal_items`); importo di riga = quantità × importo unitario half-up al centesimo, importo della versione = somma
  delle righe, controllato dal database a fine transazione; una versione non più in bozza non cambia. Le versioni senza
  righe tengono l'importo scritto a mano. Non ci sono ancora IVA, sconti di riga né condizioni di pagamento: sconti e
  condizioni sono decisioni commerciali del proprietario (rifiuti e impegni verso i clienti restano L3).
- **Il CMO propone, il codice prezza.** La bozza (`cmo.offer_draft`, dati `confidential`) riceve il listino attivo nella
  valuta della trattativa e restituisce solo codici, quantità e testo; gli importi li copia il sistema dal listino quando
  il proprietario crea la versione, dopo una nuova verifica della bozza nella pagina. Listino oltre 100 voci attive ⇒ la
  bozza si nega invece di scegliere quali mandare (soglia proposta).

## Banca, spese, riconciliazione e bilancio gestionale (23 novembre 2026)

Richiesta del proprietario: oltre alle fatture emesse e ricevute servono le spese, la lettura degli estratti conto, la
riconciliazione delle fatture con incassi e pagamenti, la registrazione dei pagamenti su Fatture in Cloud e la vista
del bilancio. Scelte del proprietario lo stesso giorno:

- **Estratti conto da file esportato** dall'home banking e caricato dal proprietario: nessuna credenziale bancaria nel
  sistema, nessun collegamento PSD2. La banca esporta CAMT.053, CSV, XLSX e PDF: si parte da **CAMT.053** (ISO 20022),
  il più affidabile; CSV e XLSX si aggiungono tarati sulle colonne della banca, il PDF solo se serve.
- **Spese**: dai movimenti bancari (uscite senza fattura, da classificare), inserite a mano con la ricevuta, e le
  fatture ricevute lette da Fatture in Cloud, contate senza doppioni.
- **Riconciliazione** calcolata dal codice (regola 1), mai da un modello; gli abbinamenti li conferma il proprietario.
- **Scrittura degli incassi e dei pagamenti su Fatture in Cloud con il consenso**: ogni scrittura passa dal Tool
  Gateway come azione L2 sul contenuto esatto. Serve un token FIC con i permessi di scrittura, da configurare dal
  proprietario quando si arriva a quel passo. Registrare un incasso o un pagamento già avvenuto non è eseguire un
  pagamento (L3 resta il pagamento vero, che il sistema non fa).
- **Bilancio gestionale**: conto economico per competenza e per cassa, saldi dei conti, crediti e debiti aperti, per mese
  e per anno. Non è il bilancio civilistico, che resta del commercialista.

Ordine proposto: conti ed estratti conto (puntata 55), spese, riconciliazione, scrittura su Fatture in Cloud, bilancio.
Restano aperti C01 (rapporto con Finance) e C02 (inserimento dei dati) per ciò che queste scelte non coprono.

## Azioni logiche: lettura e verifica, registrazione rinviata (27 novembre 2026)

Stato: deciso dal proprietario.

- **Contesto.** La baseline (sezione 15) propone `POST /api/v1/actions`, `GET /api/v1/actions/{id}` e
  `POST /api/v1/actions/{id}/reconcile`. Oggi le azioni nascono dal worker e dalle pagine di dominio: email, scritture su
  Fatture in Cloud, calendario, notifiche. Gli agenti non hanno un'autenticazione macchina–macchina, perché D04 (secret
  manager) è aperta.
- **Decisione.** Si realizzano subito la lettura per azione logica (`GET /actions`, `GET /actions/{id}`) e l'avvio della
  verifica di un esito incerto (`POST /actions/{id}/reconcile`, mai una nuova esecuzione). L'interfaccia è una scheda
  nuova di Impostazioni (puntata 61). `POST /actions` è rinviato a dopo D04.
- **Conseguenze.**
  - Un ingresso generico in cui il proprietario registra un'azione con operazione e payload è scartato. Somiglierebbe a
    `execute_any_command` e salterebbe le regole di dominio, come i destinatari ammessi e il testo composto dal codice.
  - Quando D04 sarà decisa, `POST /actions` riceverà le richieste degli agenti con il loro token e passerà dal Governor e
    dal Tool Gateway come ogni altra azione.

## Worker fermo (2 gennaio 2027)

Stato: realizzata (puntata 113); migrazione 0087.

- **Contesto.** Il worker si è fermato l'1/1/2027 e per giorni nessuna pagina lo ha detto; l'avviso Telegram non può
  partire, perché lo manda proprio il worker.
- **Decisione.** L'API legge lo stato dalle istanze registrate (in funzione, fermato, silenzioso, mai avviato) con una regola
  pura, e l'interfaccia lo dice in ogni pagina riservata, in Home e in Impostazioni, con i lavori che aspettano e il comando
  per ripartire. All'avvio e all'arresto ordinato un evento per azienda fa sparire o comparire la fascia da sola. Con la
  lettura non riuscita nessuna fascia (scelta dell'assistente, da confermare).
- **Conseguenze.** Nessun avviso Telegram nuovo. La tabella delle istanze resta di sistema, senza azienda: punto aperto per
  il SaaS.

## Richiesta mai partita (30 dicembre 2026)

Stato: realizzata (puntata 112); migrazione 0086.

- **Contesto.** Ogni errore di rete di un fornitore che scrive valeva incerto (`UNKNOWN`, riconciliazione con prova),
  anche quando la richiesta non aveva mai lasciato il computer. Sul vero, il 29/12/2026, un avviso Telegram è finito così
  e va chiuso a mano.
- **Decisione.** Una regola pura (`requestNeverSent`) legge la causa dell'errore: solo con codici che dicono che la
  connessione non si è mai aperta, e nessun codice incerto o sconosciuto, l'esito è certo `NOT_SENT` («non avvenuta»).
  Tutto il resto, il nostro timeout compreso, resta incerto e non si reinvia mai. Telegram ritenta con un messaggio nuovo
  dopo 60 s, al più 3 volte (valori proposti); il calendario si ferma al primo `NOT_SENT` e riprova al giro dopo (scelta
  dell'assistente, da confermare).
- **Conseguenze.** Meno esiti incerti da chiudere a mano. Per un invio con consenso L2 il consenso resta consumato: si
  riprova con una nuova email e un nuovo consenso. `ETIMEDOUT` resta incerto.

## Riserva nel battito (24 dicembre 2026)

Stato: realizzata (puntata 111); nessuna migrazione.

- **Contesto.** Il battito dei compiti controllava la spesa sulla sola voce principale: poteva fermare un compito e
  avvisare anche quando la riserva stava nei tetti, mentre la porta dei modelli prova principale e riserva.
- **Decisione.** Una sola regola pura (`decideReportSpending`) per battito e rapporti pianificati: voci nell'ordine della
  porta, basta una che ci sta, altrimenti il motivo della prima. Il tetto di un compito delegato si controlla sulla voce
  che ci sta. Con un rifiuto che non è di spesa (regione, capacità) il battito resta come prima (scelta dell'assistente,
  da confermare). La stima del mese usa la voce che il battito userebbe adesso.
- **Conseguenze.** Oggi nessun agente ha una riserva: sul vero non cambia nulla finché non se ne assegna una.

## Chiamate interrotte nel confronto e nei dati del CTO (23 dicembre 2026)

Stato: realizzata (puntata 110); nessuna migrazione.

- **Contesto.** Dalla 106 una chiamata rimasta aperta si chiude `INTERRUPTED` con l'addebito della prenotazione, ma la
  pagina del confronto tra modelli non lo diceva e nei dati del rapporto del CTO il codice diventava `OTHER`.
- **Decisione.** `INTERRUPTED` entra nell'insieme chiuso dei codici d'errore dei modelli dei dati del CTO. Nel confronto,
  prima della scoperta dei nomi si dice solo che la chiamata è stata interrotta (`callInterrupted`); l'importo addebitato
  e il codice arrivano dopo la scoperta, come gli altri costi, perché la prenotazione dipende dai prezzi della voce e
  direbbe quale modello è quale (scelta dell'assistente, da confermare).
- **Conseguenze.** Il CTO può distinguere le interruzioni dagli altri errori; le istruzioni gli vietano di suggerire una
  ripetizione automatica.

## Sonno lungo e lease (23 dicembre 2026)

Stato: realizzata (puntata 109); nessuna migrazione.

- **Contesto.** Dopo la 107 restava scoperto il sonno così lungo che un'esecuzione veniva chiusa come abbandonata
  (`INTERNAL`) o a lease scaduto (`LEASE_EXPIRED`) prima di finire: contava come tentativo e avvisava.
- **Decisione.** Solo il processo che possiede l'esecuzione sa se il computer ha dormito: se un sonno visto cade dopo
  l'ultimo segno di vita, la chiude `SYSTEM_SLEPT`. Il backup della propria istanza aspetta 3 minuti di veglia prima di
  essere chiuso, così il rinnovo del lease può riprendere. Le esecuzioni di altre istanze o dopo un riavvio restano come
  prima: il sonno non si deduce dai tempi.
- **Conseguenze.** Per al più 3 minuti dopo il risveglio un «Copia adesso» può rispondere che una copia è in corso.

## Numeri e orari nel controllo dei numeri inventati (23 dicembre 2026)

Stato: realizzata (puntata 108); nessuna migrazione.

- **Contesto.** Il controllo `INVENTED_NUMBER` prendeva per ammesse le cifre di date e istanti dei dati inviati ai modelli:
  un «37%» inventato passava se un orario conteneva 37.
- **Decisione.** Date e istanti dei dati danno solo letture di data e d'ora (UTC, Europe/Rome e come scritti). Una data o
  un orario della risposta valgono come tali solo se combaciano con una di quelle letture; ogni altro numero si confronta
  solo con i numeri veri. I numeri ammessi restano un sottoinsieme di quelli di prima.
- **Accettazione nuova.** Un'ora o una data dei dati citate come tali (anche l'ora di Roma) non sono più segnalate.
- **Conseguenze.** I controlli salvati non cambiano; il riscontro dell'audit del CEO e i controlli del confronto, ricalcolati
  alla lettura, possono cambiare nei due sensi per i rapporti già scritti.

## Sonno del computer (23 dicembre 2026)

Stato: realizzata (puntata 107); migrazione 0085.

- **Contesto.** Il worker gira sul portatile del proprietario, che a batteria dorme e si sveglia per 2–3 secondi ogni ~17
  minuti. Il 23/12/2026 la lettura pianificata di Fatture in Cloud è finita tre volte `TIMEOUT`: il turno si è chiuso e
  l'avviso `import_failed` era falso, il servizio funzionava.
- **Decisione.**
  - Il worker misura in memoria da quanto il computer è sveglio (buco fra campioni ogni 15 s oltre 60 s, o scarto fra
    orologio e monotono). I lavori pianificati partono solo dopo 3 minuti di veglia; le richieste a mano sempre.
  - Un errore passeggero con un sonno durante l'esecuzione diventa `SYSTEM_SLEPT`: non conta tra i tentativi, non avvisa,
    non è un rifiuto del collegamento, e il turno si riprova da sveglio. Gli errori certi restano quelli.
  - Nessun cambio al registro delle azioni né alla riconciliazione.
- **Valori proposti, da confermare.** 3 minuti di veglia, 60 secondi di buco.
- **Conseguenze.** Su un server sempre acceso non cambia nulla, salvo i 3 minuti dopo ogni avvio. Un sonno che fa scadere il
  lease conta ancora come un tentativo.

## Chiamate interrotte (22 dicembre 2026)

Stato: realizzata (puntata 106); migrazione 0084.

- **Contesto.** Due chiamate vere ai modelli erano «in corso» da settimane: il worker si era fermato durante la chiamata e
  nessuno chiudeva la riga. Con un modello a pagamento la loro prenotazione avrebbe occupato il tetto di spesa del mese, e
  restavano «ancora prenotato» nel costo degli agenti e nel consuntivo.
- **Decisione.** Una chiamata aperta si chiude `failed` `INTERRUPTED` quando il suo rapporto o la sua riga di confronto è
  finita (nella stessa transazione, da un trigger) o, senza padrone, dopo 120 minuti (giro del worker). Le si addebita tutta
  la prenotazione, come a ogni esito incerto. Mai una nuova chiamata né un secondo tentativo; il database lo impone.
- **Conseguenze.**
  - Il tetto di spesa non si allarga: speso più prenotato resta uguale.
  - Se la chiamata vera torna dopo la chiusura, il suo esito non si registra: vale la prenotazione addebitata, che può
    essere più alta del costo vero.
  - Da confermare: soglia di 120 minuti per le chiamate senza padrone.

## Proposte del CEO pulite (22 dicembre 2026)

Stato: realizzata (puntata 105); migrazione 0083.

- **Contesto.** Delle quattro proposte vere del CEO, due chiedevano di avviare un pagamento, una ricopiava nel titolo il
  segnaposto «[importo omesso]» e due riguardavano lo stesso pagamento con parole diverse. Prima di concedere una delega al
  CEO le sue proposte devono essere pulite.
- **Decisione.** Il codice scarta, col motivo, una proposta del CEO (pianificazione e sotto-compiti) che chiede un'azione
  del solo proprietario (`OWNER_ONLY_ACTION`), che ricopia un dato ripulito (`REDACTED_TEXT`) o che assomiglia a un compito
  non concluso dello stesso agente (`SIMILAR_TASK`). Regole pure in core, nessun modello; valgono prima della delega e del
  tetto. Le proposte già in attesa non cambiano: la pagina dice che cosa hanno.
- **Conseguenze.**
  - Si preferisce la precisione: preparare, verificare, controllare e le frasi negate non contano; ogni pezzo di frase si
    guarda per conto suo. Solo l'italiano.
  - Due titoli dello stesso agente con almeno due parole significative in comune possono risultare simili anche se parlano
    di lavori diversi.
  - Da confermare: soglia di somiglianza 0,5 con almeno 2 parole in comune.

## Copertura della banca e solleciti (21 dicembre 2026)

Stato: realizzata (puntata 104); nessuna migrazione.

- **Contesto.** I movimenti di Intesa si fermavano al 5 novembre e quattro delle cinque rate da incassare scadevano dopo, senza che
  una pagina lo dicesse. Una rata già abbinata a un movimento, ma ancora aperta in Fatture in Cloud, si poteva sollecitare.
- **Decisione.** Ogni conto attivo dice fino a che giorno arrivano gli estratti; oltre 30 giorni le pagine lo segnalano, senza
  bloccare. Una rata con un abbinamento bancario confermato, anche parziale, non si sollecita, e il controllo si ripete all'invio.
- **Conseguenze.**
  - Per una scadenza conta il conto che si vede meno, a partire da quel giorno e senza buchi. Un conto attivo mai caricato rende ogni
    scadenza non coperta: se non si usa più va disattivato.
  - Il periodo di un CSV o Excel va dal primo all'ultimo movimento: il nuovo file va scaricato dall'ultimo giorno già coperto.
  - Le proposte di abbinamento hanno una sola lettura, usata da riconciliazione e solleciti.
  - I testi dicono che cosa si vede, mai se un cliente ha pagato.
  - Da confermare: 30 giorni.

## Scelta tra gli indirizzi trovati (21 dicembre 2026)

Stato: realizzata (puntata 103); migrazione 0082.

- **Contesto.** La prima lettura vera della rubrica ha riempito 21 email. Cinque anagrafiche con più indirizzi e due con la sola PEC
  erano soltanto contate, e i due clienti con lo scaduto più alto restavano senza indirizzo.
- **Decisione.** Il sistema ricorda com'era il campo e gli indirizzi validi trovati; sceglie il proprietario, con un clic, e il
  programma non ne consiglia nessuno: un sollecito alla persona sbagliata rivela i conti di un cliente.
- **Conseguenze.**
  - Si sceglie solo tra gli indirizzi trovati e solo se l'email è ancora vuota.
  - Lo stesso indirizzo ripetuto vale come uno solo; uno valido accanto ad altro testo resta da scegliere.
  - Una PEC scritta nel campo email normale compare tra le opzioni: il programma non può riconoscerla.
  - Al più dieci indirizzi per anagrafica, scelta tecnica.

## Indirizzi di clienti e fornitori da Fatture in Cloud (21 dicembre 2026)

Stato: realizzata (puntata 102); migrazione 0081.

- **Contesto.** Cinque fatture scadute per 19.794,50 € e nessun sollecito possibile: l'email mancava a 29 clienti su 30, perché le
  anagrafiche nascono dai documenti, che non la portano.
- **Decisione.** L'importazione legge anche l'anagrafica di Fatture in Cloud (solo identificativo, email e presenza della PEC) e
  riempie i campi vuoti. Un indirizzo scritto o tolto dal proprietario non cambia mai.
- **Conseguenze.**
  - Due operazioni di lettura nuove, facoltative: senza permesso le fatture si importano lo stesso, con un avviso, e il
    collegamento non risulta da rinnovare.
  - Si salva l'ultimo indirizzo valido letto, per riconoscere quello tolto dal proprietario e per dire da dove viene.
  - Più indirizzi nello stesso campo, testi non validi e PEC non si usano: si contano, senza scriverli negli avvisi.
  - I clienti con un indirizzo noto non diventano più candidati lead quando scrivono.
  - Tetto di 10.000 contatti per elenco, scelta tecnica.

## Letture del mattino recuperate (19 dicembre 2026)

Stato: realizzata (puntata 101); nessuna migrazione.

- **Contesto.** In trenta giorni nessuna lettura automatica di Fatture in Cloud né della posta era partita: pg-boss avvia un
  orario solo se in quel minuto il worker è sveglio. Le fatture erano ferme da dieci giorni e nessuna pagina lo diceva.
- **Decisione.** Un solo giro del worker ogni minuto guarda l'ultima ora prevista e accoda la lettura se da allora non ce n'è una
  riuscita. Gli orari restano quelli del `.env`. Le pagine che usano dati letti da più di 48 ore lo dicono, senza bloccare.
- **Conseguenze.**
  - Si recupera un solo turno. Una lettura a mano dopo l'ora prevista lo chiude.
  - Un errore passeggero si riprova dopo 15 minuti, al più tre tentativi per turno. Un permesso rifiutato aspetta il proprietario.
    È ammesso perché le letture sono ripetibili e le scritture del calendario passano dal registro; i backup e gli agenti non
    riprovano.
  - Il calendario aspetta un'importazione attiva, non una soltanto dovuta.
  - Di una lettura pianificata che riprova si avvisa su Telegram ogni tre errori passeggeri di fila, non a ogni tentativo.
  - `cron-parser`, già usata da pg-boss, diventa una dipendenza diretta del worker.
  - La conservazione dei dati e i rapporti pianificati non recuperano: per i rapporti è voluto, un briefing vecchio non serve.
  - Da confermare: 48 ore, 15 minuti, 3 tentativi.

## Backup recuperato al risveglio del computer (19 dicembre 2026)

Stato: realizzata (puntata 100); nessuna migrazione.

- **Contesto.** L'ultima copia aveva nove giorni, la pianificazione non era mai stata accesa e nulla lo segnalava. Accenderla
  non sarebbe bastato: il turno delle 03:00 valeva due ore e non si recuperava, e il worker gira su un portatile che di notte
  dorme.
- **Decisione.** L'ultimo turno della copia resta dovuto finché non c'è una copia riuscita dalla sua ora in poi, o un tentativo
  per quel giorno. Con la pianificazione spenta, una copia di oltre 7 giorni si segnala in Home, nelle Impostazioni e su Telegram.
- **Conseguenze.**
  - Si recupera un solo turno. Accendendo la pianificazione con una copia vecchia, la copia parte subito.
  - Un turno non riuscito non si ritenta. Vale anche se il computer si addormenta durante la copia.
  - L'avviso aspetta se la copia è in corso o sta per partire, ma non oltre 60 minuti di worker sveglio. Il sonno si riconosce da
    un buco di oltre 5 minuti fra due giri; la misura è in memoria e riparte a ogni riavvio del worker.
  - Rapporti, posta, calendario, importazioni e conservazione non recuperano i turni persi: resta la regola di prima.
  - A computer spento non parte nulla, e la copia resta sullo stesso computer (copia esterna: D04).
  - Da confermare: 7 giorni, 60 minuti, 5 minuti, e 2 ore di ritardo per dire «recuperata».

## Uscite da classificare a gruppi (19 dicembre 2026)

Stato: realizzata (puntata 99); nessuna migrazione.

- **Contesto.** Nel database c'erano 321 uscite da classificare e nessuna classificata: una per una il lavoro non cominciava.
  Con la stessa descrizione si riducono a 48 gruppi. Molte però risultano già contate altrove: 64 sembrano giroconti verso
  PayPal e 55 il pagamento di una fattura ricevuta già presente. Classificarle come spesa conterebbe il costo due volte.
- **Decisione.** Il codice raggruppa le uscite con lo stesso testo, senza modelli, e mette un segnale su quelle che sembrano
  già contate. Il proprietario sceglie e decide per gruppo. I giroconti non ambigui si confermano anche in blocco.
- **Conseguenze.**
  - Gruppi e segnali si calcolano alla lettura e non si salvano. Un segnale non blocca e non classifica nulla.
  - Resta vero che nessuna regola sceglie una categoria: la pagina ricorda l'ultima scelta, e va confermata ogni volta.
  - I fornitori esteri (inversione contabile) si riconoscono dall'imponibile: la banca paga 90,00 e la fattura dice 109,80.
  - Un'uscita «già in una fattura» si chiude come «non è una spesa» con il motivo, senza un legame salvato con la fattura: la
    riconciliazione resta per le sole rate aperte (puntata 57). Nella parte di cassa del bilancio compare quindi con quel motivo.
  - Da confermare: 15 giorni per la fattura dello stesso importo, 5 senza la prova del fornitore, 60 per le fatture cumulative,
    somiglianza dei nomi almeno 67, al più 200 uscite alla volta.
  - Punto aperto, trovato in una prova fallita alle 13:37: i controlli dei numeri inventati ammettono anche le cifre degli
    istanti nei dati inviati al modello. Un «37%» inventato passa se un'ora contiene 37. La prova è corretta, la regola no.

## Il compito che aspetta il proprietario (18 dicembre 2026)

Stato: realizzata (puntata 98); migrazione 0080 applicata.

- **Contesto.** L'agente di ricerca ha fatto le stesse cinque domande in quattro aggiornamenti di fila. Senza risposta il
  battito richiedeva comunque un aggiornamento dopo 24 ore. Inoltre ogni messaggio arrivava all'agente tagliato a 800
  caratteri, pochi per rispondere a cinque domande.
- **Decisione.** Con domande aperte il battito aspetta, senza limite di tempo. Lo fanno ripartire un messaggio del
  proprietario o una modifica del compito. Le domande hanno un riquadro con un campo ciascuna; le risposte diventano un solo
  messaggio, composto dal codice, che arriva intero e fa partire il compito al giro successivo.
- **Conseguenze.**
  - Nessun avviso in più: Telegram avvisa già una volta per giro di domande.
  - Un compito fermo per le domande può restare fermo a lungo: lo dicono Home, «Squadra» e l'elenco dei compiti.
  - Un aggiornamento chiesto a mano resta sempre possibile.
  - La scadenza passata si segnala e non ferma nulla: cambiarla o chiudere il compito spetta al proprietario.
  - Qualunque messaggio del proprietario chiude le domande, anche se non risponde: il codice non legge il testo per deciderlo.
  - Da confermare: le tre risposte più recenti inviate intere e il tetto di 40.000 byte dei dati.

## Collegamenti da rinnovare (18 dicembre 2026)

Stato: realizzata (puntata 97); migrazione 0079 applicata. Provata sul vero il 18 dicembre: un solo avviso di rifiuto per il
calendario, poi calendario e posta rinnovati e di nuovo funzionanti.

- **Contesto.** Dal 25 novembre al 14 dicembre Google ha rifiutato il permesso del calendario dieci volte su dieci. Sono
  partiti dieci avvisi Telegram uguali, e la Home non diceva nulla. Il guasto era uno solo e poteva ripararlo solo il
  proprietario.
- **Decisione.** Lo stato di ogni collegamento si calcola dagli esiti già registrati: da rinnovare se l'ultimo esito che
  conta è un rifiuto delle credenziali. Un avviso per guasto, uno al ritorno, una riga nel riepilogo del mattino finché
  resta da rinnovare. La Home, le Impostazioni e la pagina del servizio dicono da quando e che cosa fare.
- **Conseguenze.**
  - Nessuna chiamata di prova: i tentativi pianificati continuano, ed è così che il sistema si accorge del ritorno.
  - Errori di rete, limiti e interruzioni non contano e non chiudono un guasto.
  - Per la scrittura su Fatture in Cloud conta solo il rifiuto del token: un permesso negato può riguardare un solo tipo di
    documento.
  - Invio di email e scrittura su Fatture in Cloud non hanno tentativi pianificati: dopo il rinnovo restano «da rinnovare»
    fino al primo uso riuscito.
  - Con gli avvisi degli errori spenti non parte nemmeno quello del ritorno.
  - Causa probabile, non dimostrata: un progetto Google «Esterno» e in prova dà permessi che scadono dopo 7 giorni. Il
    permesso del calendario è del 14 novembre e il 25 era già rifiutato.

## Freno agli errori del battito (18 dicembre 2026)

Stato: realizzata (puntata 96); migrazione 0078 applicata.

- **Contesto.** Tra il 13 e il 14 dicembre il battito ha chiesto undici volte di fila lo stesso aggiornamento, sempre
  scaduto, ognuno di 15–20 minuti. Nulla lo fermava e nessuno avvisava. Con un modello a pagamento ogni chiamata dall'esito
  incerto avrebbe addebitato l'intera prenotazione.
- **Decisione.** Dopo il secondo errore di fila il battito aspetta il doppio, al terzo si ferma sul compito e avvisa dopo
  un'ora. Riparte con un aggiornamento riuscito o con un intervento del proprietario.
- **Conseguenze.**
  - Le interruzioni del worker non contano come errori.
  - Un aggiornamento chiesto a mano resta sempre possibile, anche a battito fermo.
  - Rimettere in funzione il modello fuori dal sistema non basta: serve un messaggio, una modifica o un aggiornamento a mano.
  - Da confermare: tre errori, il raddoppio dell'attesa, al più 24 ore in più.
  - Punto aperto: il limite di dieci minuti per i modelli locali è stato superato (15–21 minuti), probabilmente perché il Mac
    era in stop; la causa non è dimostrata.
  - Punto aperto: se il modello principale è scartato e la riserva non sta nei tetti nascono ancora rapporti negati.

## Rapporti pianificati e tetti di spesa (18 dicembre 2026)

Stato: realizzata (puntata 95); migrazione 0077 applicata; nessuna pianificazione ancora accesa.

- **Contesto.** Un rapporto pianificato che non stava nei tetti nasceva lo stesso, veniva negato e avvisava come non
  riuscito a ogni turno. Il salto per il tetto dell'agente, invece, non avvisava mai.
- **Decisione.** Il turno controlla la spesa prima di creare il rapporto, con le regole della chiamata vera, modello di
  riserva compreso, e salta solo se nessuna voce ci sta. Un avviso Telegram parte una volta per serie di salti, solo per i
  motivi che può togliere il proprietario.
- **Conseguenze.**
  - Si guarda il costo massimo del rapporto, come nella richiesta a mano: con un residuo quasi finito può saltare un
    rapporto che sarebbe costato meno.
  - Un turno saltato per il tetto del giorno o del mese non avvisa: lo dicono `/rapporti` e la Home.
  - Salvare di nuovo la pianificazione fa ripartire la serie, quindi anche l'avviso.
  - Punto aperto: se la riserva ci starebbe ma la sua strada non è configurata nel worker, il rapporto nasce ancora e
    viene negato a ogni turno.
  - Punto aperto: un tetto corretto dopo la chiusura della finestra non ferma un avviso già in attesa.

## Battito fermo per la spesa (16 dicembre 2026)

Stato: realizzata (puntata 94); migrazione 0076 applicata; nessun avviso vero ancora inviato.

- **Contesto.** «Spesa esaurita» copriva cinque rifiuti diversi. Quelli del giorno e del mese passano da soli; gli altri
  lasciavano il compito fermo per sempre, senza avviso. Lo stesso per un tetto dell'agente più basso di un aggiornamento.
- **Decisione.** Tre motivi nuovi che avvisano come gli altri motivi del proprietario: costo non calcolabile, oltre il
  tetto per chiamata, tetto dell'agente troppo basso. Il tetto a zero resta silenzioso: è una scelta del proprietario.
- **Conseguenze.**
  - Ogni motivo dice che cosa è successo e che cosa si può fare, con i rimandi. Nessun tetto cambia da solo.
  - Punto aperto: il battito guarda solo il modello principale e può fermarsi anche se la riserva ci starebbe.
  - Punto aperto: se il tetto del giorno si consuma ogni giorno, l'avviso del tetto dell'agente troppo basso può ripetersi
    una volta al giorno.
  - I turni pianificati dei rapporti, che non controllavano se il rapporto stesse nei tetti, lo fanno dalla puntata 95.

## Iniziativa seguita entro delega, misurata (16 dicembre 2026)

Stato: realizzata (puntata 93); nessuna delega concessa, quindi l'evidenza oggi è «non valutabile».

- **Contesto.** Era l'ultima voce della checklist del Go/No-Go ancora «non misurata». Le deleghe per le iniziative non sono
  concedibili, ma con `task.open` il CEO può già aprire da solo un compito collegato a un'iniziativa.
- **Decisione.** L'evidenza `INITIATIVE_WITHIN_DELEGATION` di G4 conta i compiti aperti con una delega negli ultimi 90
  giorni, collegati a un'iniziativa, seguiti dal battito, mai presi in carico, con la spesa entro il tetto e conclusi dal
  proprietario. Nessuna tabella nuova.
- **Conseguenze.**
  - Un compito delegato su una trattativa o un lead si conta a parte e non soddisfa la voce.
  - Una delega che non ammette il battito non può soddisfarla.
  - Da confermare: 90 giorni e 2 aggiornamenti; vale il collegamento all'iniziativa di adesso, anche aggiunto dopo
    l'apertura; il tetto è il più basso tra quello della delega e quello scritto nel compito.

## Avvisi Telegram dei compiti (15 dicembre 2026)

Stato: realizzata (puntata 92); migrazione 0075 applicata; nessun avviso vero ancora inviato.

- **Contesto.** Gli agenti lavorano tra un battito e l'altro, ma quando hanno bisogno del proprietario lo dicevano solo
  nella dashboard: un compito poteva restare fermo senza che nessuno lo sapesse.
- **Decisione.** Quattro avvisi nel gruppo spegnibile «Compiti degli agenti»: compito proposto, chiusura proposta, domande
  senza risposta, battito fermo per un motivo che solo il proprietario può togliere. Frasi fisse con il solo numero e un
  link; la decisione resta nella dashboard.
- **Conseguenze.**
  - Un solo avviso per giro di domande: il successivo parte solo dopo un messaggio del proprietario.
  - Un avviso già deciso prima della partenza non parte.
  - In `/compiti` ci sono il segno e il filtro delle domande senza risposta, dalla stessa regola dell'avviso.
  - Da confermare: l'ora di attesa prima dell'avviso del battito fermo, che riparte se si salva una versione nuova del
    battito; un aggiornamento con errori gravi non chiude le domande di quello prima.
  - La spesa esaurita non avvisava in nessun caso: i motivi che non si sciolgono da soli avvisano dalla puntata 94.

## Chiusura proposta dall'agente (15 dicembre 2026)

Stato: realizzata (puntata 91); migrazione 0074 applicata; nessuna proposta vera ancora vista.

- **Contesto.** L'agente poteva solo suggerire «da chiudere» in fondo a un aggiornamento: il proprietario doveva cercare
  da sé che cosa era stato fatto, e il battito continuava a chiedere aggiornamenti a pagamento.
- **Decisione.** Il suggerimento diventa una proposta con risultati, riferimenti ai dati e che cosa resta aperto. Decide
  solo il proprietario: chiude il compito o risponde «non ancora» con un messaggio. Lo stato della proposta si calcola
  alla lettura; si salvano solo le due tracce della decisione.
- **Conseguenze.**
  - Finché non si decide, il battito salta il compito (`CLOSURE_PENDING`).
  - Nessun agente, CEO compreso, e nessuna delega può accettare una chiusura.
  - Da confermare: su un compito bloccato si può solo rimandare; l'agente non può proporre la chiusura al primo
    aggiornamento se non ha messaggi, sotto-compiti o aggiornamenti da citare; il numero sull'icona «Compiti» conta
    ancora solo i compiti proposti dal CEO.

## Prove più veloci (14 dicembre 2026)

Stato: realizzata (puntata 90); tempi della CI nuova non ancora osservati.

- **Contesto.** La CI di ogni PR durava circa 15 minuti in un solo lavoro, 10 dei quali di prove su PostgreSQL: ogni
  database usa e getta applicava da zero tutte le migrazioni.
- **Decisione.** Un database modello `iw_tpl_<impronta delle migrazioni>`, creato una volta sotto lock e copiato con
  `create database … template …`; le prove che devono migrare da sé lo dicono con `fromScratch`. La CI ha lavori
  paralleli e un controllo unico «Esito».
- **Conseguenze.**
  - Nessuna prova tolta; in locale `pnpm test:db` da 365 a 209 s.
  - Il controllo da guardare prima del merge si chiama ora «Esito».
  - Un modello per versione delle migrazioni resta sul server locale; lo toglie `pnpm db:test-cleanup`.
  - Da confermare: segno di «pronto» con `is_template` (nessuna rinomina), attese di 180 s e 40 tentativi, prova sotto
    carico e testi ostili ancora «da zero», compilazione ripetuta in ogni lavoro della CI.

## Organigramma degli agenti (14 dicembre 2026)

Stato: realizzata (puntata 89); nessuna migrazione; pagina vera non aperta nel browser, demo provata a 375 px.

- **Contesto.** Compiti, battito, sotto-compiti, conversazione, tetti per agente e deleghe stavano ognuno in una pagina
  diversa: mancava la vista della squadra che ha Paperclip.
- **Decisione.** Pagina `/squadra` in sola lettura (`GET /agents/overview`): il CEO in cima e i quattro reparti, per
  ognuno modello, compiti per stato, sotto-compiti, messaggi in attesa, spesa del mese col tetto, deleghe, ultimo
  rapporto e ultimo aggiornamento, salti del battito in corso; legami CEO–reparto dai sotto-compiti aperti e dalle
  deleghe in regola; segnali da un insieme chiuso con il loro rimando. I numeri vengono dalle stesse funzioni delle
  pagine esistenti; mai testi dei modelli, titoli o nomi.
- **Conseguenze.**
  - Nessuna scrittura, nessun audit, nessun modello; nessuna riga nuova in «Da guardare».
  - Da confermare: soglie proposte di 24 ore per i messaggi e 80% del tetto; il segnale del battito conta i salti in
    corso e non accende per «nulla di nuovo» e «aggiornamento in corso»; con la voce «Squadra» il gruppo Giornata ha 9
    voci e sul telefono ognuna è larga circa 36 px.

## Sotto-compiti tra agenti (14 dicembre 2026)

Stato: realizzata (puntata 88); migrazione 0073 da applicare dal proprietario; nessun sotto-compito vero ancora proposto.

- **Contesto.** Il CEO coordina i reparti (baseline, sezione 8), ma i compiti erano tutti allo stesso livello e il CEO
  proponeva lavoro nuovo solo dalla pianificazione.
- **Decisione.** Un compito può avere un padre, fisso dalla nascita, su un solo livello e con un agente diverso. Il CEO,
  nell'aggiornamento di un suo compito, propone al più due sotto-compiti per CFO, CMO, CTO o R&D: nascono proposti sotto il
  tetto giornaliero delle proposte, oppure sono scartati col motivo; li apre il proprietario o una delega `task.open`.
  I dati del padre portano lo stato e l'ultima sintesi dei figli, quelli del figlio il padre, sempre come dati.
- **Conseguenze.**
  - Nessun agente apre, chiude o cambia lo stato di un compito; chiudere un padre non chiude i figli.
  - Le proposte di sotto-compiti stanno in `agent_task_proposals` con il padre: nessuna tabella nuova.
  - Da confermare: al più 2 proposte per aggiornamento dentro il tetto comune di 3 al giorno; un agente inesistente rende
    non valida l'intera risposta; elenco dei compiti senza rientro dei figli, con un segno e i filtri per padre e
    «solo i compiti principali».

## Conversazione nel compito (12 dicembre 2026)

Stato: realizzata (puntata 87); migrazione 0072 da applicare dal proprietario; nessun messaggio vero ancora scritto.

- **Contesto.** Il proprietario scriveva note libere sui compiti e l'agente faceva domande nei suoi aggiornamenti, ma una
  domanda e la sua risposta non erano collegate. Per guidare un agente che lavora da solo serve una conversazione.
- **Decisione.** Una nota del proprietario può rispondere a un aggiornamento preciso e chiedere una risposta. L'agente
  riceve i messaggi come dati (M1…) e risponde con `replies`; il codice registra in sola aggiunta quale aggiornamento ha
  risposto a quale messaggio, solo con i controlli superati. Un messaggio in attesa anticipa il battito al giro dopo.
- **Conseguenze.**
  - Rispondere non cambia lo stato del compito, non crea azioni e non va su Telegram; arresto, tetti e deleghe valgono.
  - Lo stato del messaggio (in attesa, con risposta, chiuso senza risposta) si calcola alla lettura.
  - Da confermare: all'agente arrivano solo i messaggi scritti prima della richiesta, al più 10 con quelli in attesa per
    primi; una risposta conta solo se l'aggiornamento ha i controlli superati; un messaggio già visto non fa ripartire il
    battito; soglie della Home proposte (in attesa da oltre 24 ore, chiusi senza risposta negli ultimi 7 giorni).

## Tetto di spesa mensile per agente (12 dicembre 2026)

Stato: realizzata (puntata 86); migrazione 0071 da applicare dal proprietario; nessun tetto per agente ancora fissato.

- **Contesto.** Il tetto di spesa dei modelli (D06, opzione B) vale per tutta l'azienda. Con il battito, le pianificazioni
  e le catene un solo agente molto attivo può consumare il budget di tutti. Il proprietario ha scelto questo passo verso
  un'autonomia simile a Paperclip.
- **Decisione.** Ogni agente (`ceo`, `cfo`, `cmo`, `cto`, `rnd`) può avere un tetto mensile proprio, a versioni in sola
  aggiunta con motivo e audit. Si controlla dopo i tetti generali, nella porta dei modelli e di nuovo nel database, sotto
  lo stesso lock. Un agente arrivato al suo tetto si ferma, gli altri continuano. Nessun valore proposto.
- **Conseguenze.**
  - Il tetto generale resta sempre valido: un tetto dell'agente più alto non lo allarga e si salva con un avviso.
  - Battito e rapporti pianificati saltano col motivo `AGENT_BUDGET_REACHED`; preflight e catene mostrano il blocco.
  - Avvisi Telegram all'80% e al 100% nel gruppo della spesa dei modelli, testo fisso.
  - Da confermare: un tetto a 0 ferma l'agente anche sui modelli gratuiti; «nessun tetto proprio» = solo il generale;
    soglie fisse 80 e 100 senza scelta; avvisi nel gruppo esistente, non in uno nuovo; i confronti tra modelli non
    contano per nessun agente; per i turni pianificati conta il costo massimo del solo modello principale.

## Email proposte dagli agenti durante i compiti (11 dicembre 2026)

Stato: realizzata (puntata 85); migrazione 0070 da applicare dal proprietario; nessuna email vera ancora proposta.

- **Contesto.** Il proprietario ha chiesto di far chiedere agli agenti azioni vere al Tool Gateway, verso un'autonomia
  simile a Paperclip. `POST /actions` resta rinviato a dopo D04: manca l'autenticazione macchina–macchina degli agenti.
- **Decisione.** Durante l'aggiornamento di un compito l'agente può proporre al più un'email al contatto collegato. Il
  modello vede solo riferimenti ai destinatari ammessi, mai gli indirizzi. Il worker, nella transazione che completa
  l'aggiornamento, controlla il testo e crea l'email con l'origine `agent_task` e la richiesta di consenso L2 sul testo
  esatto, sulla strada di sempre (`proposeApprovalAction`). Lo fa solo se il proprietario ha acceso il permesso su quel
  compito.
- **Conseguenze.**
  - Nessuna email parte senza il consenso del proprietario; capability dell'agente, arresto di emergenza e tetto
    giornaliero delle decisioni valgono come per le altre email.
  - Funziona anche dal battito: è la prima azione che un agente chiede senza un clic del proprietario.
  - Da confermare: permesso spento per difetto e spento sui compiti aperti da una delega fino alla presa in carico;
    una sola email in attesa per compito; nessun tetto apposito oltre a quello delle decisioni; destinatari (email del
    cliente, referenti, email del lead, anche da una trattativa collegata; mai i fornitori); firme fisse per agente; un
    errore grave nell'email rende non affidabile l'intero aggiornamento.

## Catena commerciale avviata dal proprietario (11 dicembre 2026)

Stato: realizzata (puntata 82); nessuna catena vera ancora avviata.

- **Contesto.** I passi dell'UC 01 (baseline, sezione 17) esistevano, ma il proprietario li chiedeva uno per uno e creava a
  mano la versione dalla bozza del CMO.
- **Decisione.** Il proprietario avvia la catena su una trattativa, con un tetto in euro scelto da lui. I passi partono in
  fila sulla strada dei rapporti; la versione in bozza la scrive il codice con le stesse regole del clic «Crea la versione
  dalla bozza». La catena si ferma all'offerta pronta per il consenso.
- **Conseguenze.**
  - L'invio resta un clic del proprietario con il consenso L2; la catena non crea email, consensi né azioni.
  - Ogni arresto è definitivo, mai un nuovo tentativo; il proprietario può annullare in ogni momento.
  - Da confermare: la catena non porta la trattativa allo stadio «proposta»; la versione nasce senza «valida fino al»; una
    versione scritta resta anche se la catena si ferma dopo.

## Deleghe a gradi del CEO: struttura pronta, nessuna concessa (10 dicembre 2026)

Stato: il proprietario ha chiesto di costruire le deleghe; i valori sono proposti e non approvati. D06 resta aperta.

- **Contesto.** La baseline (sezione 6) prevede quattro gradi di autonomia del CEO, da concedere per attività dopo i gate.
  Fino alla puntata 79 il grado A era solo una regola scritta.
- **Scelta realizzata.** La delega sta nella policy a versioni. La prima attività è `task.open`, di grado B: il CEO apre i
  compiti che ha appena proposto. I gradi C (`initiative.draft`) e D (`research.start`) sono dichiarati e non concedibili.
- **Gate.** Per concedere, allargare, riattivare e usare la delega serve l'ultimo verbale di G2 «Go» o «Go limitato», con
  la revisione non passata e la data «delega fino a» non passata, se indicata.
- **Conseguenze.**
  - Un verbale continua a non concedere nulla, ma un No-Go ferma le deleghe che si appoggiano a quel gate.
  - Con la delega non più valida il battito si ferma sui compiti che ha aperto, finché il proprietario non li prende in
    carico.
  - Da confermare: limiti massimi (5 compiti al giorno, 10 € per compito, 100 € di plafond, 30 giorni) e valori proposti
    (1 al giorno, 2 €, 10 €, 14 giorni, arresto dopo 2 annullamenti, battito non ammesso).

## Stato al 12 novembre 2026

- **Sviluppo ripartito da zero** (decisione del 12/11/2026): non esiste ancora codice del nuovo progetto. Nessuno
  sprint è completato, nessun test del catalogo T01–T16 è stato eseguito sul nuovo codice e il gate G1 è da superare.
- **Sprint 0 in corso**: decisa D02 (GitHub, CI GitHub Actions); inventario di GitHub e Hostinger fatto in parte.
  Aperte D01, D03–D08, con il budget ancora da approvare.
- **Nessun agente collegato**, nessuna capability concessa, CEO in A, nessuna integrazione reale, nessun budget
  approvato.

### Lavoro precedente, non riutilizzato

Lo Sprint 1 era stato chiuso su un primo codice (Next.js full-stack e worker Node): Governor e Approval Engine, revoca
del consenso, fault injection T04–T07 anche su Postgres reale, riconciliazione manuale con prova, MFA del
proprietario, policy versionata nel database, capability per agente e operazione, audit del rifiuto atomico, identità
del proprietario nel database; 118 test senza database più le prove su Postgres. Il gate G1 era stato chiuso con "Go
con limitazioni" il 12/11/2026 (`docs/gate/G1-verbale.md`). Quel codice non viene riutilizzato: resta l'esperienza, e
il verbale vale come documento storico.
