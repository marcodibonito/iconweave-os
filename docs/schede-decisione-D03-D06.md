# Schede di decisione: D03 e D06

Preparate il 17/11/2026 per il proprietario. Sono **proposte**: nulla qui è deciso finché il proprietario non lo dice;
la decisione presa si registra poi in `docs/DECISIONI.md`. Riferimenti: baseline v3.2, sezioni 6, 21, 30, 32, 33 e 35.

Perché insieme: senza un modello AI (D03) gli agenti dello Sprint 2 non hanno un motore; senza budget e deleghe (D06)
la baseline vieta ogni consumo autonomo a pagamento (sezione 30). Oggi nel codice non c'è nessuna chiamata a un modello
AI: lead dalla posta, solleciti e calcoli sono regole deterministiche.

---

## D03 — Fornitore del modello AI e dell'agente che scrive codice

### Che cosa si decide

Quale fornitore (o quali) alimenta gli agenti: CEO, commerciale (lead, bozze di offerta), amministrativo, Ricerca e
l'agente che scrive codice su un'Issue. La baseline chiede un **confronto su almeno due candidati** prima della scelta,
sugli stessi casi, con dati sintetici o non sensibili (sezione 21), e un **secondo fornitore** provato su un caso non
sensibile entro la settimana 10. Il codice resta sostituibile: `LLMProvider` e `CodingAgentProvider` sono interfacce,
e cambiare modello non concede strumenti né cambia la policy.

### Le opzioni

Prezzi in dollari per milione di token, ingresso / uscita, IVA esclusa. Quelli di Anthropic vengono dalla
documentazione ufficiale (aggiornata al 3/11/2026); gli altri da siti di confronto, con fonti in disaccordo: **da
ricontrollare sui listini ufficiali** prima di qualsiasi spesa.

| Fornitore | Modello potente | Modello medio | Modello economico | Agente che scrive codice | Note |
| --- | --- | --- | --- | --- | --- |
| **Anthropic (Claude)** | Opus 5.5: 4 / 20 | Sonnet 5.5: 2 / 10 | Haiku 5.5: 0,10 / 0,50 | Claude Agent SDK (lo stesso motore di Claude Code, già usato per costruire Iconweave OS) | Un solo fornitore per tutti i ruoli; contesto fino a 1M token; cache dei prompt fino al 90% in meno sulle parti ripetute |
| **OpenAI** | GPT-6 Astra: 10 / 50 | GPT-6.1 Sol: 2 / 10 | GPT-6 Luna: 0,10 / 0,50 | Harness proprio da valutare | Nomi e prezzi discordanti tra le fonti |
| **Google (Gemini)** | Gemini 4 / 3.1 Pro: 2 / 12 circa | Flash: 0,75–1,50 / 3,75–7,50 | Flash-Lite: 0,25 / 1,50 | Da valutare | Alcuni prezzi raddoppiano dal 1/12/2026 secondo più fonti: listino instabile |
| **Mistral** (azienda europea) | Large 4: 1,36 / 4,18 circa | Medium 3.5: 1,50 / 7,50 | Small: 0,20 / 0,60 | Da valutare | Possibile vantaggio su residenza dei dati in UE, **non verificato**; qualità sui nostri casi da misurare |

Quello che i prezzi non dicono, e che la baseline chiede di verificare come procurement (sezione 21): dove sono
trattati i dati, per quanto sono conservati, se sono usati per addestrare i modelli, limiti di quota. Le email e le
fatture contengono dati personali dei clienti: vanno ai modelli solo dopo questa verifica (e D07).

### Privacy e regole sull'AI (aggiunto il 17/11/2026, su richiesta del proprietario)

Sintesi da fonti secondarie (commenti di studi e siti specializzati), **non è un parere legale**: prima di trattare dati
personali con un modello va sentito un consulente privacy e vanno letti DPA e condizioni dei fornitori scelti.

**Che cosa vale per Ideaware**

- **GDPR.** Per i dati di clienti e referenti Ideaware è titolare; il fornitore del modello è responsabile del
  trattamento: serve un **DPA firmato** (art. 28), il trattamento va nel registro, e per l'uso dell'AI su email e
  anagrafiche è prudente una **valutazione d'impatto** (DPIA). Se i dati escono dall'UE verso un'azienda americana,
  il trasferimento poggia sul Data Privacy Framework, contro cui pende un ricorso: un rischio in più, non un divieto.
  Minimizzazione: al modello solo ciò che serve (per esempio togliere nomi, email e partite IVA quando non servono).
- **AI Act (regolamento UE 2024/1689).** Ideaware è **utilizzatore** (deployer) di modelli di uso generale, non
  fornitore. Gli usi previsti (lead, bozze, smistamento posta, codice, consuntivi) **non sono ad alto rischio**; lo
  diventerebbero, per esempio, la selezione del personale o la valutazione del merito di credito di persone fisiche:
  da escludere. Obblighi che restano: **alfabetizzazione AI** di chi usa il sistema (art. 4, già in vigore) e
  **trasparenza** quando un sistema parla direttamente con persone (art. 50). Il Digital Omnibus (regolamento
  2026/1744, in vigore dal 27/7/2026) ha spostato gli obblighi ad alto rischio al 2/12/2027; quelli sui modelli di uso
  generale pesano sui fornitori, non su Ideaware.
- **Legge italiana 132/2025** (in vigore dal 10/10/2025). Per chi usa sistemi AI non aggiunge obblighi rispetto
  all'AI Act (art. 3, comma 5), ma ha regole di settore: lavoro (informare i lavoratori, niente sorveglianza),
  professioni intellettuali (informare il cliente dell'uso dell'AI: **da verificare con un consulente** se tocca i
  servizi di consulenza che Ideaware vende). I decreti attuativi possono cambiare il quadro.
- Già coerente con il progetto: nessun LLM decide rischi o permessi (regola 1), ogni email ai clienti parte solo col
  tuo consenso (L2), i calcoli restano deterministici.

**Dove finiscono i dati, fornitore per fornitore**

| Strada | Dove sono trattati i dati | Addestramento sui tuoi dati | Note per la privacy |
| --- | --- | --- | --- |
| **Modello locale** sul tuo Mac o su un server tuo | Non escono da Ideaware | No | Massima riservatezza; qualità sotto i modelli migliori, da misurare; hardware a carico tuo (sotto) |
| **Mistral** con endpoint UE | UE (Francia), azienda europea | No sui piani a pagamento | Regionale a circa 1,1 volte il listino; conservazione predefinita 30 giorni, zero conservazione su richiesta; occhio ai «Labs models» che invece addestrano |
| **OVHcloud, Scaleway, IONOS** (modelli aperti serviti in UE) | UE (Francia, Germania) | No; zero conservazione dichiarata | Modelli aperti di altri (Qwen, Llama, Mistral, gpt-oss, GLM); certificazioni dichiarate da verificare |
| **Claude via AWS Bedrock** con profilo UE (Francoforte, Milano) | UE, ma AWS è americana | No | Non tutti i modelli più recenti sono già nel profilo UE: Opus 5.5 e Sonnet 5.5 da verificare nella console |
| **OpenAI** con residenza UE | UE, a progetto, con zero conservazione | No (API) | Solo per progetti nuovi; circa +10% sui modelli recenti; azienda americana |
| **Gemini via Vertex AI** regione UE | UE, Google è americana | No (API) | Listino instabile (rincari dal 1/12/2026) |
| **Claude API di Anthropic diretta** | Stati Uniti: nessuna regione UE oggi | No (condizioni commerciali, DPA incluso) | Adatta ai dati senza informazioni personali: codice, dati sintetici |

**Abbonamento (Claude Pro, Max, Team) invece delle API**

- **Pro e Max** sono piani per consumatori: niente DPA, addestramento sulle conversazioni attivo se non lo spegni,
  conservazione fino a 5 anni se acconsenti. Le condizioni chiedono una **chiave API** per l'uso automatico e per i
  prodotti costruiti con l'Agent SDK. Quindi: **sì** per lo sviluppo interattivo che fai tu (come adesso, con
  l'addestramento spento nelle impostazioni), **no** per gli agenti di Iconweave OS e **no** per i dati dei clienti.
- **Team ed Enterprise** hanno condizioni commerciali con DPA e niente addestramento; Team non offre residenza UE né
  zero conservazione. Restano piani per l'uso interattivo, non un motore per agenti automatici.
- Da ottobre 2026 Max, Ultra e Team includerebbero crediti API mensili usabili con una chiave della Console:
  **notizia da fonti secondarie, da verificare** sul tuo account; se vera, abbassa il costo del confronto.

**Modello locale**

- Il tuo Mac (M3 Max, 64 GB) regge modelli aperti di fascia media: gpt-oss-20b, Qwen da 27–32 miliardi di
  parametri, Devstral Small di Mistral. Non regge bene gpt-oss-120b (servono più di 64 GB) né i modelli più grandi
  (GLM, Kimi), che vogliono server con più GPU.
- I server Hostinger senza GPU non bastano per un modello utile; un server con GPU dedicata è un costo nuovo (D05).
- Adatto a: smistamento della posta, estrazione di dati, prime bozze con dati personali che non devono uscire.
  Meno adatto, oggi, a: agente che scrive codice su tutto il repository e ragionamenti lunghi del CEO. Lo dirà il
  confronto.
- Con un modello aperto Ideaware resta utilizzatore; diventerebbe fornitore solo modificandolo in modo sostanziale e
  mettendolo sul mercato.

### Raccomandazione (aggiornata il 17/11/2026)

1. **Dividere per tipo di dato, non per fornitore unico.**
   - *Dati personali e riservati* (email, anagrafiche, fatture, trattative): solo **modello in UE**. Prima scelta
     Mistral con endpoint UE; alternativa un **modello locale** sul tuo Mac per i compiti semplici.
   - *Dati senza informazioni personali* (codice del repository, dati sintetici, ricerca su fonti pubbliche):
     **Claude**, oggi il più forte sul codice; via API diretta, o via Bedrock UE se preferisci tenere anche questo in
     Europa.
   - In entrambi i casi, con condizioni commerciali e DPA. Mai un abbonamento per consumatori.
2. **Candidati del confronto**: Claude (API o Bedrock UE), Mistral (endpoint UE) e un modello locale (gpt-oss-20b o un
   Qwen di fascia media). OpenAI con residenza UE resta facoltativo come quarto.
3. **Sei casi del confronto**, quelli della baseline: qualificazione di un lead, bozza di offerta, smistamento della
   posta, ricerca con fonti, Issue con test, consuntivo economico. Per ognuno: ingresso ammesso, risultato atteso,
   errori gravi, griglia di voto. Solo dati sintetici: nessun dato vero esce prima del DPA e della DPIA.
4. **Tetto del confronto**: 100 € una tantum (mia stima d'ordine di grandezza); il modello locale non costa token.
5. **Prima di usare dati veri**: DPA firmato con il fornitore, registro dei trattamenti aggiornato, DPIA, informativa
   privacy aggiornata per clienti e lead, breve formazione sull'AI per chi usa il sistema, inventario dei sistemi AI
   in uso. Una parte di questi passi richiede un consulente: non li chiude il codice.

### Che cosa serve da te

- Il sì alla divisione per tipo di dato, ai candidati e al tetto del confronto.
- La creazione degli account API dei fornitori scelti e delle chiavi, **fatta da te** nel tuo terminale, chiavi solo
  nel `.env` (D04 resta aperta).
- Spegnere l'addestramento sulle conversazioni nelle impostazioni del tuo abbonamento Claude, se non l'hai già fatto.
- Sentire un consulente privacy sui punti indicati sopra.
- Dipendenze: il caso «Issue con test» ha bisogno del repository pilota (D01); l'agente che scrive codice in modo
  produttivo ha bisogno dell'Host B isolato (D05). Il confronto sugli altri cinque casi può partire prima.

### Un modello per agente, scelto dal proprietario (17/11/2026)

**Indicazione del proprietario**: il software non deve dipendere dal modello. Per ogni agente il proprietario sceglie
fornitore e modello dalla dashboard (per esempio CEO → Fable 5.2, CTO → Opus 5.5, CMO → GPT-6). È la sostituibilità
già chiesta dalla baseline (sezione 21) e lascia D03 aperta senza fermare lo sviluppo: la scelta del modello diventa
un'impostazione, non codice.

**Come funziona (proposta, da realizzare)**

- **Catalogo dei modelli**: fornitore, identificativo, regione dei dati (locale, UE, Stati Uniti), DPA sì/no,
  prezzi per token con la data, capacità (strumenti, risposte strutturate, contesto). Aggiornato a mano.
- **Assegnazione per agente**: fornitore, modello, livello di ragionamento, modello di riserva. A versioni, in sola
  aggiunta, come la policy; la cambia solo il proprietario. Cambiare modello non concede strumenti né permessi.
- **Prima di ogni chiamata, controlli deterministici** (nessun LLM, regola 1): classe dei dati del compito contro
  regione del modello, budget prenotato, arresto di emergenza.
- **Adattatori** (`LLMProvider`): uno per Anthropic (API diretta, Bedrock, Vertex) e uno «compatibile OpenAI» (OpenAI,
  Mistral, Scaleway, OVHcloud, IONOS, modelli locali con Ollama, LM Studio o llama.cpp). Risposte sempre controllate
  con lo schema Zod; registro di modello, token, costo, durata ed esito.
- **Agente che scrive codice**: la scelta è strumento più modello, tramite `CodingAgentProvider`; all'inizio uno solo
  (Claude Agent SDK).
- **Qualità visibile**: accanto a ogni modello, l'esito dell'ultimo confronto sui casi del ruolo.
- Governor, permessi, calcoli e notifiche non usano mai un modello, qualunque sia l'impostazione.

**Classe dei dati: fissata dal codice, con forzatura del proprietario** (decisione del proprietario, 17/11/2026)

- Ogni compito ha la sua classe di dati scritta nel codice (pubblici, non personali, riservati, personali), con i
  suoi test. Dalla dashboard non si abbassa; alzarla (più protezione) è sempre ammesso. Regola di base: dati
  personali solo a modelli locali o in UE.
- Quando il proprietario assegna un modello che la classe non ammette, la pagina lo dice in parole (quale compito,
  quali dati, dove li tratterebbe il modello) e offre due scelte: **«Annulla»** e **«Forza»**.
- **«Forza»** è un allentamento del proprietario, trattato come quelli della policy (regola 6):
  - solo il proprietario, dalla dashboard con la sua sessione; **nessun agente può forzare**, né chiedere di farlo
    al posto suo;
  - motivo obbligatorio e una seconda conferma che ripete compito, classe dei dati, modello e regione;
  - vale solo per quella coppia agente–modello e quel compito, non per gli altri;
  - registrata nella storia delle assegnazioni (nuova versione) e nell'audit, con chi, quando e perché;
  - finché è attiva, una fascia la segnala nella pagina dei modelli, nella scheda dell'agente e nel riepilogo delle
    Impostazioni, e ogni chiamata forzata è segnata come tale nel registro;
  - si toglie in qualsiasi momento (è una restrizione, quindi immediata); **scade da sola dopo 30 giorni**
    (confermato dal proprietario il 17/11/2026), rinnovabile solo con un nuovo motivo e una nuova conferma; alla
    scadenza le chiamate tornano a essere negate e il proprietario riceve un avviso;
  - riassegnare un modello ammesso chiude la forzatura da sola.
- La forzatura non rende lecito un trattamento: serve a non bloccare il proprietario e a lasciare traccia della
  scelta (responsabilità del titolare, GDPR). DPA e valutazione d'impatto restano necessari.
- La forzatura vale per la classe dei dati, non per il resto: arresto di emergenza, budget e permessi continuano a
  negare la chiamata.

**Aggregatori di modelli (OpenRouter e simili)** (aggiunto il 17/11/2026, su richiesta del proprietario)

- Entrano come un fornitore in più del catalogo: espongono il formato compatibile OpenAI, quindi li copre lo stesso
  adattatore, senza codice dedicato.
- **Pro**: una chiave e una fattura per molti modelli; il confronto D03 su tanti candidati diventa semplice ed
  economico; modello di riserva automatico se un fornitore è giù.
- **Privacy**: l'aggregatore è un responsabile del trattamento in più (serve il suo DPA, oltre a quello con il
  fornitore a valle), e per impostazione predefinita sceglie lui il fornitore a valle, che può cambiare a ogni
  richiesta. OpenRouter permette di imporre l'instradamento in UE (UE, SEE, Regno Unito, Svizzera; solo piani
  Business ed Enterprise, con fallimento della richiesta piuttosto che uscita dalla regione), i soli fornitori a
  conservazione zero e un fornitore fisso; il suo DPA ha un'appendice per il solo trattamento in UE, da chiedere per
  iscritto. L'aggregatore dichiara di non garantire le politiche dei fornitori a valle. Alternative con sede in UE da
  verificare: Requesty (Francoforte), Eden AI, Opper; LiteLLM si installa sui propri server ma aggiunge poco al nostro
  adattatore.
- **Limiti**: funzioni proprie dei fornitori (cache dei prompt di Anthropic, livello di ragionamento, pensiero di
  Fable e Opus) non sempre passano intatte; ricarico sui prezzi e limiti propri; non adatto all'agente che scrive
  codice (l'Agent SDK parla con Anthropic); proprietà e condizioni possono cambiare (una fonte secondaria riporta
  l'acquisizione di OpenRouter da parte di Stripe, non verificata).
- **Nel catalogo**: una voce di aggregatore indica aggregatore, modello, **fornitore a valle fisso**, regione e
  conservazione. Per la classe dei dati vale la regione **peggiore** della catena: OpenRouter in UE con fornitore fisso
  in UE e conservazione zero vale «UE»; con fornitore a valle libero vale «Stati Uniti» (niente dati personali, salvo
  forzatura del proprietario). Se l'aggregatore non permette di fissare il fornitore, la voce vale «Stati Uniti».
- **Proposta**: sì per il confronto D03 (solo dati sintetici) e per i dati senza informazioni personali; per i dati
  personali solo con instradamento UE, conservazione zero, fornitore fisso e DPA con l'appendice UE; per il CTO, e per
  il CEO se usa Claude, fornitori diretti.

**Lavoro, in due blocchi**: (1) catalogo, assegnazioni a versioni, classe dei dati con forzatura e adattatore
Anthropic; (2) adattatore compatibile OpenAI (che copre anche gli aggregatori), prenotazione del budget e confronto
collegato alla pagina.

---

## D06 — Budget e deleghe

### Che cosa si decide

Quanto il sistema può spendere ogni mese, per quanto tempo, divisione per voce, chi può consumare in autonomia e con
quali tetti. La baseline propone **400 €/mese per tre mesi, pubblicità esclusa**, mai approvati (sezione 32), e chiede
per ogni budget: responsabile, ambito, importo, durata, soglia di allarme, approvatore e versione (sezione 33).

### Le opzioni

| Opzione | In breve | Pro | Contro |
| --- | --- | --- | --- |
| **A. 400 €/mese per tre mesi, come proposto** | Si approva il numero della baseline | Semplice, già ragionato | Un tetto unico non dice dove va la spesa; la baseline stessa avverte che lo scenario alto (fino a 740 €/mese a regime) non ci sta |
| **B. 400 €/mese come tetto, a scaglioni per voce** (consigliata) | Tetto mensile massimo invariato, ma ogni voce ha il suo limite e il primo mese si parte bassi | Spesa controllata voce per voce; si alza solo con una tua decisione ai gate | Qualche numero in più da approvare |
| **C. Nessun budget per ora** | Si resta a progettazione e simulazioni | Zero rischi di spesa | Lo Sprint 2 non parte: niente agenti, niente confronto D03 |

### Raccomandazione: opzione B

Tetto complessivo **400 €/mese per tre mesi**, IVA esclusa, pubblicità esclusa, importi in euro (le fatture in dollari
convertite al cambio del giorno della fattura). Ripartizione proposta per il primo mese, da rivedere al gate G2:

| Voce | Tetto mensile | Altri tetti |
| --- | --- | --- |
| Confronto dei modelli (D03) | 100 € una tantum | Solo nel primo mese |
| API dei modelli per gli agenti | 120 € | 8 € al giorno; 2 € per singolo lavoro |
| Agente che scrive codice | 80 € | 10 € per Issue |
| Infrastruttura nuova (VPS D05, backup, segreti D04) | 60 € | Da confermare col capacity planning |
| Riserva | il resto, fino a 400 € | Si usa solo con una tua decisione |

Regole: allarme al 50% e all'80% di ogni voce (notifica Telegram), blocco dei nuovi consumi al 100%; un esito incerto
tiene una riserva prudenziale finché non è riconciliato; nessuna voce compensa un'altra da sola. I servizi già pagati
(Google Workspace, Fatture in Cloud, Hostinger esistente) non sono spesa nuova: si mostrano a parte come costo
attribuito. Lo sviluppo del progetto (questo lavoro con Claude) ha un budget **separato**, come chiede la baseline.

**Deleghe**, cioè chi spende senza chiederti ogni volta:

- Gli agenti consumano solo token dei modelli, dentro i tetti sopra. Nessun agente compra, si abbona o cambia piano:
  è L3, lo fai tu.
- CEO al grado **A** (osservatore): legge e prepara il briefing, non assegna lavoro né spende per iniziative.
- I limiti della baseline restano come proposti: 3 iniziative al giorno, 2 di Ricerca insieme, 5 decisioni ordinarie
  al giorno sottoposte a te. Li approvi insieme al budget (S0 04 e S0 05).
- Cambiare un tetto verso l'alto è sempre una tua decisione con motivo e versione; abbassarlo può farlo anche il
  sistema.

### Attenzione: oggi il codice non sa ancora far rispettare un budget

Il Governor applica livelli, permessi e arresto di emergenza, ma **non c'è ancora** la prenotazione del costo prima di
un lavoro a pagamento, il consuntivo né il blocco al tetto (sezione 33). Proposta: approvare il budget adesso, ma far
partire il **consumo autonomo** solo dopo che quel controllo è scritto e provato. Il confronto D03 può partire prima,
perché lo lanci e lo guardi tu, senza agenti autonomi.

### Che cosa serve da te

- La scelta tra A, B e C e, se B, il sì ai tetti per voce (o i tuoi numeri).
- Il sì ai limiti di iniziative e decisioni e al grado A del CEO.
- Chi approva (tu) e la data di revisione (proposta: gate G2, settimana 6).

---

## Fonti dei prezzi non Anthropic (consultate il 17/11/2026, da verificare sui listini ufficiali)

- [OpenAI, pagina dei prezzi](https://developers.openai.com/api/docs/pricing)
- [BenchLM, prezzi OpenAI novembre 2026](https://benchlm.ai/openai/api-pricing)
- [TechCompare, prezzi OpenAI](https://www.techcompare.app/llm-pricing-calculator/openai-api-pricing)
- [API Evangelist, prezzi OpenAI](https://apievangelist.com/2026/11/06/openai-api-pricing-what-every-model-costs-per-million-tokens/)
- [CloudZero, prezzi OpenAI](https://www.cloudzero.com/blog/openai-pricing/)
- [Fastero, prezzi Gemini](https://fastero.com/blog/gemini-api-pricing)
- [Maximem, prezzi Gemini](https://www.maximem.ai/blog/gemini-api-pricing-2026)
- [Requesty, prezzi Gemini](https://www.requesty.ai/blog/gemini-api-pricing)
- [Modelpricing.ai, prezzi Google](https://modelpricing.ai/models/google)
- [Price Per Token, Mistral Large 4](https://pricepertoken.com/pricing-page/model/mistral-ai-mistral-large-4)
- [Price Per Token, Mistral Medium 3.5](https://pricepertoken.com/pricing-page/model/mistral-ai-mistral-medium-3.5)
- [CloudZero, prezzi Mistral](https://cloudzero.com/blog/mistral-api-pricing)

## Fonti su privacy, AI Act, abbonamenti e modelli locali (consultate il 17/11/2026, quasi tutte secondarie)

- [ICT Security Magazine, legge 132/2025 e GDPR](https://www.ictsecuritymagazine.com/articoli/legge-132-2025-ia/)
- [Compliance Hub, legge sull'AI per le imprese](https://www.compliancehub.it/2025/11/05/la-nuova-legge-sullintelligenza-artificiale-il-quadro-regolatorio-per-le-imprese-italiane/)
- [gdpr.it, obblighi per i datori di lavoro](https://www.gdpr.it/entrata-in-vigore-la-legge-132-2025-sullintelligenza-artificiale-nuovi-obblighi-per-i-datori-di-lavoro/)
- [Digital Omnibus on AI, regolamento 2026/1744](https://www.regulation-ai.eu/en/omnibus/)
- [AI Act Explorer, Digital Omnibus](https://artificialintelligenceact.eu/ai-act-explorer/digital-omnibus/)
- [Cooley, scadenze rinviate dall'Omnibus](https://cdp.cooley.com/digital-ai-omnibus-delays-key-deadlines-introduces-new-rules/)
- [Workloft, regioni di Claude](https://workloft.ai/labs/notes/claude-two-regions-2026-08-14.html)
- [Kontinent, Claude in UE: quattro strade](https://kontinent.ai/en/blog/claude-in-the-eu-four-ways-compared)
- [Anthropic, Claude in Amazon Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock)
- [AWS, inferenza tra regioni UE](https://aws.amazon.com/blogs/machine-learning/unlocking-ai-flexibility-in-europe-a-guide-to-cross-region-inference-for-eu-data-processing-and-model-access/)
- [OpenAI, residenza dei dati in Europa](https://openai.com/index/introducing-data-residency-in-europe/)
- [The Decoder, Mistral e trattamento in UE](https://the-decoder.com/mistral-now-offers-eu-data-processing-and-priority-access-but-both-come-with-important-limits/)
- [Waimakers, Mistral e GDPR](https://www.waimakers.com/en/resources/gdpr-compliance/mistral-ai)
- [Lyceum, fornitori di LLM ospitati in UE](https://lyceum.technology/magazine/eu-hosted-llm-api-providers-compared/)
- [Prem AI, API LLM europee](https://www.premai.io/blog/european-llm-apis/)
- [Anthropic, Agent SDK con il piano Claude](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- [Anthropic, aggiornamento delle condizioni per consumatori](https://www.anthropic.com/news/updates-to-our-consumer-terms)
- [Anthropic, titolare o responsabile del trattamento](https://support.claude.com/en/articles/9267385-does-anthropic-act-as-a-data-processor-or-controller)
- [Compound, Claude Team e GDPR](https://compound.law/en-DE/tools/claude-team-gdpr/)
- [Layer3 Labs, modelli locali per il codice](https://www.layer3labs.io/guides/best-local-llm-for-coding)
- [Sysart, modelli aperti a confronto](https://sysart.consulting/insights/best-open-weight-llms-2026/)
- [OpenRouter, residenza dei dati in UE](https://openrouter.ai/docs/guides/features/sovereign-ai)
- [OpenRouter, DPA](https://openrouter.ai/data-processing-agreement)
- [OpenRouter, conservazione zero](https://openrouter.ai/blog/insights/zero-data-retention/)
- [Conduct Atlas, privacy policy di OpenRouter](https://conductatlas.com/platform/openrouter/openrouter-privacy-policy/data-retention/)
- [Requesty, gateway UE a confronto](https://www.requesty.ai/blog/eu-ai-gateways-compared-2026)
- [Eden AI, alternative europee a OpenRouter](https://www.edenai.co/post/top-european-alternatives-to-openrouter)
- [Opper, alternative a OpenRouter](https://opper.ai/blog/openrouter-alternatives)
- [Opper, OpenRouter e LiteLLM](https://opper.ai/blog/openrouter-vs-litellm)
