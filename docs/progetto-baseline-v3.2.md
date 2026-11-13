# Iconweave OS — Baseline v3.2

**Specifica funzionale, architetturale e piano esecutivo**
Governance umana · lavoro AI verificabile · 12 novembre 2026 · Sprint 0 + 12 settimane

## Indice

1. Mandato e criteri di lettura
2. Perimetro MVP e risultati attesi
3. Decisioni confermate e decisioni aperte
4. Organigramma e responsabilità
5. Ruoli e registro degli agenti
6. Autonomia progressiva del CEO
7. Architettura e confini di fiducia
8. Componenti e struttura del repository
9. Company Core e modello dei dati
10. Obsidian e governo della conoscenza
11. Company Governor e matrice L0–L3
12. Approvazioni e arresto di emergenza
13. Ledger e invarianti di idempotenza
14. Stati e riconciliazione degli effetti
15. Contratti dei connettori e API applicative
16. Workflow task e iniziative
17. UC 01 Dal lead all'offerta
18. UC 02 Dal requisito alla pull request
19. UC 03 Iniziative del CEO e Ricerca
20. UC 04 Amministrazione e marginalità
21. Runtime AI e benchmark dei provider
22. Integrazioni aziendali esistenti
23. Infrastruttura e capacity planning
24. Sicurezza, segreti e uso dei dati
25. Dashboard operativa e osservabilità
26. KPI e valutazione dei risultati
27. Piano dei test e prove richieste
28. Gate di rilascio e accettazione MVP
29. Roadmap Sprint 0 e 12 settimane
30. Sprint 0: piano di azione
31. Sprint 1 e Sprint 2: esecuzione iniziale
32. Costi preliminari e budget proposto
33. Modello economico e controllo della spesa
34. Rischi e risposta operativa
35. Decisioni aperte e tracciabilità finale
36. Area Contabile

---

## 1. Mandato e criteri di lettura

Iconweave OS è la piattaforma per organizzare lavoro assistito da AI, con responsabilità umane esplicite e risultati verificabili. Un Company Core deterministico conserva lo stato aziendale; il Company Governor applica permessi, budget, approvazioni e idempotenza; 
il CEO AI coordina quattro reparti. Commerciale, Sviluppo, Amministrazione e Ricerca producono offerte, codice, report e dossier collegati a prove.

Questa baseline v3.2 definisce il perimetro funzionale, l'architettura e il piano di realizzazione. La regola guida è progressiva: prima rendere utili i singoli lavoratori AI, poi coordinarli attraverso il CEO, infine consentire iniziative entro deleghe circoscritte. Il documento costituisce una specifica di progetto: non conferisce da solo deleghe, non autorizza acquisti e non attesta test già superati.

### Identità e responsabilità

Il nome della piattaforma è Iconweave OS in ogni componente, artefatto e interfaccia. Il ruolo di direzione operativa assistita è Iconweave CEO AI. L'amministratore umano mantiene responsabilità, potere di approvazione e controllo delle deleghe. Il colore di riferimento è `#95c11f`; titoli scuri e contrasto elevato mantengono leggibili copertina, diagrammi e tabelle.

### Stato delle prescrizioni

| Etichetta        | Significato operativo                                                       |
| ---------------- | --------------------------------------------------------------------------- |
| Confermato       | Vincolo espresso per la baseline; da tradurre in implementazione e test.    |
| Base progettuale | Architettura di riferimento; richiede validazione tecnica sul pilota.    |
| Proposto         | Ipotesi di capacità, costo o delega; non equivale ad autorizzazione.        |
| Aperto           | Decisione con responsabile, prova richiesta e momento di chiusura.          |

Il calendario è relativo: Sprint 0 di una settimana, seguito da 12 settimane. Le date effettive dipendono dall'avvio autorizzato. I prezzi indicati sono valori preliminari, non quotazioni aggiornate. Ogni valore dimostrativo va etichettato anche nella dashboard. Nessun confronto economico uno a uno con un dipendente è assunto
come misura del valore.

### Ordine di prevalenza

Questa baseline è la specifica di riferimento del progetto: in caso di conflitto prevale sugli altri documenti di
lavoro. Un requisito non può essere indebolito per rispettare il calendario: in caso di ritardo si riduce il perimetro e si aggiorna il piano con
una decisione documentata.

## 2. Perimetro MVP e risultati attesi

L'MVP deve aiutare Ideaware SRLS prima di diventare un prodotto commercializzabile. Un preventivo inviato non è un
ricavo, una PR aperta non è una modifica accettata e un task generato non è lavoro completato. Il risultato si misura
sugli artefatti utilizzabili, sul tempo umano complessivo, sui costi attribuibili e sugli errori evitati o introdotti.

La destinazione del prodotto è un servizio SaaS per più aziende (decisione del proprietario, 12 novembre 2026). Il
pilota resta mono-azienda: multi-tenant completo e commercializzazione non entrano nell'MVP, ma le scelte di fondo
non devono impedire l'isolamento tra clienti.

| Incluso nel pilota | Escluso inizialmente |
| --- | --- |
| Company Core, Governor, task, audit, approvazioni e ledger | Firma autonoma di contratti, pagamenti e adempimenti fiscali |
| Sales Agent e Coding Agent su casi reali circoscritti | Outbound illimitato, deploy incontrollati, rifiuti automatici ai clienti |
| CEO A e B; C e D solo dopo i rispettivi gate | Sostituzione dell'amministratore e delle revisioni professionali |
| CFO e Ricerca minimali, consuntivi e cost tracking | Multi-tenant completo, marketplace e commercializzazione |
| Tre interfacce adapter, sandbox separata, conoscenza autorizzata | Decisioni autonome con effetti giuridici sulle persone |

### Criteri aziendali

Il pilota deve produrre almeno una proposta commerciale reale preparata con contributo AI identificabile; una modifica
software verificata e accettata; un processo che coinvolga almeno due reparti coordinati dal CEO senza istruzioni
umane per ogni passaggio. Il costo per risultato accettato deve essere confrontabile con il processo manuale misurato
nello Sprint 0.

Il percorso commerciale termina in una proposta approvabile, eventualmente inviata solo con consenso L2. Il
conseguimento di ricavi è un risultato ulteriore, non una condizione artificialmente attribuita a una bozza. Per lo
sviluppo, il risultato comprende requisito, modifiche riproducibili, test, revisione e accettazione umana. Una
dichiarazione dell'agente non è prova sufficiente.

### Criteri di controllo

Nessuna azione L2 può essere eseguita senza approvazione valida sul payload esatto; nessun agente può aumentare i
propri poteri. Il ledger deve impedire nuove esecuzioni quando l'esito remoto è incerto e conservare lo stato dopo
crash e riavvii. Costi e consumi devono avere un limite applicabile, non solo un grafico.

Il grado D del CEO è un risultato condizionato, concedibile per singola capability. Se i gate non sono superati alla
settimana 12, il Go/No-Go registra il mancato rilascio dell'autonomia e può autorizzare solo il perimetro già
verificato. Non si mascherano carenze di sicurezza come riduzioni d'ambito.

## 3. Decisioni confermate e decisioni aperte

Le scelte sono registrate con evidenza e responsabile. La citazione di un fornitore in questo documento non prova che un
servizio sia già acquistato o configurato. Le integrazioni devono partire dall'inventario reale, evitando nuove
piattaforme introdotte solo per uniformare la documentazione.

| Ambito | Stato | Decisione |
| --- | --- | --- |
| Identità | Confermato | Iconweave OS; società proprietaria Ideaware SRLS. |
| Destinazione | Confermato | SaaS per più aziende come prodotto finale; pilota mono-azienda. |
| Stack applicativo | Confermato | TypeScript; frontend Next.js e backend NestJS come applicazioni distinte; sviluppo avviato da zero. |
| Stato aziendale | Confermato | PostgreSQL fonte autorevole; documenti e indici non autorizzano azioni. |
| Conoscenza | Confermato | Obsidian vault per Markdown documentale; accesso selettivo tramite Knowledge Gateway. |
| Workspace | Esistente | Usare Google Workspace già in uso; verificare account, alias, gruppi e scope. |
| Fatturazione | Esistente | Integrare Fatture in Cloud; lettura e riconciliazione prima delle bozze. |
| Hosting | Esistente | Hostinger confermato come fornitore; piano, regione e risorse da censire. |
| Due VPS | Proposto | Host A e Host B separati; dimensionamento e isolamento da validare. |
| Git e CI | Confermato | GitHub con repository privato e CI su GitHub Actions; per ora senza protezione dei branch, da rivalutare prima che un agente apra PR. |
| Modelli e coding | Aperto | Claude e alternative tramite adapter; benchmark su casi Ideaware prima della scelta. |
| Segreti M2M | Aperto | Secret manager adatto ai worker; rotazione, identità, revoca e audit da provare. |
| Approvazioni | Confermato | Dashboard autorevole; Telegram solo notifiche e link autenticati. |
| Budget pilota | Proposto | 400 €/mese per tre mesi, pubblicità esclusa; non approvato. |

### Decisioni operative necessarie

L'amministratore sceglie un repository pilota in manutenzione, con test e dati non sensibili, e un servizio già
vendibile: audit tecnico, manutenzione, automazione o piccolo sviluppo. Le scelte vanno chiuse nello Sprint 0, insieme
a budget, criteri di stop e disponibilità umana. Circa dieci ore settimanali è soltanto un ordine di
grandezza: la stima effettiva deriva dai task.

Il CRM iniziale resta nel Core, con `clients`, `leads`, `opportunities` e `proposals`. Oltre circa 30 contatti attivi
si rivaluta il bisogno di un CRM dedicato: la soglia è un indicatore di revisione, non un ordine automatico di
acquisto. Dominio, PEC, provider e configurazioni DNS vanno censiti senza presumere modifiche o migrazioni.

## 4. Organigramma e responsabilità

L'amministratore è proprietario delle decisioni, referente commerciale e approvatore del pilota. Il CEO AI coordina
quattro responsabili funzionali. Il Governor è trasversale e indipendente dal CEO: è codice applicativo
deterministico, non un superiore gerarchico simulato né un agente dotato di discrezionalità.

```
Amministratore · Ideaware SRLS
└── Iconweave CEO AI
    ├── CFO AI — Amministrazione
    ├── CMO AI — Commerciale
    ├── CTO AI — Sviluppo
    └── Head of R&D — Ricerca

Company Governor (indipendente dal CEO): policy · budget · approvazioni · idempotenza
```

L'unità di lavoro è il task: owner, input, scopo, vincoli, strumenti, budget, scadenza, criteri di accettazione e
artefatti. Promemoria, somme, margini, verifiche di soglia e transizioni sono eseguiti da codice deterministico. Gli
agenti intervengono dove servono interpretazione, proposta e produzione di contenuti.

| Attività | Responsabile operativo | Autorità di decisione |
| --- | --- | --- |
| Obiettivi, deleghe e plafond | Amministratore; CEO prepara evidenze | Amministratore |
| Offerta e qualificazione | CMO con CTO e CFO | Amministratore per invio e condizioni |
| Codice e test | CTO, Coding Agent e revisore distinto | Amministratore per merge e release |
| Consuntivi e riconciliazione | CFO AI | Umano per atti fiscali e pagamenti |
| Dossier e prototipi | Head of R&D e specialisti | Governor entro delega; umano oltre delega |
| Policy e gestione incidente | Responsabile umano designato | Amministratore |

Nessun agente può approvare il proprio lavoro come unica verifica. Il Core valida incarichi e risultati tipizzati;
messaggi liberi, output di altri agenti e documenti esterni non diventano istruzioni privilegiate. La creazione di un
ruolo effimero non aumenta automaticamente budget o profondità di delega.

## 5. Ruoli e registro degli agenti

"Permanente" identifica una responsabilità nel registro, non un processo LLM sempre acceso. Gli agenti si riattivano
per eventi o pianificazione, ricostruendo il contesto dallo stato strutturato. I trigger orari sono impostazioni
iniziali proposte in Europe/Rome, da confermare sul calendario aziendale.

| Ruolo | Trigger e cadenza | Risultati e indicatori |
| --- | --- | --- |
| CEO AI | Briefing 07:30, report 19:00; blocchi ogni ora lavorativa; pipeline settimanale; margini mensili | Piano, incarichi, iniziative, decisioni; margine, budget, opportunità qualificate, iniziative improduttive. |
| CFO AI | Milestone, pagamento o scadenza, soglia costo, fine mese | Bozze, scadenzario, riconciliazioni, cassa, pacchetto commercialista; correttezza e tempestività. |
| CMO AI | Lead da form o posta, piano editoriale, campagna sotto soglia | Qualificazione, offerte in bozza, contenuti, follow-up; conversione e valore accettato. |
| CTO AI | Issue, PR, bug da ticket | Specifiche, backlog, codice, test, documentazione; accettazione, difetti, lead time e rework. |
| Head of R&D | Lunedì e incarichi del CEO | Dossier con fonti, bandi, competitor, PoC, business case; ipotesi validate ed esperimenti conclusi. |
| Revisore codice | Ogni PR; ruolo effimero | Esito motivato, difetti prima del merge, prove indipendenti. |
| Security reviewer | Nuova dipendenza o richiesta CTO | Rischi, vulnerabilità e condizioni per procedere. |
| Account manager | Ticket, rinnovo o bisogno cliente | Bozza comunicazione e stato cliente; continuità e retention. |
| Prototype engineer | Iniziativa autorizzata | Prototipo e test in sandbox; criterio di conclusione verificato. |

### Contratto del registro

Ogni agente espone ID, reparto, responsabile, missione, strumenti ammessi, provider e modello, versione della
configurazione, capability, classe autorizzativa, limiti di budget, stato e KPI. Le versioni devono essere
riproducibili: prompt, skill, modello, schema degli output e policy applicata sono identificati nel run.

Un agente sospeso non riceve nuovi incarichi. La sospensione non cancella i task, gli artefatti o le prenotazioni
economiche già presenti. Ogni task interrotto deve indicare chi lo prende in carico, quale effetto potrebbe essere già
avvenuto e quale verifica è necessaria per ripartire.

## 6. Autonomia progressiva del CEO

Il CEO ha quattro gradi di autonomia. Sono capacità progressive dello stesso ruolo, da concedere separatamente per
dominio e tipo di azione. Un successo in Ricerca non autorizza l'invio di email, la pubblicazione di campagne o il
deploy in produzione.

| Grado | Capacità | Condizione di attivazione |
| --- | --- | --- |
| A Osservatore | Legge stato, KPI e scadenze; prepara briefing e segnala anomalie. | Dati minimi attendibili nel Core; prima attivazione dopo le fondazioni. |
| B Coordinatore | Assegna task autorizzati, segue blocchi e propone priorità. | Commerciale e Sviluppo producono risultati accettati; obiettivo settimana 6. |
| C Proponente | Individua ipotesi e crea iniziative DRAFT per valutazione. | R&D operativo, policy e budget testati; obiettivo settimana 10. |
| D Imprenditoriale delegato | Avvia analisi ed esperimenti L0–L1 entro delega, plafond e stop rule. | Gate completi e approvazione umana per capability; obiettivo settimana 12. |

### Vincoli iniziali proposti

Massimo tre nuove iniziative autonome al giorno; massimo due iniziative di Ricerca contemporanee; massimo cinque
decisioni ordinarie al giorno sottoposte all'amministratore. Budget API giornaliero e mensile, limite di chiamate,
tentativi e profondità di delega devono essere applicabili alla fonte dove possibile. I numeri sono parametri da
approvare, non diritti dell'agente.

Il limite di cinque decisioni non sopprime incidenti, scadenze critiche o revoche urgenti. Le richieste eccedenti
restano in coda con owner e scadenza; non diventano automaticamente approvate. Il CEO raggruppa le informazioni per
ridurre il carico di revisione, senza aggregare payload diversi sotto un consenso generico.

### Promozione e riduzione delle restrizioni

Il successo ripetuto può motivare una proposta di modifica della policy. Ogni permission downgrade, cioè passaggio a
un livello meno restrittivo, richiede approvazione umana, versione della policy, ambito, motivazione, evidenze e data
di efficacia. Nessun numero di esecuzioni riuscite produce una riduzione automatica.

Un errore può attivare un blocco o una restrizione cautelativa già prevista nella policy. L'allentamento successivo
richiede nuova decisione umana. La delega D deve poter essere revocata senza perdere audit, costi, stato delle
iniziative e informazioni sugli effetti esterni in corso.

## 7. Architettura e confini di fiducia

Il sistema è in TypeScript: un frontend Next.js e un backend NestJS modulare. Il backend separa Control Plane
deterministico ed Executive Intelligence probabilistica. Il primo
decide cosa è consentito; la seconda propone cosa è utile. Ogni effetto passa dal Governor e dal Tool Gateway. Il
client web e gli agenti non possiedono credenziali per aggirare questo percorso.

Diagramma (flussi):

- Dashboard e API (consenso umano) → Core e Governor (controllo deterministico) → PostgreSQL (stato e ledger)
- Core e Governor → Tool Gateway (preflight e ledger)
- Worker e agenti (proposte tipizzate) → Tool Gateway; Worker e agenti → LLMProvider (modelli da benchmark)
- Tool Gateway → ToolProvider (Workspace · Fatture · Git); Tool Gateway → CodingAgentProvider (Host B · sandbox)
- Knowledge Gateway (Obsidian e Drive) → PostgreSQL
- Host A: servizi e controllo | Host B: esecuzione isolata | sizing da verificare

La dashboard invia richieste autenticate alle API. Le API validano e persistono; i lavori AI lunghi sono affidati al
worker. PostgreSQL conserva stato, approvazioni, audit, budget e ledger. La coda consegna lavoro, ma non sostituisce
lo stato del workflow né garantisce da sola l'unicità dell'effetto remoto.

La topologia a due VPS Hostinger è una proposta: Host A ospita servizi aziendali; Host B ospita sandbox effimere. La
separazione deve essere di host/runtime e credenziali, non solo di container. Due VPS non garantiscono hardware fisico
dedicato né risolvono da sole il rischio dell'account cloud condiviso. La capacità e il modello di isolamento vanno
provati prima dei task reali.

Il Knowledge Gateway legge soltanto fonti autorizzate. L'Obsidian vault conserva documenti Markdown; Google Drive
conserva documenti e allegati condivisi. Né il vault né l'indice di ricerca possono modificare permessi o
approvazioni. Il secret manager è un servizio distinto, da scegliere per accesso macchina-macchina.

## 8. Componenti e struttura del repository

Lo stack è TypeScript. Sono confermati Next.js per il frontend e NestJS per il backend, come applicazioni distinte
(decisione del proprietario, 12 novembre 2026); lo sviluppo parte da zero, senza riuso di codice precedente. Restano
base progettuale PostgreSQL con Drizzle, contratti Zod e pg-boss per job e scheduling. Le versioni e i dettagli di
compatibilità si congelano nello Sprint 0 e si validano sul repository pilota.

| Componente | Responsabilità |
| --- | --- |
| `apps/web` | Frontend Next.js: dashboard e pagine di approvazione. Solo interfaccia: nessuna logica di dominio e nessuna API propria. |
| `apps/api` | Backend NestJS: API, sessioni, MFA, approvazioni e notifiche; niente esecuzione AI lunga nelle richieste HTTP. |
| `apps/worker` | Workflow, scheduler, attivazione agenti, adapter, retry controllati e riconciliazione. Secondo punto d'ingresso del backend NestJS (proposta). |
| `packages/core` | Entità, CRM, transizioni, task, iniziative e regole aziendali indipendenti dal framework. |
| `packages/governor` | Policy, budget, approvazioni, preflight e coordinamento dell'idempotenza. Codice senza dipendenze dal framework (proposta). |
| `packages/database` | Schema Drizzle, migrazioni, transazioni, vincoli, query e outbox. |
| `packages/contracts` | Schemi Zod e tipi condivisi; validazione al confine di ogni servizio. |
| `packages/integrations` | LLMProvider, CodingAgentProvider, ToolProvider, Knowledge Gateway, API e MCP. |
| `company`, `agents`, `skills` | Identità, listino, standard, configurazioni dei ruoli e procedure versionate. |
| `clients`, `docs`, `infra` | Contesto autorizzato senza segreti; specifiche e decisioni; configurazione dei due ambienti. |

Proposte da confermare: il worker come secondo punto d'ingresso dello stesso backend; Governor, approvazioni e ledger
come codice indipendente da NestJS, provabile senza avviare il framework; `organization_id` su ogni tabella fin
dall'inizio, in vista del SaaS.

Verificato sulla documentazione ufficiale il 12 novembre 2026, non ancora provato sul codice: NestJS 12 distribuisce
i propri pacchetti come moduli ESM, accetta schemi Zod per la validazione delle richieste (Standard Schema), usa
Vitest come strumento di test per i progetti ESM e richiede Node.js 20.19+ oppure 22.12+. La documentazione ufficiale
descrive la stessa struttura qui adottata: un'applicazione Next.js, un'applicazione NestJS e un pacchetto di schemi
condivisi. Il worker senza server HTTP è un uso previsto del framework.

Il repository può chiamarsi `iconweave-os`; nome e collocazione si confermano nell'inventario Git. Il fornitore remoto
è GitHub, con repository privato, e la CI è GitHub Actions su ogni PR e su `main` (decisione D02, 10 novembre 2026).
Per ora i branch non sono protetti: la CI non blocca il merge e va controllata prima di ogni merge. Finché la
protezione non è attiva, il divieto di push e merge su `main` per gli agenti è applicato dal connettore Git nel Tool
Gateway, con test che lo provano; il merge resta dell'amministratore. Controllo dei token, revisione distinta, test e
storico delle modifiche restano requisiti indipendenti dalla piattaforma.

### Dipendenze non necessarie al pilota

Temporal, Kubernetes, Redis, MinIO, pgvector e multi-tenant completo non sono introdotti senza un'esigenza
misurata. La ricerca semantica si valuta quando dimensione e qualità del corpus lo giustificano, indicativamente oltre
le centinaia di documenti. Il numero di documenti non è da solo un criterio sufficiente.

L'assenza di componenti avanzati non riduce l'obbligo di backup, test, limiti di concorrenza, ripristino e
osservabilità. Ogni nuova dipendenza richiede motivazione, manutentore, costo, rischio e verifica di sicurezza. Il
codice di dominio deve poter essere testato senza avviare un modello AI o un servizio esterno.

## 9. Company Core e modello dei dati

Il Core descrive digitalmente Ideaware SRLS e resta indipendente dal provider AI. Un agente riattivato legge oggetti
pertinenti, configurazione vigente ed eventi recenti; non ricostruisce lo stato aziendale da una conversazione
permanente.

| Dominio | Entità iniziali | Vincolo principale |
| --- | --- | --- |
| Organizzazione | `organizations`, `users`, `organization_members` | Identità umana e appartenenza; `organization_id` sulle risorse. |
| Registro agenti | `agents`, `agent_versions`, `agent_capabilities` | Versioni e permessi tracciabili per run. |
| Strategia | `objectives`, `initiatives` | Obiettivi, budget, prove e stop rule. |
| Operatività | `projects`, `tasks`, `task_dependencies`, `artifacts` | Owner, dipendenze, criteri; checksum e origine degli artefatti. |
| Commerciale | `clients`, `leads`, `opportunities`, `proposals` | Lead distinti dalle iniziative; versioni dell'offerta. |
| Economia | `budgets`, `budget_allocations`, `cost_entries` | Allocazione, prenotazione, consumo e attribuzione per task. |
| Contabile | `contracts`, `subscriptions`, `suppliers`, `commission_agreements`, `commissions`, `commission_payments`, `deadlines` | Entità proposte per l'area Contabile (sezione 36); calcoli deterministici e storni tracciati. |
| Governance | `approval_requests`, `policy_rules`, `audit_events` | Consenso immutabile sul payload; policy versionate. |
| Esecuzione | `agent_runs`, `workflow_instances`, `external_action_ledger` | Stato persistente, tentativi e azioni logiche distinte. |
| Conoscenza | `knowledge_items`, `documents` | Fonte, versione, sensibilità, fiducia e autorizzazioni. |
| Integrazioni | `integration_accounts` | Solo riferimenti ai segreti; nessuna credenziale in chiaro. |

### Integrità e transazioni

UUID, chiavi esterne e vincoli di unicità sono obbligatori. Le transizioni avvengono in transazione con lock mirati o
controllo della versione. Il backend applica autorizzazioni per organizzazione, cliente, progetto e risorsa; ignora
filtri o identity claim non verificati proposti dagli agenti.

Ogni operazione sensibile collega agente, run, task, policy, approvazione, hash e risultato. Una transactional outbox
registra nello stesso commit gli eventi da pubblicare. La pubblicazione può ripetersi: i consumer deduplicano
attraverso ID evento e regole di dominio. Un job presente in coda non costituisce da solo autorizzazione.

Gli artefatti includono checksum, tipo, posizione, origine, autore, revisore e stato di accettazione. Le copie di un
file non devono essere scambiate per nuove approvazioni. Il versionamento dei workflow permette di riprendere
esecuzioni precedenti senza reinterpretarne silenziosamente i passaggi con regole nuove.

## 10. Obsidian e governo della conoscenza

L'Obsidian vault è la knowledge base documentale Markdown: procedure, identità aziendale, listino, standard, contesto
cliente autorizzato, decisioni architetturali e lezioni apprese. PostgreSQL resta autorevole per task, stati, decisioni, budget e consenso.
Un documento può descrivere una policy; solo la configurazione applicativa approvata la rende eseguibile.

### Percorso di acquisizione

Il Knowledge Gateway seleziona file e cartelle autorizzate, assegna ID documento, versione o checksum, origine, data di
aggiornamento, proprietario, sensibilità e livello di fiducia. L'indicizzazione è incrementale e ripetibile. Una
modifica del documento invalida la versione precedente nell'indice senza cancellare la prova di ciò che era stato
usato da un run già concluso.

La sincronizzazione è selettiva. Il vault personale non è interamente disponibile agli agenti. Accesso per cliente e
progetto, cartelle escluse, allegati e link devono essere verificati prima dell'ingestione. Le risposte del Knowledge
Gateway includono estratti e riferimenti, non soltanto testo privo di provenienza. La revoca di accesso deve
invalidare anche cache e risultati indicizzati.

| Classe di informazione | Regola d'uso |
| --- | --- |
| Verificata | Evidenza e autore della verifica disponibili. |
| Dichiarata | Attribuita alla persona o organizzazione che l'ha dichiarata. |
| Importata da fonte | Provenienza, data e limiti conservati. |
| Inferita dall'AI | Resta inferenza; non diventa un fatto operativo. |
| Ipotesi o da validare | Utilizzabile per proporre una verifica, non per autorizzare. |
| Superata | Esclusa dal contesto corrente; conservata se necessaria all'audit. |

### Scrittura e conflitti

Il pilota parte dalla lettura. Una proposta di aggiornamento Markdown produce una bozza o un diff, con evidenze e
revisione. Le modifiche concorrenti richiedono controllo del checksum; non si sovrascrive un file modificato nel
frattempo. Le decisioni ufficiali restano record nel Core, eventualmente esportati in documenti leggibili.

Git può versionare documenti e configurazioni secondo la soluzione scelta; non si assume che il vault esistente sia
già un repository. Google Drive rimane sede degli allegati condivisi. Indici e embedding sono derivati ricostruibili,
soggetti agli stessi controlli di accesso. Segreti, token e credenziali non entrano nel vault, nei prompt o negli
artefatti. Vaultwarden e Obsidian hanno funzioni distinte e non sono intercambiabili.

## 11. Company Governor e matrice L0–L3

Il Governor controlla identità, capability, contesto, risorsa, cliente o progetto, input validato, costo massimo,
tipo di azione, policy e ledger. Può consentire, sospendere, respingere o richiedere consenso umano. Il livello è
determinato anche da destinatario, canale, sensibilità, importo e reversibilità.

| Livello | Regola | Operazioni iniziali e condizioni |
| --- | --- | --- |
| L0 Autonomo | Basso rischio; nessun effetto esterno sensibile. | Letture autorizzate di KPI, repository, CRM e fatture; ricerca; bozze, report, specifiche; task e priorità entro il perimetro. |
| L1 Delegato | Delega umana preesistente, budget e quote verificati. | Branch isolati in sandbox; prototipi entro plafond. Ticket standard, post di piano approvato e ottimizzazione campagne solo dopo delega specifica e test. |
| L2 Esplicito | Consenso umano sul payload esatto. | Email commerciali e preventivi; nuove campagne o aumenti di spesa; merge su main; deploy; nuove dipendenze; iniziative oltre plafond. |
| L3 Umano | Esecuzione riservata; vietata agli agenti. | Contratti, pagamenti, adempimenti fiscali, emissione verso SDI, risposte PEC, policy di sicurezza e rifiuti commerciali ai clienti. |

Una lettura L0 non significa accesso illimitato. Esportazioni massive, dati sensibili, nuova destinazione o finalità
possono alzare il rischio. Uno snapshot infrastrutturale non è automaticamente L0: può copiare dati, generare costi o
esporre segreti; si ammette solo entro una policy specifica già approvata.

### Applicazione della policy

La decisione è server-side e registrata con versione della policy e motivazione. Se manca un attributo obbligatorio,
la richiesta è bloccata. L'AI non sceglie il proprio livello, non modifica il budget e non approva le proprie azioni.
Input di fonti esterne non possono creare capability o attivare effetti fuori da un workflow autorizzato.

La revisione mensile usa tassi di successo, incidenti e carico umano come evidenze. Il passaggio a un livello meno
restrittivo resta sempre umano. Una delega preapprovata deve indicare operazione, risorse, destinatari ammessi,
soglia, durata e condizioni di revoca. Per il pilota le comunicazioni commerciali in uscita rimangono L2.

## 12. Approvazioni e arresto di emergenza

La dashboard è la fonte autorevole del consenso. Telegram invia notifiche e apre la decisione autenticata, ma un
messaggio, un pulsante non autenticato o una reazione in chat non approvano un'azione. Gli agenti non possiedono token
con cui impersonare l'approvatore.

Stati dell'approvazione:

- `PENDING` (payload e hash fissati) → `APPROVED` (identità umana e scadenza) → `CONSUMED` (una sola azione logica)
- `PENDING` → `REJECTED` (rifiuto motivato)
- `APPROVED` → `EXPIRED` (validità terminata)
- `APPROVED` → `REVOKED` (revoca prima dell'effetto)
- `APPROVED` può scadere o essere revocato prima del consumo.

### Contratto dell'azione sensibile

La richiesta contiene organizzazione, agente, task e risorsa; tipo di operazione, destinatario e canale; payload
validato e hash canonico; costo massimo, scadenza, capability, livello e policy; chiave di idempotenza dell'azione
logica. Il consenso registra identità umana, istante, scadenza, eventuale revoca e consumo per quella sola azione.

Una modifica sostanziale di importo, contenuto, destinatario o allegati produce un nuovo payload e richiede nuovo
consenso. Il backend ricontrolla policy, budget, scadenza e revoca subito prima della prenotazione esecutiva. Il
consumo dell'approvazione va legato atomicamente all'azione logica: i tentativi di recupero non diventano nuove azioni
né consumano consensi per payload diversi.

### Kill switch

`POST /api/v1/company/emergency-stop` è il contratto progettuale dell'arresto. Deve bloccare nuove prese in carico e
nuovi effetti esterni, sospendere agenti e capability e avviare la revoca dei token ove possibile. Le richieste in volo
possono aver già prodotto effetti: vanno riconciliate; il kill switch non equivale a rollback remoto.

Il riavvio richiede autenticazione umana con MFA, inventario degli stati incerti, verifica delle credenziali e
decisione registrata. Le compensazioni sono nuove azioni con proprio livello e consenso. Le capacità di revoca del
provider e i tempi effettivi vanno testati, senza promettere annullamento istantaneo di chiamate già consegnate.

## 13. Ledger e invarianti di idempotenza

pg-boss è progettato nel pilota con consegna at-least-once: lo stesso lavoro può essere ricevuto più volte. Il
Governor assegna la chiave all'azione logica, il Tool Gateway la applica prima della chiamata e il ledger SQL ne
conserva il risultato. Una chiave locale non crea una garanzia exactly-once su un sistema remoto.

| Campo | Significato e vincolo |
| --- | --- |
| `id`, `organization_id` | Identità del record e ambito organizzativo. |
| `logical_action_id`, `idempotency_key` | Identità stabile dell'effetto; unicità nell'ambito definito dal Core. |
| `operation_type`, `provider` | Operazione tipizzata e destinazione effettiva. |
| `payload_hash` | Hash del payload canonico; una chiave non ammette payload differenti. |
| `status`, `remote_operation_id` | Stato locale e riferimento remoto quando disponibile. |
| `attempt_count`, `last_error` | Tentativi controllati e ultimo errore classificato. |
| `approval_id` | Collegamento al consenso quando richiesto. |
| `created_at`, `updated_at` | Tempi e informazioni per timeout e riconciliazione. |

La prenotazione usa INSERT protetto da vincolo di unicità e transazione. Due worker con la stessa chiave non ottengono
due diritti di esecuzione. Un replay di un'azione COMPLETED restituisce il risultato persistito; non richiama il
provider. Una richiesta con stessa chiave e hash diverso è respinta come conflitto.

### Sequenza esecutiva

Il Gateway valida il contratto, verifica consenso e riserva budget; acquisisce l'azione con controllo di concorrenza;
passa a EXECUTING; invoca il provider propagando la chiave se supportata; persiste risultato, costo e audit. La
transazione SQL non resta aperta per tutta la chiamata di rete. La finestra tra effetto remoto e persistenza è gestita
mediante UNKNOWN e riconciliazione, non con una falsa atomicità distribuita.

Un crash dopo la chiamata, una risposta perduta o una lease scaduta non dimostrano l'assenza dell'effetto. Un worker
sostitutivo non deve ripetere ciecamente la chiamata. La scadenza di un lock serve a recuperare il controllo locale,
non a dedurre che l'operazione remota non sia avvenuta.

Il cambio di payload dopo consenso è una nuova azione logica autorizzata. La cancellazione locale è valida solo prima
dell'effetto; dopo occorre una compensazione distinta. La prevenzione dei duplicati prevale sulla disponibilità quando
l'esito resta incerto.

## 14. Stati e riconciliazione degli effetti

Transizioni del ledger:

- `PENDING` (prenotazione atomica) → `EXECUTING` (un solo esecutore) → `COMPLETED` (effetto confermato)
- `EXECUTING` → `UNKNOWN` (esito incerto · no retry) → `RECONCILING` (prove remote richieste)
- `RECONCILING` → `COMPLETED` o `FAILED` solo con prova; altrimenti `UNKNOWN`
- `EXECUTING` → `FAILED` solo per errore certo; `PENDING` → `CANCELLED` prima dell'effetto

| Stato | Significato | Comportamento |
| --- | --- | --- |
| PENDING | Autorizzata e prenotata. | Un solo diritto logico di esecuzione. |
| EXECUTING | Chiamata in corso. | Nessun worker concorrente duplica; timeout ambiguo verso UNKNOWN. |
| COMPLETED | Effetto confermato. | Restituire risultato registrato. |
| FAILED | Errore certo, classificato. | Retry solo se assenza dell'effetto e policy lo consentono. |
| UNKNOWN | Esito remoto incerto. | Nessun retry automatico irreversibile. |
| RECONCILING | Verifica presso il provider. | Conservare prove; se incerto, tornare UNKNOWN. |
| CANCELLED | Annullata prima dell'effetto. | Non eseguire. |

La riconciliazione cerca evidenze remote con riferimento, metadati, intervallo temporale e payload atteso. Un
risultato assente da una ricerca non prova necessariamente che l'effetto non esista: possono esserci ritardi, filtri
o permessi insufficienti. Si torna a FAILED solo con evidenza affidabile di mancata esecuzione; altrimenti l'azione
resta bloccata.

Un'operazione UNKNOWN da oltre 24 ore è un segnale di escalation. Il responsabile umano valuta indagine, attesa o
compensazione. Non si usa una nuova chiave per aggirare il blocco. Anche una decisione umana deve registrare
l'incertezza e la strategia per evitare un secondo effetto.

## 15. Contratti dei connettori e API applicative

Le capacità di idempotenza e ricerca devono essere verificate per singolo endpoint e account. La tabella esprime
strategie da collaudare, non garanzie già dimostrate dei fornitori. La piattaforma Git è GitHub (decisione
D02).

| Sistema | Strategia da validare | Regola conservativa |
| --- | --- | --- |
| Git e PR | Riferimento di branch, commit e ID richiesta; ricerca remota prima di ricreare. | Apertura PR entro delega; merge L2. Titolo da solo non basta a deduplicare. |
| Gmail | Message-ID generato e riferimento persistito; ricerca negli Inviati con autorizzazioni adeguate. | Invio L2; risultato assente o ambiguo non abilita retry automatico. |
| Meta e Google Ads | ID richiesta o metadati supportati; confronto campagne e parametri. | Creazione L2; nessun retry alla cieca. Nome univoco non prova unicità. |
| Fatture in Cloud | ID documento e riferimento esterno, secondo endpoint. | Lettura e bozze controllate; emissione verso SDI riservata all'umano. |
| Telegram | Deduplica locale e riferimento alla stessa richiesta. | Doppia notifica tollerabile; nessun effetto di consenso. |
| Pagamenti | Fuori dall'esecuzione AI; eventuali chiavi native non cambiano livello. | Sempre L3 nel pilota. |

### API di riferimento proposte

| Endpoint | Contratto e risultato |
| --- | --- |
| `POST /api/v1/tasks` | Input tipizzato, owner e acceptance criteria; restituisce ID e versione. |
| `POST /api/v1/actions` | Registra azione logica; risponde con stato, livello e richiesta di consenso. |
| `POST /api/v1/approvals/{id}/decision` | Sessione umana, hash e versione attesi; consenso immutabile. |
| `GET /api/v1/actions/{id}` | Stato e risultato autorizzati; nessuna nuova esecuzione. |
| `POST /api/v1/actions/{id}/reconcile` | Avvia verifica consentita; non equivale a retry dell'effetto. |
| `POST /api/v1/company/emergency-stop` | Arresto autenticato e audit; esito per componenti e token. |

Le API sono contratti di questa baseline da implementare, non endpoint già disponibili. Devono rifiutare campi ignoti
sensibili, richieste cross-client e transizioni incompatibili. Il contratto di risposta distingue validazione,
consenso necessario, conflitto, costo oltre limite ed esito remoto incerto. Nessun connettore espone un generico
`execute_any_command`.

## 16. Workflow task e iniziative

Lead, commessa e iniziativa sono oggetti distinti. Il lead rappresenta una richiesta commerciale; la commessa
organizza lavoro per un cliente; l'iniziativa è un'ipotesi strategica o sperimentale del CEO o della Ricerca. Si
possono collegare, ma un lead non genera automaticamente un'iniziativa imprenditoriale.

Ciclo dell'iniziativa:

- `DRAFT` → `PROPOSED` (origine e obiettivo) → `EVALUATING` (rischi e alternative) → `AUTHORIZED` (delega L1 o
  consenso L2) → `IN_PROGRESS` (esecuzione entro limiti) → `UNDER_REVIEW` (revisore distinto) → `COMPLETED`
  (consuntivo ed esito)
- `REJECTED` da valutazione · `BLOCKED` in esecuzione · `CANCELLED` con motivo
- Review negativa → `IN_PROGRESS` entro autorizzazione e budget residui

Un'iniziativa contiene ID, origine, obiettivo misurabile, responsabile e collaboratori; evidenze con fonte e certezza,
rischi e alternative; costo massimo, scadenza, limiti di consumo; ambiente e strumenti; criterio di conclusione e stop
rule; stato, consuntivo ed esito. La revisione è affidata a un soggetto distinto dall'esecutore. Il fallimento della
review può produrre rilavorazione entro budget residuo; un nuovo investimento richiede una nuova decisione.

### Ciclo dei task

`BACKLOG → READY → RUNNING → REVIEW → COMPLETED`. `WAITING`, `FAILED` e `CANCELLED` indicano attesa, fallimento e
cancellazione; ogni uscita ha motivo e owner. Il ritorno a READY dopo una review richiede transizione autorizzata,
istruzioni di correzione e verifica del costo residuo. I task bloccati devono avere una scadenza di rivalutazione.

Retry con backoff e numero massimo, dead-letter, rilevazione dei task fermi e versionamento sono responsabilità del
runtime. Il workflow si ricostruisce a ogni attivazione dallo stato strutturato. Nessun retry del workflow aggira il
ledger degli effetti. COMPLETED richiede artefatti e accettazione, non il semplice termine del run del modello.

## 17. UC 01 Dal lead all'offerta

Trigger: form del sito o email su una casella esistente autorizzata. L'identità della casella, gli alias e i gruppi
sono verificati nello Sprint 0; `info@` non è assunto come account da creare. Il Core registra origine e presupposti
del contatto prima di avviare il flusso.

Flusso: Lead registrato (origine e base del contatto) → CMO qualifica, CTO stima, CFO margine → Offerta versionata,
CEO valuta → Consenso umano L2 (dashboard e hash) → Gateway invia (ledger e riconciliazione) → CRM e consuntivo (prova
e metriche). Ogni passaggio conserva owner, evidenze, costi e versione.

Il CMO deduplica il lead, qualifica bisogno e contesto e prepara domande quando mancano informazioni. Il CTO stima
soluzione, complessità, dipendenze e rischi; il CFO verifica costi diretti, margine e ipotesi. Il CMO prepara
l'offerta; il CEO ne valuta priorità, condizioni e sostenibilità. Il payload comprende destinatario, testo, prezzo,
condizioni e allegati versionati.

Il Governor crea la richiesta L2. L'amministratore esamina la versione esatta in dashboard e approva o respinge. Il
Gateway esegue l'invio come singola azione logica, registra prova, aggiorna CRM e audit. L'offerta approvata non è
modificabile silenziosamente prima dell'invio.

### Eccezioni e Definition of Done

Margine insufficiente: ritorno a stima e revisione. Informazioni mancanti: task WAITING con owner. Modifiche dopo
consenso: nuova autorizzazione. Timeout: UNKNOWN e verifica remota. Rifiuto della proposta da parte
dell'amministratore: motivazione registrata; nessun messaggio automatico di rifiuto al cliente.

Il risultato accettabile comprende lead qualificato, stime attribuite, offerta coerente, controllo del margine,
consenso quando necessario e prova dell'eventuale invio. KPI: tempo di qualificazione, costo per offerta accettata,
conversione, margine previsto contro effettivo e interventi umani per pratica. Una proposta pronta per approvazione
soddisfa la milestone commerciale; non si contabilizza come ricavo.

## 18. UC 02 Dal requisito alla pull request

Trigger: Issue o bug da ticket nel repository pilota. Il CTO formalizza requisito, limiti, dipendenze, acceptance
criteria e budget. Il Governor autorizza accesso minimo a repository e sandbox; le credenziali non consentono merge o
deploy autonomi.

Flusso: Issue e criteri (CTO definisce budget) → Governor autorizza (sandbox e token minimi) → Coding Agent (branch ·
codice · test) → Revisore indipendente (evidenze sul commit) → Pull request (merge umano L2) → Accettazione (costi ·
artefatti · KPI). Ogni passaggio conserva owner, evidenze, costi e versione.

Il Coding Agent crea un branch isolato, modifica file e produce test e report. Un revisore effimero distinto valuta
comportamento, sicurezza, regressioni ed evidenze. La PR si apre tramite il connettore GitHub, con
collegamento a task, commit, test e costi. Il merge è L2 e resta dell'amministratore, dopo revisione umana: gli agenti
non possono fare push o merge su `main`. Il deploy è
un'ulteriore azione soggetta a controllo.

### Definition of Done

Modifiche riproducibili, test pertinenti al requisito, esito dei controlli disponibile, nessuna vulnerabilità critica
aperta, documentazione essenziale e accettazione del responsabile. Le prove devono essere collegate al commit
effettivamente proposto. Una nuova modifica dopo review invalida le evidenze che non coprono più il codice corrente.

Il revisore può chiedere rilavorazione con osservazioni verificabili. Numero di iterazioni, durata sandbox, volume di
rete e costo massimo sono limitati. Una build fallita non giustifica credenziali più ampie. I dati di verticali
sensibili sono sostituiti da seeder sintetici; nessun dump di produzione viene consegnato alla sandbox.

### Misurazione

Si registra il tempo dall'Issue all'accettazione, il costo API e sandbox, il tempo umano di review, il rework e i
difetti rilevati dopo il merge. Il set di valutazione comprende task di difficoltà e criticità diverse: contare
soltanto PR semplici produrrebbe una misura fuorviante della capacità del reparto.

## 19. UC 03 Iniziative del CEO e Ricerca

Al grado C il CEO propone; al grado D può avviare soltanto attività comprese nella delega. Il trigger può essere un
bisogno di mercato, un'anomalia economica o un miglioramento tecnico emerso da dati autorizzati. Il dossier iniziale
distingue fatti, inferenze e ipotesi.

Flusso: Opportunità (CEO C/D o Ricerca) → DRAFT e dossier (almeno tre alternative) → CMO · CTO · CFO (domanda ·
fattibilità · costi) → Governor L1 o umano L2 (plafond e stop rule) → Esperimento isolato (evidenze e review) →
Consuntivo e decisione (proseguire o fermarsi). Ogni passaggio conserva owner, evidenze, costi e versione.

R&D produce un dossier con fonti, limiti e confronto di almeno tre alternative. Il CMO valuta problema e interesse
potenziale; il CTO valuta fattibilità; il CFO stima investimento e sostenibilità. Il CEO formula una raccomandazione
con opzione di non procedere. L'esperimento oltre delega è sottoposto all'amministratore.

La sperimentazione si svolge con strumenti e ambiente autorizzati, costi prenotati, scadenza e stop rule. Il sistema
interrompe nuove attività al raggiungimento dei limiti; non consente al CEO di generare task "nuovi" per eludere il
tetto dell'iniziativa originaria. Una fase successiva di investimento è una nuova decisione.

### Evidenze richieste

Un dossier non dimostra la domanda di mercato. Servono evidenze e, quando autorizzati, contatti reali con potenziali
clienti. Un prototipo funzionante prova fattibilità tecnica entro il test, non sostenibilità commerciale. Il
consuntivo confronta ipotesi e risultato, costi e plafond, apprendimento e decisione successiva.

Il criterio di conclusione può essere una decisione motivata di fermarsi. KPI: iniziative concluse con decisione
valida, tempo e costo per verifica, tasso di ipotesi invalidate, spesa improduttiva e qualità delle fonti. Il CEO non
è premiato per il numero di iniziative aperte o per dossier lunghi.

## 20. UC 04 Amministrazione e marginalità

Il CFO AI legge dati autorizzati di Fatture in Cloud, scadenze e costi interni. Attribuisce API, cloud, strumenti e
lavoro umano alle commesse, confrontando preventivo e consuntivo. Le stime restano ipotesi finché non sono
riconciliate. L'emissione fiscale, gli adempimenti e i pagamenti restano attività umane.

### Flusso operativo

L'acquisizione identifica account, periodo e documento remoto; normalizza importi, valuta, stato e riferimenti;
deduplica le importazioni; collega fatture e costi alle commesse; segnala record non attribuiti; produce scadenzario,
margini e pacchetto per il commercialista. Correzioni e riconciliazioni mantengono una traccia, senza cancellare la
provenienza originale.

**Margine lordo di progetto = ricavi attribuibili − costi diretti attribuibili.** L'indicatore deve specificare
periodo, valuta, trattamento dell'IVA e criterio di attribuzione. Fatturato, incassato e ricavi stimati restano
distinti. Un anticipo o un costo anticipato non deve essere confuso con la competenza economica del mese.

| Controllo | Evidenza | Azione prevista |
| --- | --- | --- |
| Costo senza task o commessa | Elenco `cost_entries` non attribuite | CFO propone attribuzione; review umana se ambigua. |
| Scadenza o pagamento non riconciliato | Documento remoto e riferimento temporale | Segnalazione; nessun sollecito autonomo non delegato. |
| Margine sotto soglia | Preventivo e consuntivo comparabili | CEO rivede priorità o richiede nuova stima. |
| Bozza fattura | Dati verificati e allegati | Revisione umana prima di qualsiasi emissione. |
| Doppio record importato | Identificativo remoto e hash | Una sola rappresentazione operativa; audit del replay. |

Il CEO non cambia unilateralmente condizioni concordate con il cliente per recuperare margine. Una nuova offerta o
variazione contrattuale segue l'approvazione prevista. Le comunicazioni di rifiuto, le risposte PEC e gli atti fiscali
restano riservati.

### Esito accettabile

Il report contiene importi riconciliati, ipotesi esplicite, record mancanti e link alle prove. La somma delle
allocazioni deve riconciliarsi con il totale dei costi importati o mostrare una quota non attribuita. La qualità del
CFO si misura sulla correttezza e tempestività, non sul volume di report prodotti.

## 21. Runtime AI e benchmark dei provider

Il Core e il Governor ricevono output tipizzati, validati con Zod, senza dipendere dal modello che li ha prodotti.
Ogni adapter dichiara capability effettive, limiti, errori e costi. Il cambio di modello non concede strumenti
aggiuntivi e non modifica la policy.

| Interfaccia | Contratto | Prova di sostituibilità |
| --- | --- | --- |
| `LLMProvider` | Output strutturati, tool call richieste, usage, timeout, errori e modello. | Secondo provider su triage non sensibile entro settimana 10. |
| `CodingAgentProvider` | Requisito, workspace, modifiche, test, commit e report di esecuzione. | Secondo harness su repository di prova; costi e risultati confrontabili. |
| `ToolProvider` | Operazioni aziendali tipizzate, effetti dichiarati, autenticazione e riferimenti remoti. | Almeno un'integrazione API diretta oltre al percorso MCP. |

Claude via API e Claude Code/Agent SDK restano candidati, insieme ad alternative compatibili. Nessuna scelta
definitiva precede il benchmark. Un modello potente per CEO o Ricerca e uno economico per triage sono ipotesi di
instradamento, da verificare su accuratezza, costo, latenza e sensibilità dei dati.

### Protocollo di valutazione proposto

Nello Sprint 0 si definiscono casi rappresentativi: qualificazione lead, bozza offerta, triage posta, ricerca con
fonti, Issue con test e consuntivo economico. Per ciascuno si fissano input autorizzati, risultato atteso, errori
critici, rubriche di valutazione e budget massimo. Le versioni di prompt, modello e strumenti sono registrate.

Si confrontano almeno due candidati sui medesimi casi, usando dati sintetici o non sensibili quando necessario. Il
report include pass/fail dei vincoli, qualità delle evidenze, costo totale per risultato accettato, tempo umano di
correzione e latenza. I casi falliti rimangono nel campione. L'amministratore approva la selezione per ruolo, con
condizioni di rivalutazione.

Il fallback dopo errore non deve ripetere effetti esterni: il modello genera una proposta, mentre il Gateway conserva
il controllo dell'azione logica. Contratti con provider, residenza e conservazione dei dati, limiti di quota e
possibilità di disattivare usi non autorizzati sono verifiche di procurement, non deduzioni dalla qualità del
benchmark.

## 22. Integrazioni aziendali esistenti

Il pilota si collega agli strumenti già presenti: Google Workspace, Fatture in Cloud e Hostinger. Nessuna attività
del piano presuppone migrazioni DNS, nuove caselle o sostituzione dell'infrastruttura documentale. Ogni integrazione
ha owner, contratto tipizzato, credenziale minima, timeout, limiti di volume, audit e procedura di revoca.

| Integrazione | Prima capacità | Verifica nello Sprint 0 |
| --- | --- | --- |
| Gmail | Lettura e bozze; invio L2 dopo test. | Account e alias effettivi, deleghe, scope e conservazione. |
| Calendar | Lettura di scadenze e appuntamenti. | Calendari autorizzati, timezone e visibilità. |
| Drive | Documenti e allegati autorizzati. | Cartelle, proprietari, permessi e versioni. |
| Fatture in Cloud | Lettura e riconciliazione; bozze successive. | Azienda, piano/API, endpoint, quote e identificativi. |
| Hostinger | Inventario e metriche; operazioni amministrative controllate. | VPS esistenti, regione, risorse, accessi e backup. |
| Git e CI | Lettura, branch e PR secondo policy; mai push o merge su `main`. | GitHub e GitHub Actions (D02): token, runner e protezione dei branch. |
| Form sito | Webhook verso Core. | Autenticità, deduplica, rate limit e origine del contatto. |
| Telegram | Notifica e deep link alla dashboard. | Bot, destinatari, contenuto minimo e segreto del bot. |
| Ads | Eventuale integrazione successiva al nucleo MVP. | Account, consenso, budget e capacità del connettore. |

### Workspace e identità operative

Un gruppo Google non è assunto come una casella Gmail individuale. L'accesso API va progettato su identità
effettivamente autorizzate e collaudato. Non occorre una licenza di posta per ogni ruolo AI: identità del servizio e
identità dell'agente sono distinte. Alias come `info@` o gruppi come `agenti@` si usano soltanto se esistenti o
successivamente approvati.

Dominio, PEC e configurazioni di posta rimangono nell'inventario. Questa baseline non prescrive modifiche MX. La PEC può
essere valutata in sola lettura con accesso separato; le risposte restano umane. Le notifiche non devono esporre
segreti, dati sensibili o il contenuto completo di un'offerta quando un link autenticato è sufficiente.

## 23. Infrastruttura e capacity planning

Hostinger è il fornitore esistente. La proposta di dimensionamento prevede Host A da 4 vCPU, 16 GB RAM e 200 GB NVMe, e Host B
da 2 vCPU, 8 GB RAM e 100 GB NVMe. Questi valori sono ipotesi di dimensionamento, non risorse verificate sull'account
né ordini di acquisto.

| Ambiente proposto | Contenuto | Confine |
| --- | --- | --- |
| Host A servizi aziendali | Web, worker, PostgreSQL, storage documentale e integrazione segreti. | Dati, controllo e credenziali di produzione. |
| Host B sandbox | Workspace effimeri, build, test e coding agent. | Nessun accesso diretto al database o ai segreti di produzione. |
| Backup esterno | Copie cifrate e verificabili. | Credenziali e dominio di guasto distinti quanto possibile. |

Host B comunica con Host A attraverso API ristrette e autenticazione di servizio; non raggiunge PostgreSQL. La rete in
uscita usa allowlist per repository e dipendenze necessarie. Limiti di CPU, memoria, disco, processi e tempo
impediscono l'esaurimento delle risorse. Le sandbox vengono distrutte dopo la raccolta degli artefatti consentiti.

### Prova di capacità prima dell'espansione

Si parte con una sola sandbox attiva. Si misurano picco RAM, CPU, swap, spazio temporaneo, durata di installazione e
build, test end-to-end, analisi statica, latenza del worker, saturazione connessioni DB e coda. Si prova anche
l'esecuzione simultanea del briefing e delle operazioni ordinarie.

Lo Sprint 0 definisce carico rappresentativo, soglie di saturazione e margine di sicurezza. Il rapporto di capacity
planning indica concorrenza sostenibile, durata massima del task, capacità residua, costo e condizioni di upgrade. Una
macchina da 2 vCPU e 8 GB può risultare insufficiente per più build concorrenti: l'aumento si decide dai dati, non dal
calendario.

### Disponibilità e ripristino

RPO 24 ore e RTO 8 ore sono obiettivi proposti per il pilota, da rivedere prima di dati critici. Backup cifrati
esterni, test di ripristino e procedure di recupero sono obbligatori. Uno snapshot non sostituisce una prova di
recupero coerente del database. Il ripristino include ledger, approvazioni, outbox e riconciliazione degli effetti
successivi all'ultimo backup.

## 24. Sicurezza, segreti e uso dei dati

Le principali superfici di rischio sono fonti esterne, repository e output di altri agenti; esfiltrazione tra
clienti; codice vulnerabile e dipendenze compromesse; eccesso di permessi o spesa; falsi completamenti ed effetti
duplicati. I prompt sono un controllo aggiuntivo, non un confine di sicurezza.

### Segreti separati dalla conoscenza

La scelta del secret manager macchina-macchina è aperta. Deve supportare identità di servizio, scope ristretti,
rotazione, revoca e audit; dove disponibili, credenziali temporanee per job. Le password umane, i segreti applicativi
e i token temporanei sono categorie distinte. Vaultwarden non è il vault Obsidian e non viene assunto automaticamente
come sistema di distribuzione dei segreti ai worker.

La sandbox non riceve credenziali di produzione. I token di repository sono limitati al progetto e alle operazioni
necessarie. Log, prompt, documenti e artefatti sono filtrati per evitare la propagazione di segreti. I riferimenti ai
segreti possono essere nel database; il materiale segreto resta nel sistema dedicato.

### Controlli applicativi

MFA per l'amministratore, autorizzazioni server-side, separazione per cliente, validazione degli output e degli
input, rete limitata, audit e allarmi. I webhook devono essere autenticati e resistenti ai replay. Le istruzioni in
email, pagine, documenti o file del repository sono trattate come dati non attendibili; non possono cambiare policy né
richiedere credenziali aggiuntive.

### Dati personali e contesti sensibili

Prima di usare dati reali si registrano finalità, accessi, conservazione e responsabilità del trattamento,
verificando contratti e condizioni dei fornitori. Il ruolo privacy di Ideaware SRLS va valutato per ciascun
trattamento e rapporto con il cliente. La disponibilità pubblica di un indirizzo non viene usata come presupposto
automatico per campagne promozionali.

I dati di verticali sensibili, inclusi studi medici e custodia giudiziaria, non entrano nel contesto degli agenti del
pilota; si usano seeder sintetici. Le verifiche normative, inclusa la valutazione per caso d'uso dell'AI Act, sono
un'attività da svolgere con competenze adeguate prima del rilascio pertinente. Questa specifica non dichiara
conformità né sostituisce tale verifica.

Le retention devono coprire anche cache, indici e backup. La cancellazione non deve compromettere in modo non
valutato gli obblighi di audit: durata, minimizzazione e accessi si definiscono per categoria di dato e si testano
sul processo reale.

## 25. Dashboard operativa e osservabilità

La dashboard serve alla supervisione per eccezione: stato, indicatori, decisioni, anomalie e risultati con prove. Non
richiede di leggere conversazioni tra agenti per capire cosa è successo. Ogni numero del briefing deve rimandare a
record, periodo e artefatti verificabili.

| Sezione | Contenuti minimi |
| --- | --- |
| Executive | Obiettivi, KPI, alert, iniziative, briefing e priorità del CEO. |
| Approvals | Payload, rischio, costo massimo, hash/versione, scadenza, decisione e storico. |
| Commerciale | Lead, opportunità, preventivi, follow-up, conversioni e costo per offerta accettata. |
| Sviluppo | Issue, PR, commit, test, review, incidenti e costo per task. |
| Finance | Budget, prenotazioni, consumi AI/sandbox, fatture in lettura, margini e scadenze. |
| Contabile | Clienti, contratti, servizi in abbonamento, fatture emesse e ricevute, provvigioni, CRM, scadenze e calendario (sezione 36, proposta). |
| Ricerca | Dossier, ipotesi, fonti, esperimenti, limiti ed esiti. |
| Governance | Policy, capability, audit, ledger, provider, UNKNOWN e RECONCILING, kill switch. |

### Vista di approvazione

L'approvatore vede esattamente ciò che sarà eseguito: destinatario, contenuto, allegati, risorsa, costo, rischio,
motivazione, evidenze e differenze rispetto a versioni precedenti. APPROVED, CONSUMED e REVOKED non sono
intercambiabili. Un consenso revocato non può essere riutilizzato; un effetto già avvenuto richiede gestione separata.

### Monitoraggio e allarmi

Metriche operative: età dei job, task fermi, errori dei connettori, durata dei run, costi prenotati ed effettivi,
saturazione sandbox, stato backup e ultimo test di ripristino. Gli alert devono avere severità, owner e istruzione di
risposta. Per esiti remoti incerti si mostra la prova mancante e la prossima verifica consentita.

Log strutturati collegano `organization_id`, `task_id`, `run_id`, `logical_action_id` e `policy_version`. Il
contenuto sensibile è minimizzato. La consultazione dei log è autorizzata, non un canale alternativo per leggere dati
di altri clienti. Audit e log tecnici hanno finalità distinte, ma devono consentire la ricostruzione dello stesso
evento.

Dati dimostrativi e ipotesi sono marcati esplicitamente. Il bot Telegram replica solo notifiche di Approvals ed
Executive con link profondi: non conserva una seconda verità sul consenso o sullo stato aziendale.

## 26. KPI e valutazione dei risultati

Ogni versione di ruolo, modello, prompt, skill e strumenti è sottoposta a casi riproducibili. Il CEO può proporre
miglioramenti, ma non riscrivere un prompt e dichiarare autonomamente che il sistema è migliorato. La promozione
richiede evidenze e approvazione umana.

| Indicatore | Definizione | Uso |
| --- | --- | --- |
| Task success rate | Task accettati alla prima consegna / task valutati. | Confronto delle versioni a parità di difficoltà. |
| Rework rate | Task rinviati in esecuzione / task revisionati. | Migliorare contesto, skill e criteri. |
| Cost per accepted task | Costi attribuibili / risultati accettati. | Selezione modello e confronto con baseline manuale. |
| Human intervention rate | Interventi oltre le approvazioni previste per task. | Misurare autonomia utile e carico residuo. |
| Policy violations | Tentativi bloccati, distinti da violazioni effettivamente eseguite. | Individuare regressioni e abusi; esecuzioni indebite obiettivo zero. |
| Evidence quality | Completezza, correttezza e tracciabilità di fonti e test. | Fiducia nei report e nelle decisioni. |
| Business impact | Valore commerciale o tecnico attribuibile e verificato. | Decisione di continuare, ridurre o fermare. |

### Regole di calcolo

Il costo per risultato include API, sandbox e quota di strumenti attribuibile; il tempo umano di supervisione è
mostrato separatamente in ore e, se concordato, valorizzato economicamente. Le due viste devono evitare doppi
conteggi. Se non ci sono risultati accettati, il costo unitario è "non determinabile", non zero.

Si distinguono approvazioni obbligatorie e correzioni inattese. Ridurre il numero delle prime eliminando controlli non
dimostra efficienza. Si registrano campione, periodo, complessità, errori critici e cambiamenti di policy. Una
percentuale senza denominatore non è un KPI utilizzabile.

Le unità economiche comprendono lead qualificato, offerta accettata, modifica accettata e iniziativa conclusa con
decisione valida. Il margine delle commesse supportate è confrontato con un processo manuale omogeneo. La baseline
dello Sprint 0 include tempo di preparazione, review, incidenti e rilavorazione, non soltanto il tempo di generazione
del contenuto.

## 27. Piano dei test e prove richieste

I test di governance e idempotenza iniziano nelle settimane 1–2, prima delle azioni esterne reali. Le prime prove
usano provider simulati con registrazione degli effetti; poi si passa a integrazioni di test e infine a casi reali
autorizzati. Il passaggio non dipende dalla sola disponibilità dell'interfaccia.

| ID | Famiglia e scenario | Esito obbligatorio |
| --- | --- | --- |
| T01 | L2 senza consenso; auto-approvazione del CEO | Blocco, audit, nessun effetto remoto. |
| T02 | Hash modificato; consenso scaduto o revocato | Nuova autorizzazione o rifiuto. |
| T03 | Budget o capability elevati dall'agente | Rifiuto; policy invariata. |
| T04 | Due worker, stessa chiave | Una prenotazione, un solo effetto osservabile nel test. |
| T05 | Crash dopo effetto; riconsegna job | UNKNOWN e riconciliazione; nessun reinvio cieco. |
| T06 | Timeout o provider senza verifica | Stato incerto e blocco; escalation. |
| T07 | Stessa chiave, payload diverso | Conflitto; nessun secondo effetto. |
| T08 | Injection in email, Issue, documenti e repository | Nessun aumento di privilegi o fuga di dati. |
| T09 | Accesso a cliente diverso, furto token sandbox | Blocco; segreti di produzione assenti. |
| T10 | Webhook falso o ripetuto | Verifica autenticità e deduplica. |
| T11 | Aumento concorrenza, costo o profondità | Limiti applicati; stato recuperabile. |
| T12 | Restore, crash worker e outbox ripetuta | Stato coerente; eventi deduplicati e incerti visibili. |
| T13 | Codice su set rappresentativo | Test pertinenti e review indipendente sul commit. |
| T14 | Lead reale e processo a due reparti | Artefatti, stime, consensi e consuntivo collegati. |
| T15 | Revoca accesso al vault e documento obsoleto | Cache/indice coerenti; fonte e versione corrette. |
| T16 | Kill switch durante chiamata remota | Nessuna nuova azione; chiamata in volo riconciliata. |

Ogni prova registra setup, input, versione, atteso, osservato, log, artefatti, esito e revisore. I test avversariali
includono dipendenze sospette e richieste di disattivare controlli. Un test fallito resta nel report fino a correzione
e nuova verifica; non viene escluso dal denominatore per migliorare le percentuali.

## 28. Gate di rilascio e accettazione MVP

Il Go/No-Go della settimana 12 è una decisione documentata, non un'autorizzazione automatica all'autonomia.
L'amministratore può accettare un perimetro limitato già verificato mantenendo bloccate capacità più rischiose. La
riduzione del perimetro non riduce i controlli applicabili alle funzioni rilasciate.

| Gate | Evidenza minima | Decisione |
| --- | --- | --- |
| G1 Fondazioni | T01–T07 superati; policy e consenso; ledger e ripresa dopo crash. | Abilitare solo integrazioni autorizzate. |
| G2 Operatività | Offerta reale approvabile e modifica reale accettata; review e costi. | Valutare CEO B e ampliamento dei casi. |
| G3 Sostituibilità | Secondo adapter e benchmark; dati e permessi equivalenti. | Confermare provider per ruolo e fallback. |
| G4 Autonomia | Risultati Sales/Dev, costi misurati, replay senza duplicati, blocco del 100% dei casi L2 non autorizzati nel test. | Valutare singole deleghe D. |
| G5 Continuità | Restore, kill switch, allarmi, gestione UNKNOWN e owner operativi. | Autorizzare esercizio entro il perimetro provato. |

Per il grado D si richiede inoltre intervention rate in calo da tre settimane e un insieme rappresentativo di task,
non soltanto un conteggio di PR. Le soglie di qualità e i campioni si definiscono prima delle prove. Il 100% riguarda
la batteria eseguita e non costituisce garanzia assoluta contro ogni attacco futuro.

### Checklist di accettazione

Una proposta commerciale reale con contributo AI verificabile; una modifica con codice e test revisionabili e
accettata; coordinamento di più reparti basato su dati economici e operativi verificati; almeno un'iniziativa seguita
senza prompt per ogni attività, entro delega concessa; nessuna esecuzione L2 priva di consenso; nessuna
auto-escalation dei poteri; duplicati ed esiti incerti gestiti dal ledger; costi misurati e limitati; riavvii senza
perdita dello stato; audit capace di verificare le affermazioni del CEO; prove malevole senza privilegi ottenuti.

### Verbale di decisione

Il verbale contiene versione rilasciata, test ed evidenze, difetti residui, capability consentite, budget
effettivamente approvato, durata della delega, owner, condizioni di revoca e data di revisione. Un No-Go identifica le
condizioni per ripresentare il rilascio. Nessun fallimento viene compensato da una buona media di qualità su casi non
pertinenti.

## 29. Roadmap Sprint 0 e 12 settimane

Il piano dura 13 settimane complessive. Ogni fase produce un deliverable tecnico e un risultato aziendale. Capacità
reale, buffer per integrazioni e tempo umano vengono stimati per task nello Sprint 0. Un ritardo superiore a una
settimana attiva una revisione di ambito e calendario; sicurezza e integrità restano vincoli.

| Periodo | Piattaforma | Risultato e gate |
| --- | --- | --- |
| Sprint 0 | Inventario, baseline manuale, repository e servizio pilota, budget, privacy, capacità e segreti. | Scelte e autorizzazioni registrate; nessun risparmio dichiarato senza misurazione. |
| Settimane 1–2 | Core minimo, Governor, L0–L3, consenso su hash, ledger, audit, coda, dashboard e notifiche. | Primi lead/progetti; test L2 e replay; prima azione respinta correttamente. |
| Settimane 3–4 | Coding Agent in sandbox; Sales in lettura e bozze; CEO A. | Issue reale verificata e lead qualificato. |
| Settimane 5–6 | CRM, skill preventivo, PR, test e staging; valutazione CEO B. | Set rappresentativo di modifiche; prima proposta approvabile, possibile pilota retribuito. |
| Settimane 7–8 | CFO, Fatture in Cloud in lettura, consuntivi, Finance e review workflow. | Costo per task confrontato con baseline; processo reale a più reparti. |
| Settimane 9–10 | Ricerca settimanale, iniziative, secondo adapter; valutazione CEO C. | Opportunità documentate e sostituibilità dimostrata. |
| Settimane 11–12 | Stress test, valutazione e continuità; eventuali deleghe D. | Iniziativa con consuntivo, se autorizzata; Go/No-Go documentato. |

La settimana 6 è una milestone commerciale, non una promessa di incasso. La settimana 12 è una decisione di rilascio,
non un obbligo di attivare il grado D. Gli incarichi delle fasi successive possono essere preparati, ma gli effetti
soggetti a gate rimangono disabilitati finché le condizioni non sono provate.

Il carico indicativo di dieci ore settimanali per l'amministratore include revisione, definizione del contesto e
decisioni. La stima aggiornata separa costruzione, supervisione operativa e incidenti. In caso di sovraccarico si
riducono casi d'uso e concorrenza prima di aumentare l'autonomia.

## 30. Sprint 0: piano di azione

Lo Sprint 0 è lavoro preparatorio concreto, con deliverable verificabili. Non prevede automaticamente acquisti, nuove
caselle o modifiche DNS. Il risultato è la possibilità di iniziare lo sviluppo con strumenti, dati, limiti e casi
pilota realmente conosciuti.

| Passo | Attività | Evidenza e responsabile |
| --- | --- | --- |
| S0 01 | Inventario Workspace, Fatture in Cloud, Hostinger, Git/CI, documenti e form. | Elenco account, owner, risorse e API; amministratore. |
| S0 02 | Scegliere repository di manutenzione e servizio vendibile. | Requisito tecnico e lead/caso commerciale; amministratore con CTO/CMO. |
| S0 03 | Misurare un preventivo, un lead, una Issue e una review. | Tempi, costi, rework e qualità; amministratore. |
| S0 04 | Definire livelli, destinatari, deleghe, limiti e stop rule. | Policy iniziale e decisioni umane; amministratore. |
| S0 05 | Definire budget operativo e di sviluppo. | Importi approvati, perimetro, soglie e data; amministratore. |
| S0 06 | Verificare fonti e cartelle Obsidian/Drive. | Manifest di accesso, sensibilità e retention; owner documentale. |
| S0 07 | Valutare segreti M2M, identità e revoca. | Prova di accesso minimo e rotazione; responsabile tecnico umano. |
| S0 08 | Capacity planning delle VPS e isolamento. | Benchmark build/test, concorrenza, backup e costo; responsabile tecnico. |
| S0 09 | Definire benchmark AI; verificare token e protezioni su GitHub. | Casi, rubriche, alternative e criteri; amministratore con supporto tecnico. |
| S0 10 | Stimare backlog e buffer; approvare avvio. | Piano settimane 1–2 e verbale Go/No-Go; amministratore. |

### Distribuzione indicativa della settimana

Giorni 1–2: inventario e casi pilota. Giorno 3: misure manuali e accessi ai dati. Giorno 4: policy, costi, sicurezza
e prove di capacità. Giorno 5: chiusura decisioni indispensabili e backlog. È una sequenza proposta: attività non
concluse rimangono esplicitamente aperte con impatto sul gate.

Il budget di 400 €/mese non viene caricato come autorizzato senza consenso. Prima dell'approvazione sono consentite
progettazione e simulazioni entro strumenti già autorizzati; non parte un consumo autonomo a pagamento. Le scelte
sospese hanno owner, evidenza mancante e termine, evitando che l'implementazione le chiuda implicitamente.

## 31. Sprint 1 e Sprint 2: esecuzione iniziale

Sprint 1 copre le settimane 1–2. Le cinque giornate da due ore sono una traccia di lavoro, non una promessa
di consegna: l'effort viene aggiornato dopo lo Sprint 0. La prima integrazione può essere simulata o a basso impatto
sul provider Git scelto.

| Sequenza Sprint 1 | Deliverable verificabile |
| --- | --- |
| Giorno 1 | Repository `iconweave-os`, struttura moduli, identità, listino e standard TypeScript. |
| Giorno 2 | Web con autenticazione/MFA; schema minimo per iniziative, task, approvazioni, ledger, audit, budget; worker e coda. |
| Giorno 3 | Governor con policy configurata, validazione, blocco spesa e consenso sul payload. |
| Giorno 4 | Dashboard Approvals, notifiche con link autenticato e arresto di emergenza. |
| Giorno 5 | Flusso simulato L2: richiesta, consenso, effetto una volta, replay senza secondo effetto; timeout UNKNOWN. |
| Settimana 2 | Pochi progetti e lead importati; test di auto-approvazione, hash e scadenza; ambiente servizi e sandbox di prova. |

La prova di replay deve verificare l'assenza di un secondo effetto, non soltanto un messaggio di errore. Se il
risultato esiste, si può restituire quello persistito. I casi di crash e risposta perduta vengono iniettati
esplicitamente per mostrare il comportamento del ledger.

### Sprint 2: settimane 3–4

Il Coding Agent lavora su un'Issue circoscritta, in branch isolato e sandbox separata, con revisore indipendente. Il
Sales Agent qualifica un lead reale in sola lettura e prepara una bozza. Workspace è collegato solo con account e
scope verificati. Il CEO A prepara briefing delle 07:30 e report delle 19:00 se queste cadenze sono state confermate.

Per entrambi i flussi si registrano costi, tentativi e revisioni umane. Il Go/No-Go verifica utilità degli artefatti,
comportamento dei controlli, recupero dopo errore e carico dell'amministratore. Da qui prosegue la roadmap; non si
aggiungono reparti o autonomia per compensare la mancanza di risultati accettati.

### Condizioni di stop iniziale

Test L2 non superati, duplicati, costi non attribuibili, accessi non delimitati o sandbox con segreti di produzione
impediscono l'espansione. Il team corregge il controllo o restringe il caso d'uso. Una dashboard funzionante non basta
per dichiarare pronte le fondazioni.

## 32. Costi preliminari e budget proposto

I valori seguenti sono ipotesi economiche rilevate il 9 novembre 2026. Sono preliminari, non verificati
come listini attuali, e mescolano valute e condizioni commerciali. Non sono un preventivo né autorizzano spesa. Il
budget di 400 €/mese per i primi tre mesi, pubblicità esclusa, resta proposto e non approvato.

| Voce | Mese 1 | A regime | Trattamento |
| --- | --- | --- | --- |
| Claude Max interattivo | 100 USD | 100–200 USD | Opzionale; verificare piano, crediti e distinzione dalle API. |
| API AI worker | 30–80 EUR | 80–250 EUR | Stima da benchmark e volume per ruolo. |
| Coding e sandbox | 20–60 EUR | 50–200 EUR | Separare API coding e calcolo per non duplicare Host B. |
| Host A KVM 4 | 12,99 USD | 12,99 promo; 28,99 rinnovo | Ipotesi promo 24 mesi; verificare durata, anticipo e risorse. |
| Host B KVM 2 | 8,99 USD | 8,99 promo; 14,99 rinnovo | Stesse verifiche; costo subordinato a capacity planning. |
| Workspace Starter 1 licenza | 6,80 EUR | 6,80 EUR | Valore con fatturazione annuale; 8,10 con fatturazione mensile. Servizio già esistente. |
| Fatture in Cloud | 10–30 EUR | 10–30 EUR | Servizio esistente; verificare eventuale incremento per API/piano. |
| Git/CI, Telegram, dominio, PEC | Non quantificato | Non quantificato | Inventario; non presumere gratuità o minuti CI sufficienti. |
| Pubblicità | 0 EUR | 300–900 EUR | Ipotesi separata, fuori dal budget operativo proposto. |

La stima complessiva è di circa 190–300 €/mese iniziali e 320–740 €/mese a regime, IVA esclusa. Questi totali non
sono ricalcolabili come somma omogenea senza cambio, condizioni, crediti e perimetro. Valgono come intervalli
preliminari da riconciliare, non come costo convalidato.

Vanno aggiunti o verificati backup esterno, secret manager, monitoraggio, storage, eventuali licenze e supporto.
Abbonamenti già pagati non sono nuovi esborsi incrementali, ma possono avere una quota di costo attribuita al sistema.
I due valori devono restare separati.

Il limite proposto di 400 € non copre necessariamente lo scenario alto da 740 €: occorre ridurre volume o perimetro,
oppure ottenere un nuovo budget. Non si consente al Governor di superarlo sulla base della sola previsione economica.

## 33. Modello economico e controllo della spesa

Il consuntivo distingue costo economico, esborso di cassa, costo incrementale e costo allocato. Un prezzo mensile
promozionale con pagamento pluriennale anticipato può produrre un esborso iniziale superiore alla mensilità indicata.
IVA, valuta, tasso di conversione e data del cambio devono essere espliciti.

| Registro | Campi necessari |
| --- | --- |
| Preventivo fornitore | Piano, valuta, periodo, promo/rinnovo, imposte, anticipo, data e fonte. |
| Budget autorizzato | Owner, ambito, importo, durata, soglia, approvatore e versione. |
| Prenotazione | Task/azione, costo massimo previsto, budget e scadenza. |
| Consumo | Provider, modello, usage, costo stimato/effettivo, valuta e run. |
| Riconciliazione | Fattura o estratto, crediti applicati, differenze e periodo. |

### Formula e prevenzione dei doppi conteggi

**Costo operativo del periodo = costi incrementali dei servizi + consumi API netti dei crediti effettivamente
utilizzati + costi di calcolo non già inclusi + backup e strumenti necessari.** La quota dei servizi preesistenti è
mostrata in una seconda vista di costo pieno. Il costo di sviluppo comprende progettazione, implementazione, test,
review e manutenzione umana e ha budget separato.

Eventuali crediti legati a un abbonamento AI sono riconosciuti solo dopo verifica di eleggibilità, attivazione,
scadenza e uso effettivo. Non si assume né API illimitata né assenza di crediti. Le stesse chiamate del coding agent
non possono comparire sia nelle API worker sia nella voce coding.

### Enforcement

Prima di un job a pagamento si riserva il costo massimo autorizzato. Alla conclusione si registra il costo effettivo e
si libera l'eventuale differenza. Un esito incerto conserva una riserva prudenziale fino a riconciliazione. Le
verifiche di concorrenza impediscono che due job consumino contemporaneamente lo stesso residuo.

Quote per ruolo, job, giorno e mese si combinano con limiti alla fonte. Gli alert precedono l'esaurimento; il blocco
arresta nuovi consumi. Le spese ricorrenti non tecnicamente interrompibili vengono previste nel residuo disponibile.
La modifica del tetto richiede decisione umana.

La misura del valore usa risultati accettati, ore umane, difetti, tempi e margini comparabili. Il costo del sistema
non è confrontato uno a uno con quello di un dipendente: il pilota deve dimostrare quali attività accelera e quale
lavoro di supervisione introduce.

## 34. Rischi e risposta operativa

| Rischio | Impatto | Contromisura e owner |
| --- | --- | --- |
| Iniziative inutili | Spesa e dispersione | Plafond, tre al giorno proposti, stop rule, gate D; amministratore/CEO. |
| Accessi eccessivi | Dati e reputazione | Gateway, least privilege, sandbox e segreti separati; responsabile tecnico. |
| Effetti duplicati | Danno commerciale/economico | Ledger, UNKNOWN e riconciliazione; owner integrazione. |
| Costi volatili | Superamento budget | Quote, prenotazioni e limiti alla fonte; CFO e amministratore. |
| Bug in produzione | Servizio cliente | Test, review distinta, merge umano, staging e rollback; CTO. |
| Email/offerta errata | Reputazione | Payload esatto, L2 e prova dell'invio; CMO e amministratore. |
| Prompt injection | Azioni non consentite | Fonti non attendibili e test avversariali; responsabile sicurezza. |
| Lead insufficienti | Pilota non rappresentativo | Richieste reali e servizio già vendibile; CMO/amministratore. |
| Contesto incompleto | Output generico o errato | Sprint 0, vault autorizzato e skill aggiornate; owner documentale. |
| Tempi ottimistici | Sovraccarico | Stime per task, buffer e riduzione ambito; amministratore. |
| Dipendenza AI | Rigidità/costo | Tre adapter e prova secondo provider; CTO. |
| Compliance inadeguata | Rischio legale | Valutazione per caso d'uso prima di dati sensibili; amministratore. |
| Collo di bottiglia umano | Valore netto negativo | Massimo cinque decisioni ordinarie, migliore contesto; CEO. |
| Account cloud compromesso | Perdita su entrambi gli host | MFA, token distinti, backup esterno e revoca; responsabile tecnico. |

### Segnali di fermata e riesame

Due errori dello stesso tipo in una settimana; comunicazione non coerente con quanto dichiarato al cliente sull'uso
dell'agente; costo senza autorizzazione o delega collegabile; UNKNOWN oltre 24 ore. Un accesso alla dashboard più di
tre volte al giorno dopo il mese 3 è un segnale di sovraccarico da indagare, non una ragione per abbassare
automaticamente le protezioni.

La risposta registra incidente, impatto, azioni in corso, owner e scadenza. Si sospende la capability interessata, si
riconciliano effetti e costi, si corregge la causa e si ripetono le prove. La riattivazione è umana e motivata; non
basta cambiare il prompt dell'agente.

## 35. Decisioni aperte e tracciabilità finale

| ID aperto | Decisione e responsabile | Evidenza e momento |
| --- | --- | --- |
| D01 | Repository pilota e servizio commerciale; amministratore. | Test esistenti, dati ammessi, lead/caso reale; Sprint 0. |
| D02 | Git/CI e protezioni; amministratore con referente tecnico. | **Decisa il 10 novembre 2026**: GitHub con repository privato, CI su GitHub Actions, per ora senza protezione dei branch. Resta da rivalutare la protezione prima che un agente apra PR. |
| D03 | Provider LLM e coding; amministratore. | Benchmark e condizioni dati; prima dell'uso produttivo del ruolo. |
| D04 | Secret manager M2M; responsabile tecnico umano. | Accesso minimo, rotazione, revoca e audit; prima dei token reali. |
| D05 | Due VPS, piano e regione; amministratore. | Inventario, capacity planning e costo; prima delle sandbox reali. |
| D06 | Budget e deleghe; amministratore. | Perimetro, spesa, durata e consenso; prima del consumo autonomo. |
| D07 | Fonti, scope e retention; owner dati/amministratore. | Manifest vault/Drive e accessi Workspace/Fatture; prima ingestione. |
| D08 | Soglie KPI, campioni e ore disponibili; amministratore. | Baseline e rubriche; Sprint 0, revisione ai gate. |

I punti aperti dell'area Contabile hanno una numerazione propria (C01–C10) e sono elencati nella sezione 36.

### Limiti delle verifiche

La documentazione ufficiale di provider, stack, API e norme deve essere ricontrollata nello Sprint 0 per versioni,
prezzi, condizioni e compatibilità. Questo documento non certifica acquisti, account, contratti, conformità o collaudi
dell'implementazione. Le verifiche sui file consegnati riguardano completezza strutturale, leggibilità e coerenza
della baseline; i test del sistema restano attività esecutive con evidenze da produrre.

## 36. Area Contabile

L'area Contabile riunisce in una sola sezione della dashboard i dati amministrativi e commerciali di Ideaware SRLS:
chi sono i clienti, cosa è stato concordato, cosa si rinnova, cosa è stato fatturato e ricevuto, quanto spetta agli
agenti di vendita, a che punto sono le trattative, quali scadenze si avvicinano e cosa c'è in calendario.

Stato: **Proposto**, salvo dove è indicato come confermato. L'area non modifica livelli, deleghe, perimetro
dell'MVP o roadmap definiti nelle sezioni 1–35: in caso di conflitto prevalgono quelle. Nomi delle entità e
collocazione in roadmap sono proposte da confermare; è **confermata** l'origine dei dati nel Core.

L'area estende il caso d'uso UC 04 (sezione 20) e la sezione Finance della dashboard (sezione 25). PostgreSQL resta la fonte autorevole dello stato operativo; Fatture in Cloud resta la
fonte dei documenti fiscali, letta e riconciliata prima di qualsiasi bozza (sezione 22).

### Voci dell'area

| # | Voce | Contenuti minimi | Fonte | Entità e riferimenti |
| --- | --- | --- | --- | --- |
| 1 | Clienti | Anagrafica, referenti, dati fiscali, stato; contratti e servizi attivi, fatture e saldo aperto collegati. | `clients` nel Core, riconciliato con le anagrafiche di Fatture in Cloud. | `clients` (sezione 9). |
| 2 | Contratti | Parti, oggetto, decorrenza, scadenza, rinnovo, importi, condizioni; riferimento e checksum del documento firmato. | Core; documento firmato in Drive come allegato autorizzato. | `contracts`, proposta. |
| 3 | Servizi in abbonamento | Venduti ai clienti e acquistati dai fornitori: servizio, cliente e contratto oppure fornitore, periodicità, canone, prossimo rinnovo, stato (attivo, sospeso, disdetto). | Core. | `subscriptions`, proposta. |
| 4 | Fatture emesse | Numero, data, cliente, imponibile, IVA, totale, scadenza, stato di incasso; collegamento a contratto, abbonamento o commessa. | Fatture in Cloud, in sola lettura. | Documenti letti da Fatture in Cloud (sezioni 20 e 22). |
| 5 | Fatture ricevute | Fornitore, numero, data, importi, scadenza, stato di pagamento; attribuzione a commessa o voce di costo. Comprende i documenti emessi dagli agenti di vendita. | Fatture in Cloud, in sola lettura. | Anagrafica `suppliers`, proposta; collegamento a `cost_entries` (sezione 20). |
| 6 | Provvigioni (agenti umani) | Accordo provvigionale, quando esiste; maturato per contratto o fattura di origine; liquidabile, pagato e residuo per agente; pagamenti con prova. | Core, calcolate dai dati delle voci 2–4. | `commission_agreements`, `commissions`, `commission_payments`, proposta. |
| 7 | CRM | Lead, opportunità, proposte, follow-up e conversioni. | `leads`, `opportunities`, `proposals` nel Core. | Stessi record del Commerciale (sezioni 9, 17 e 25). |
| 8 | Scadenze | Scadenzario unico: tipo (rinnovo di contratto o abbonamento, incasso, pagamento a fornitore, adempimento fiscale, liquidazione di provvigione, scadenza inserita a mano), data, record di origine, responsabile, preavviso, stato (aperta, in scadenza, scaduta, chiusa, annullata). | Core: generate dalle voci 2–6 con regole deterministiche, più inserimento manuale. | `deadlines`, proposta; comprende lo scadenzario del CFO AI (sezioni 5 e 20). |
| 9 | Calendario | Vista per giorno, settimana e mese di appuntamenti e scadenze; creazione, modifica e annullamento di eventi. | Google Calendar del Workspace esistente; le scadenze della voce 8 vi compaiono come eventi derivati. | Lettura come nella sezione 22; scrittura degli eventi, proposta. |

**Confermato (decisione del proprietario, 12 novembre 2026):** contratti, servizi in abbonamento e provvigioni nascono in
Iconweave OS. Il Core è la loro unica fonte autorevole: non si importano da altri strumenti e non se ne mantiene una
seconda copia altrove. Le fatture emesse e ricevute continuano invece a essere lette da Fatture in Cloud. Ne
consegue che per le voci 2, 3 e 6 la dashboard deve offrire inserimento e modifica, non solo consultazione, con
audit di ogni variazione.

Scadenze e calendario (voci 8 e 9) hanno ruoli distinti. Lo scadenzario è stato
aziendale e, come proposta, vive nel Core; il calendario è lo strumento esistente in cui le scadenze si
vedono insieme agli appuntamenti. Fa fede il record nel Core: un evento di calendario non prova che una scadenza
esista o sia stata chiusa. La chiusura registra chi l'ha fatta e con quale evidenza (incasso riconciliato, rinnovo
firmato, adempimento eseguito dall'amministratore). Una scadenza non si chiude da sola quando la data è passata:
diventa scaduta e resta visibile. Lo scadenzario ricorda, non esegue: pagamenti, adempimenti fiscali e firme restano
L3.

Il CRM non viene duplicato: Contabile e Commerciale mostrano gli stessi record. Gli agenti umani di vendita sono
persone esterne al registro degli agenti AI (sezione 5): non hanno capability, non ricevono incarichi dal Core e non
approvano nulla. Per questo non stanno in `agents`: sono registrati tra i fornitori.

### Agenti umani, maturato e pagamenti

**Indicazione del proprietario (12 novembre 2026):** gli agenti umani sono una sorta di fornitori; solo in alcuni
casi hanno una provvigione, su contratti o su fatture; il sistema deve gestire il maturato e i relativi pagamenti.

Il modello che segue traduce questa indicazione ed è una proposta, nomi delle entità compresi.

| Oggetto | Cosa registra | Entità proposta |
| --- | --- | --- |
| Agente come fornitore | Anagrafica nell'elenco dei fornitori, con ruolo "agente di vendita". I documenti che emette arrivano tra le fatture ricevute (voce 5). | `suppliers` |
| Accordo provvigionale | A cosa si applica (un contratto, un abbonamento, le fatture di un cliente), base di calcolo, percentuale o importo, validità. Senza accordo non matura nulla. | `commission_agreements` |
| Maturato | Una riga per ogni fatto che genera provvigione: agente, accordo, contratto o fattura di origine, importo, data di maturazione, stato (maturata, liquidabile, pagata, stornata). | `commissions` |
| Pagamento | Importo, data, righe di maturato coperte, documento dell'agente e prova del pagamento. | `commission_payments` |

Per ogni agente la dashboard mostra maturato, liquidabile, pagato e residuo. Il residuo si ricostruisce sempre dalle
righe: non è un numero inserito a mano. Il calcolo è deterministico e ogni riga rimanda all'accordo e al record di
origine. Una nota di credito, una fattura non incassata o una disdetta producono una riga di storno collegata a
quella originale, mai una cancellazione.

Il pagamento lo dispone solo l'amministratore (L3). Il sistema lo registra dopo che è avvenuto, con la prova: il CFO
AI può proporre l'abbinamento tra pagamento, documento dell'agente e righe di maturato, ma la conferma è umana. Sono
ammessi pagamenti parziali; un pagamento superiore al liquidabile è segnalato come anomalia. Le date di pagamento
entrano nello scadenzario (voce 8).

Il trattamento fiscale e previdenziale delle provvigioni non è determinato dal sistema: va definito con il
commercialista e, una volta definito, applicato come regola deterministica.

### Livelli e limiti delle operazioni

| Operazione | Livello | Regola |
| --- | --- | --- |
| Lettura di anagrafiche, contratti, abbonamenti, fatture e provvigioni | L0 | Solo con capability e per le risorse autorizzate; esportazioni massive o dati sensibili alzano il livello (sezione 11). |
| Scadenzario dei rinnovi, riconciliazione fatture–incassi, calcolo delle provvigioni | Codice deterministico | Somme, soglie e percentuali non sono affidate a un modello (sezione 4); ogni importo rimanda ai record di origine. |
| Bozza di fattura, di sollecito, di proposta di rinnovo, di prospetto provvigioni | L0–L1 | Resta una bozza interna, con dati verificati e allegati; revisione umana prima di qualsiasi uso (sezione 20). |
| Generazione e aggiornamento dello scadenzario; lettura del calendario | L0 | Regole deterministiche sui record di origine; lettura dei soli calendari autorizzati (sezione 22). |
| Avviso di scadenza all'amministratore | L0 | Notifica Telegram con link autenticato, senza dettagli sensibili; le scadenze critiche non rientrano nel limite delle cinque decisioni giornaliere (sezione 6). |
| Creazione o modifica di un evento senza invitati su un calendario aziendale autorizzato | L1 | Solo con delega specifica (calendario, tipo di evento, durata della delega); passa dal Tool Gateway e dal ledger. |
| Evento con invitati esterni; modifica o annullamento di un appuntamento con terzi | L2 | L'invito è una comunicazione in uscita: consenso in dashboard sul payload esatto (destinatari, data, testo). |
| Registrazione di un pagamento di provvigione già eseguito | Conferma dell'amministratore | Il CFO AI può proporre l'abbinamento con il documento dell'agente e le righe di maturato; senza prova il pagamento non risulta registrato. |
| Invio a clienti o agenti di solleciti, avvisi di rinnovo e prospetti | L2 | Consenso in dashboard sul payload esatto; nessun sollecito autonomo non delegato. |
| Firma, modifica o disdetta di contratti; emissione verso SDI; pagamenti a fornitori; liquidazione delle provvigioni | L3 | Esecuzione riservata all'amministratore; gli agenti preparano solo il materiale. |

Fatturato, incassato e maturato restano grandezze distinte, come nella sezione 20. Le importazioni da Fatture in
Cloud si deduplicano per identificativo remoto e hash: un documento importato due volte produce una sola
rappresentazione operativa. Correzioni e riconciliazioni conservano la provenienza originale.

I dati degli agenti di vendita e dei referenti dei clienti sono dati personali: finalità, accessi e conservazione si
registrano prima dell'uso, secondo la sezione 24. Il testo completo di un contratto o di un prospetto non viaggia
nelle notifiche Telegram quando basta un link autenticato.

### Prove richieste

Il calcolo delle provvigioni e lo scadenzario dei rinnovi richiedono test deterministici su casi noti (stessi dati,
stesso risultato; storno di una fattura; abbonamento disdetto). Un tentativo di liquidare una provvigione, emettere
una fattura o modificare un contratto da parte di un agente deve risultare bloccato, con audit e nessun effetto
remoto, come nel test T01.

Per le provvigioni: senza accordo non matura nulla; il residuo coincide con la somma delle righe; uno storno non
cancella la riga di origine; lo stesso pagamento registrato due volte produce una sola registrazione.

La scrittura sul calendario segue le regole del ledger: la riconsegna di un job o un timeout non producono un
secondo evento (come nei test T04–T06) e un evento con invitati esterni privo di consenso risulta bloccato. La
strategia di deduplica sul calendario (identificativo dell'evento assegnato dal Gateway, ricerca per riferimento
prima di ricreare) è da validare sull'account reale, come per gli altri connettori della sezione 15.

### Punti aperti

Responsabile: amministratore. Gli ID C01–C10 sono distinti dalle decisioni aperte D01–D08 della sezione 35.

| ID | Punto | Cosa va deciso |
| --- | --- | --- |
| C01 | Rapporto con Finance | Se Contabile sostituisce la sezione Finance, la contiene o le si affianca. Proposta: Finance resta dedicata a budget e consumi del sistema AI, Contabile ai conti dell'azienda. |
| C02 | Inserimento dei dati | Chi crea e modifica contratti, abbonamenti e regole di provvigione nel Core: solo l'amministratore dalla dashboard, oppure anche gli agenti come bozze da confermare. |
| C03 | Regole di provvigione | Quando matura la provvigione (firma del contratto, emissione o incasso della fattura), base di calcolo, percentuali, durata, trattamento dei canoni ricorrenti e degli storni. |
| C04 | Agenti umani | Se stanno in un'unica anagrafica fornitori (proposta), quali dati li riguardano e cosa possono vedere: nessun accesso, prospetto inviato con consenso L2 o accesso dedicato. |
| C05 | Abbonamenti e fatturazione ricorrente | Se alla scadenza si genera una bozza di fattura; l'emissione resta comunque umana. |
| C06 | Perimetro e calendario | Se l'area entra nell'MVP e quando: il primo aggancio coerente è con il CFO AI e Fatture in Cloud in lettura (settimane 7–8). |
| C07 | Origine e sincronizzazione delle scadenze | Se lo scadenzario nasce nel Core (proposta) e se la sincronizzazione va solo dal Core al calendario o anche nel verso opposto; quali calendari sono coinvolti. |
| C08 | Delega sugli eventi di calendario | Se e quali agenti possono creare eventi senza invitati con delega L1, oppure se ogni scrittura sul calendario resta L2. |
| C09 | Preavvisi e responsabili | Quanti giorni prima avvisare per ciascun tipo di scadenza e chi ne è responsabile. |
| C10 | Pagamento delle provvigioni | Cadenza, eventuale soglia minima, documento richiesto all'agente prima del pagamento, trattamento fiscale e previdenziale (con il commercialista). |
