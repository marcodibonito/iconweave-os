# Stile della dashboard

Decisione del proprietario (14 novembre 2026, in `docs/DECISIONI.md`): l'interfaccia deve essere il più possibile
uguale all'immagine di riferimento `docs/design/riferimento-dashboard-chiaro.png`, con il verde `#84a51c` al posto del
viola dell'immagine e `#294922` come colore primario dei testi. Sostituisce lo stile scuro e viola del 13/11/2026
(`riferimento-dashboard.webp`, che resta nel repository come storia). L'immagine fa fede per l'aspetto; questo
documento ne ricava le regole e dice che cosa non si è riprodotto. I contenuti dell'immagine (riunioni, compiti,
abbonamento premium) sono di un'altra applicazione: si copia lo stile, i blocchi si riempiono con dati veri.

Per la sola fascia laterale c'è un secondo riferimento, `docs/design/riferimento-fascia-laterale.webp`: di quell'immagine
il proprietario ha tenuto la disposizione della barra di sinistra (logo in alto, menu al centro, comando di servizio in
basso), non il fondo bianco né la lineetta chiara della voce attiva, provati e tolti (decisione del 16/11/2026): la
fascia resta verde, con i colori di prima. Più tardi, lo stesso giorno, il proprietario ha messo al posto del quadrato
bianco della voce attiva una barra verticale verde scuro (`--ink`) sul bordo sinistro della fascia. Il resto
dell'immagine non conta.

Tutti i colori, i raggi, le ombre e le misure stanno come variabili in `:root` di `apps/web/src/app/globals.css`; fuori
da `:root` il foglio di stile usa solo variabili (lo controlla `apps/web/src/app/palette.test.ts`, salvo le icone SVG
incorporate). I componenti condivisi sono in `apps/web/src/components/` (`ui.tsx`, `shell.tsx`, `icons.tsx`).
Le icone sono quelle di Lucide (`lucide-react`, decisione del proprietario del 16/11/2026): `icons.tsx` è l'unico file
che le importa e sceglie quale icona di Lucide corrisponde a ogni significato; le pagine usano solo i suoi nomi.

## Carattere generale

Interfaccia chiara: un pannello grigio chiarissimo che occupa tutta la finestra, senza angoli arrotondati (decisione
del proprietario, 14/11/2026, che sostituisce il pannello staccato dai bordi su sfondo salvia del riferimento), schede
bianche senza bordo con ombre morbide verdastre, molto spazio. Un solo colore d'accento, il verde di base, per ciò che è attivo
o primario; il verde molto scuro per i pulsanti scuri e il testo sulle superfici verdi. I colori di stato servono solo
a dire uno stato (scaduto, in scadenza, pagato, incerto), mai come decorazione.

## Tipografia

Decisione del proprietario (17/11/2026): due caratteri, titoli in Barlow Condensed 500 (la prima richiesta era 400,
corretta a 500 lo stesso giorno) e testo in Quicksand, entrambi da `next/font/google` in `apps/web/src/app/layout.tsx`,
scaricati durante la build e serviti dall'applicazione (il browser non contatta Google), `display: 'swap'`,
sottoinsieme precaricato `latin` (comprende le lettere accentate italiane, «€», «−» e la punteggiatura usata: `latin-ext`
non serve; gli altri sottoinsiemi restano dichiarati e il browser li scarica solo se una pagina ne usa i caratteri).

| Ruolo | Carattere | Pesi caricati | Variabile | Pila di riserva |
| --- | --- | --- | --- | --- |
| Titoli, intestazioni, numeri grandi | Barlow Condensed | solo 500 (pesi statici) | `--font-heading` | `--font-heading-stack`: Avenir Next Condensed, Arial Narrow, Roboto Condensed, poi i caratteri di sistema |
| Testo | Quicksand | variabile, 300–700 (il foglio usa 400, 500, 600, 700) | `--font-body` | `--font-body-stack`: caratteri di sistema |

- **Che cosa è un titolo**: un solo elenco, la regola `:is(…)` in fondo a `globals.css` (sezione «Titoli: un solo
  elenco»), che dà `font-family: var(--font-heading-stack)` e `font-weight: 500`. Comprende `h1`–`h4`, `legend`, titolo
  di pagina (`.ui-page-title`), saluto della Home (`.home-greeting`), titolo dell'accesso (`.auth-title`), titoli di
  scheda, finestra, passo e gruppo (`.ui-card-title`, `.ui-dialog-title`, `.ui-step-title`, `.ui-legend`), titolo dello
  stato vuoto (`.ui-empty-title`), titoli di sezione del cruscotto, del governo, del tema e della posta (`.fin-sub`,
  `.fin-signal-title`, `.fin-chart-title`, `.fin-key-label`, `.gov-cap-title`, `.theme-choice-title`,
  `.theme-preview-title`, `.em-responsibility-title`), titoli della Home (`.home-approvals-title`, `.ring-title`,
  `.home-tile-title`, `.home-new-label`), intestazioni di gruppo e di giorno di scadenze e calendario
  (`.dl-group-title`, `.calv-list-day`, `.cal-month`) e i numeri grandi (`.ui-tile-value`, `.ui-stats dd`,
  `.stat-value`, `.ui-ring-label`, `.ring-mini-label`, `.ring-count`, `.fin-key-value`, `.fin-figure-value`,
  `.inv-counts dd`, `.ui-amount`, `.ui-version-amount`, `.dl-date-day`).
- **Non sono titoli**, restano testo: intestazioni delle colonne, etichette dei campi, pulsanti, schede di
  navigazione, pillole, voci di menu, sopratitoli (`.ui-eyebrow`, `.ring-kicker`), etichette dei riquadri
  (`.ui-tile-label`), titoli delle righe degli elenchi e frasi d'avviso in evidenza (`.gov-stop-title`,
  `.em-alarm-title`). Dentro un titolo, le parti di testo hanno il carattere del testo (`.fin-missing`,
  `.fin-figure-detail`, `.calv-list-link`).
- **Titoli sempre a 500**: le regole dei singoli titoli danno solo corpo e spaziatura, mai famiglia o peso (lo controlla
  `apps/web/src/app/typography.test.ts`); `strong`, `b` e gli importi negativi dentro un titolo restano a 500. Il
  carattere stretto sembra più piccolo a parità di corpo: i corpi dei titoli sono saliti del 12–20% e la spaziatura
  negativa dei titoli è stata tolta (il carattere è già stretto).
- **Testo**: `body` in Quicksand 400; i pesi che distinguono (pulsanti, etichette, voce attiva, importi, pillole,
  intestazioni di tabella) restano 500, 600 o 700. Nessuna regola usa 800 o 900 (Quicksand arriva a 700), e `body` ha
  `font-synthesis-weight: none`: un peso che manca si vede, non si simula. Quicksand non ha il corsivo: dove il foglio
  chiede `font-style: italic` il browser inclina il tondo.
- **Cifre tabellari**: Barlow Condensed ha `tnum` (nei numeri grandi `tabular-nums` funziona); Quicksand non ha `tnum` e
  le sue cifre sono proporzionali, quindi nel testo `tabular-nums` non ha effetto (colonne degli importi, righe di
  totale, contatori): punto aperto, da decidere.
- **Codice**: resta nel monospace di sistema (`ui-monospace`).

Corpi cambiati (prima → dopo): titolo di pagina `clamp(1.875rem, 3.4vw, 2.625rem)` → `clamp(2.125rem, 3.85vw, 3rem)`;
saluto `clamp(2rem, 3vw, 2.875rem)` → `clamp(2.25rem, 3.4vw, 3.25rem)`; accesso 1.5 → 1.75rem; scheda e finestra
1.25 → 1.4375rem; approvazioni della Home 1.375 → 1.5625rem; passo, gruppo dei moduli, sezioni del cruscotto e titolo
del grafico 0.9375 (o il corpo del testo) → 1.0625rem; stato vuoto, mese del calendario, anteprima del tema,
riquadri della Home → 1.0625rem; «Nuovo» e titolo degli anelli 0.875 → 1rem; etichetta dei numeri chiave del cruscotto
0.875 → 1rem; giorno nell'elenco del calendario 0.875 → 1rem; gruppo delle scadenze 0.8125 → 0.9375rem; permesso
dell'agente 1 → 1.125rem; tema e responsabilità 1.0625 → 1.1875rem. Numeri: riquadri riepilogativi 2.125 → 2.5rem
(telefono 1.625 → 1.875rem); anello grande 3.125 → 3.5rem; anello piccolo 0.75 → 0.9375rem; anello vuoto 1.75 → 2rem;
numeri chiave del cruscotto 1.75 → 2rem (telefono 1.5 → 1.75rem); cifre del cruscotto 1.25 → 1.4375rem; statistiche
1.875 → 2.125rem; `.stat-value` `clamp(2.125rem, 3.6vw, 2.875rem)` → `clamp(2.375rem, 4vw, 3.25rem)`; conteggi delle
importazioni, importo della versione e giorno della scadenza 1.375 → 1.625rem; importo dell'F24 1.875 → 2.125rem.
I corpi elencati qui sono i valori scritti nel foglio, prima del moltiplicatore qui sotto.

### Moltiplicatore dei caratteri (`--font-scale`)

Decisione del proprietario (17/11/2026): caratteri più grandi del 10%, solo i caratteri (titoli e testo), non spazi,
riquadri, icone o bersagli.

- **Catena delle dimensioni**: il browser dà il carattere predefinito (di solito 16px); `html { font-size:
  calc(var(--scale) * 100%) }` lo porta a 13,6px, e quello è il rem di tutto il foglio (spazi, riquadri, icone di
  `components/icons.tsx`, bersagli e caratteri). `body` prende `var(--text-md)`; ogni altro corpo è scritto in rem o con
  una variabile `--text-*`. Gli elementi senza un corpo proprio (titoli `h1`–`h4` senza classe, `font: inherit` di
  pulsanti e campi) ereditano da `body` o dal genitore, quindi sono già scalati.
- **Dove sta il moltiplicatore**: `--font-scale: 1.1` in `:root`, accanto a `--scale`. Le variabili lo incorporano
  (`--text-xs|sm|note|md: max(var(--text-min), calc(<rem> * var(--font-scale)))`, `--text-lg: calc(1.25rem *
  var(--font-scale))`) e ogni corpo scritto come valore è `calc(<valore> * var(--font-scale))`, `clamp(…)` compreso
  (moltiplicato per intero: minimo, preferito e massimo crescono insieme). Una dichiarazione con `var(--text-*)` non si
  moltiplica di nuovo. `html` non cambia: toccare `--scale` o il rem muoverebbe tutta l'interfaccia, `--font-scale` no.
- **Inventario** (17/11/2026): 225 dichiarazioni `font-size`; 174 con una variabile `--text-*`; 50 scritte come valore e
  ora moltiplicate (43 in rem, 3 `clamp`, 3 alzate alla soglia, 1 campo a tocco); 1 eccezione, `html` (è il rem). Nessun
  valore relativo (`em`, `%`, `inherit` nei `font-size`); l'unico abbreviato è `font: inherit` di pulsanti e campi, che
  eredita. Nessun `font-size` in linea nei componenti né testo SVG. Lo controlla `apps/web/src/app/typography.test.ts`
  (ogni `font-size` usa `--font-scale` una volta sola, direttamente o tramite `--text-*`, oppure è relativo o
  un'eccezione elencata; `--font-scale` 1.1, `--scale` 0.85; `--text-min` 13px; nessun corpo sotto 13px).
- **Soglia di leggibilità: 13px** (decisione del proprietario, 17/11/2026; prima 12px): `--text-min: 13px` è un minimo
  assoluto, scritto in un punto solo di `:root`. Con il carattere predefinito `--text-xs` (0.825rem ≈ 11,2px) e
  `--text-sm` (0.89375rem ≈ 12,2px) valgono 13px (prima 12px e ≈ 12,2px); `--text-note` (≈ 13,1px), `--text-md`
  (≈ 14,0px) e i corpi scritti in rem non cambiano. I campi a tocco restano `max(16px, …)`. Tre corpi da 0.6875rem
  (≈ 10,3px con il 10%: sopratitolo degli anelli `.ring-kicker`, conteggio sull'icona dell'intestazione
  `.topbar-icon .nav-badge` e sulla barra in basso del telefono `.nav-badge`) sono
  `max(var(--text-min), calc(0.6875rem * var(--font-scale)))`, cioè 13px; i conteggi stanno nell'interlinea di 1.125rem
  (≈ 15,3px: cifre alte 9,1px) e si allargano verso sinistra (`min-width`).
- **Contenitori verificati per il 10%** (con la soglia di allora, 12px; rem 13,6px, larghezze medie di Quicksand
  0,481em a 600 e di Barlow Condensed 0,349em a 500, dai dati di `next/font`): anello piccolo (diametro interno
  ≈ 37,5px, «100%» ≈ 30px a 14px); anello grande (corda utile ≈ 126px, «100%» ≈ 110px a 52px, solo nell'anteprima dello
  stile); giorni del calendario della Home (cerchio di 30,6px, due cifre ≈ 16px su 21px di riga) e della vista del mese
  (pillola di 25,5px, 13,1px di carattere; la cella è alta almeno 6.5rem ed è una cella di tabella, che cresce); pulsanti,
  campi e pillole (`min-height` o altezza dal contenuto, file di comandi che vanno a capo). Allora l'unico adattamento
  fu sul telefono: le schede dell'intestazione (`.topbar-tab`) vanno a capo tra le parole (`white-space: normal`,
  centrate) invece di far scorrere la pagina.
- **Contenitori verificati per la soglia a 13px** (17/11/2026), misurati in Chrome con i file veri dei due caratteri
  (Quicksand variabile, Barlow Condensed 500) e il foglio di stile vero: cambiano solo i testi a `--text-xs`,
  `--text-sm` e i tre corpi da 0.6875rem, di 0,8–1px. Adattati (solo dove serviva):
  - conteggio della fascia (`.nav-badge`): «99+» in Quicksand 700 è largo 22,3px (20,6 a 12px); con i margini interni
    di 0.375rem l'etichetta (32,5px) finiva a 97,1px, oltre il bordo della fascia (95,2px). Margini a 0.25rem: 29,1px,
    finisce a 93,7px. Vale anche sull'icona dell'intestazione (copre l'angolo dell'icona come prima, 29,1px) e sul
    telefono, che li aveva già: lì «99+» sporge 3,4px dalla voce, contro 4,5px di spazio fino alla voce accanto;
  - riquadri in alto della Home (da 1280px, alla larghezza minima di 144,5px): il dato più lungo, «NN lead da qualificare,» in Quicksand 400, è largo
    fino a 132,95px (122,7 a 12px) contro 124,1px utili: il CRM andava su tre righe e si troncava a «qualificare, 3…».
    Margini laterali del riquadro da 0.75rem a 0.375rem: 134,3px utili, due righe fino a 99 lead (con tre cifre si
    troncava già a 12px). In altezza due righe da 13 × 1,35 = 17,55px più il titolo (20,7px) fanno 57,8px contro 131px
    utili: il titolo comincia a 74px dall'alto (76,7 prima), sotto il disegno nella sua colonna;
  - anelli delle fatture: il sopratitolo «RICEVUTE» (700, maiuscolo, spaziato) è largo 66px (61 a 12px); tra 760 e
    circa 840px di finestra accanto all'anello restavano 50–60px e usciva dalla scheda (2,5px a 760px). Ora il titolo
    chiede almeno 4.875rem (66,3px) accanto all'anello (`flex: 1 1 4.875rem`) e altrimenti va sotto (`flex-wrap`); da
    circa 840px resta accanto, come prima;
  - schede dell'intestazione sul telefono: con un conteggio su Giornata e uno su Amministrazione la riga era larga
    300px già a 12px (314px a 13px, 336px con due «99+») contro 293px disponibili a 320px, perché «Amministrazione»
    (103,8px) non si spezza. Ora anche il conteggio va a capo sotto l'etichetta quando serve (`flex-wrap: wrap`,
    centrato): la riga resta di 293px in ogni caso provato, schede alte 40–50px.

  Verificati e non toccati (calcolati dalle larghezze dei caratteri): pillole `.ui-pill` (altezza dal contenuto, 24,6px invece di 23,4); intestazioni di tabella
  (le tabelle scorrono nel loro riquadro; fra 760 e 1279px quelle delle fatture vanno a capo); giorni dei calendari
  (`--text-note`, invariati) e intestazioni dei giorni della vista del mese («Mer» 23,7px in celle di 35px a 320px);
  fascia dei mesi delle fatture (colonne `max-content` che scorrono; la colonna cresce da circa 72 a 76px d'altezza
  oltre il `min-height` di 5.25rem); numero dell'anello piccolo `.ring-mini-label` (14px, non tocca la soglia).
- **Soglie in `em` delle media query** (per esempio `max-height: 39em` della fascia): nelle media query `em` e `rem`
  valgono il carattere predefinito del browser, non `html` né `--font-scale`; la colonna della fascia è in rem e fatta
  di icone (i conteggi sono posizionati in assoluto), quindi l'altezza e la soglia non cambiano. Le larghezze in `ch`
  (`--line-max`, `.ui-empty-text`) seguono il carattere: le righe restano dello stesso numero di caratteri.

## Colori

| Variabile | Valore | Uso |
| --- | --- | --- |
| `--base` | `#84a51c` | Verde di base: fascia laterale, pulsante primario, riquadro delle approvazioni, giorno di oggi |
| `--base-hover` | `#96b82a` | Passaggio del puntatore sul verde di base |
| `--base-strong` | `#5b7313` | Verde scuro per collegamenti e segni sul bianco (`--link`) |
| `--on-base` | `#16290f` | Testo e icone sul verde di base (mai bianco) |
| `--tint` / `--tint-strong` | `#eef3dc` / `#e2eac6` | Tinta verde pallida dove l'immagine ha il lilla: pulsante secondario, riquadro «Nuovo», riquadri delle icone |
| `--ink` / `--ink-hover` | `#1d3417` / `#2a4722` | Verde molto scuro al posto del blu notte dei pulsanti scuri; anche l'anello del fuoco (`--focus`) |
| `--bg` | `#dde3cb` | Sfondo verde salvia delle pagine senza pannello (accesso, «Servizio non raggiungibile», pagina non trovata); segue il tema ricordato dal browser |
| `--panel` | `#f5f5f5` | Pannello grande, a tutta finestra (14/11/2026; prima `#f8f9f3`); anche il fondo della pagina quando c'è il pannello |
| `--surface` | `#ffffff` | Schede, dialoghi, campi |
| `--surface-soft` / `--surface-hover` | `#f4f6ee` / `#eef1e5` | Righe e zone tenui, passaggio del puntatore |
| `--field-border` | `#848e76` | Confine dei campi dei moduli e del cerchio di spunta: l'unico contorno rimasto (3,44:1 sulla scheda) |
| `--separator` / `--divider` | `#cfd7bd` / `#edf0e5` | Linee di guida e tratteggi dell'agenda / separatori tra le righe di tabelle ed elenchi |
| `--text` | `#294922` | Testo principale e titoli |
| `--text-2` | `#5f6b58` | Testo secondario |
| `--text-3` | `#646e5c` | Etichette e note |
| `--on-ink`, `--on-strong` | `#ffffff` | Testo sul verde molto scuro, sul verde scuro e sul rosso pieno |

Colori di stato (testo / sfondo / segno per anelli, punti e bordi):

| Stato | Testo | Sfondo | Segno |
| --- | --- | --- | --- |
| Riuscito, pagato | `#1d6b5a` | `#d8f0e9` | `#2f9e86` |
| Attenzione (fatture ricevute da pagare, scaduto lieve) | `#a32b44` | `#fbe1e5` | `#d0566f` |
| Pericolo, errore | `#b42318` | `#fdecea` | `#c4202a` (pieno `#b42318`) |
| In scadenza, incerto | `#9a4a0b` | `#fde8d3` | `#c96a0a` |
| Informazione | `#1f4f99` | `#dde9fb` | `#3b6fc4` |
| Ambra | `#8a5a00` | `#fbf0cf` | — |
| Neutro | `#56604f` | `#eef0e9` | — |
| Accento | `#4a6110` | `#eef3dc` | — |

### Contrasti misurati (WCAG 2.x)

Calcolati dalla prova `palette.test.ts` sui valori di `globals.css`: testo almeno 4,5:1, icone e segni con un
significato almeno 3:1. Se un colore cambia, la prova lo ricontrolla.

| Primo piano su sfondo | Rapporto |
| --- | --- |
| `--text` su scheda / pannello / tinta | 10,14 / 9,30 / 8,93 |
| `--text-2` su scheda / pannello / tinta | 5,63 / 5,16 / 4,96 |
| `--text-3` su scheda / pannello | 5,35 / 4,91 |
| Collegamento `--base-strong` sul pannello | 4,93 |
| Collegamento `--base-strong` su scheda | 5,38 |
| `--on-base` sul verde di base | 5,43 |
| Bianco sul verde molto scuro | 13,50 |
| Bianco sul verde scuro / sul rosso pieno | 5,38 / 6,57 |
| Etichette di stato (testo sul proprio sfondo) | da 5,21 (ambra) a 6,49 (informazione) |
| Fuoco su scheda / sul verde di base | 13,50 / 4,74 |
| Confine dei campi su scheda / pannello / zona tenue / tinta | 3,44 / 3,15 / 3,15 / 3,03 |
| Segni di stato su scheda (riuscito, attenzione, pericolo, in scadenza, informazione) | 3,30 / 4,01 / 5,85 / 3,78 / 4,93 |
| **Bianco sul verde di base (non usato)** | **2,85** |

Con il pannello a `#f5f5f5` (14/11/2026) tutti i rapporti sul pannello scendono di circa il 3% e restano sopra le
soglie: nessun colore di testo o di segno è cambiato. Il più vicino alla soglia è `--text-3` sul pannello (4,91:1).

Il verde di base sul bianco ha 2,85:1: per questo non si usa mai come colore di testo o come unico segno di uno stato
sul bianco; dove compare (giorno di oggi, pulsante primario, quadratino dell'icona) è un fondo con il testo
`--on-base` sopra.

## Temi

Decisione del proprietario del 16/11/2026: l'interfaccia ha tre temi, preferenza di ogni utente, scelti in
Impostazioni · Tema (`/impostazioni/tema`).

- **Green** (predefinito): i colori qui sopra. `:root` di `globals.css` resta la fonte del verde e il valore di riserva:
  vale per chi non ha mai scelto, quando il tema non si legge e nella pagina di accesso di un browser che non ha ancora
  il cookie del tema (vedi «Pagina di accesso» qui sotto).
- **Blue**: nasce dal colore principale `#0082e4`, con la stessa struttura del verde e le derivate in tinta blu; pannello
  e schede restano `#f5f5f5` e `#ffffff`; i colori di stato (riuscito, attenzione, pericolo, in scadenza, ambra)
  restano identici, perché dicono uno stato; fa eccezione «informazione», che nel Blue è viola (17/11/2026), perché il
  suo blu si confondeva con le etichette d'accento e con la tinta del tema. Il bianco su `#0082e4` fa 3,95:1, sotto 4,5: sopra il blu va il
  blu notte `#021226`.
- **Personalizzato**: i 44 colori scelti uno per uno, a partire dal verde o dal blu, con l'anteprima e gli avvisi di
  contrasto dal vivo (stesse coppie e soglie della prova); si può salvare anche con avvisi, dopo una conferma.

I dati dei temi stanno in `apps/web/src/lib/themes.ts`; la struttura delle pagine riservate scrive sopra `:root` solo le
variabili del tema scelto, con nomi dell'elenco e valori `#rrggbb` controllati. Le coppie di contrasto
(`lib/palette-pairs.ts`) valgono per ogni tema predefinito: se una non passa si corregge il colore, mai la soglia. Il logo
(`public/SVG/logo.svg`) è un'immagine con i suoi colori e non cambia; le illustrazioni della Home seguono il tema (vedi
sotto); le ombre restano verdastre in ogni tema e la freccia
dei menu a tendina resta del grigio verde `#5f6b58` (è disegnata dentro un'immagine di fondo); la spunta delle caselle
segue `--on-base`.

### Pagina di accesso

Decisione del proprietario del 17/11/2026. Sulla pagina di accesso (e su «Servizio non raggiungibile» e sulla pagina non
trovata, fuori dal pannello) il server non sa chi è l'utente: vale l'ultimo tema usato su questo browser, ricordato nel
cookie `iw_theme` (solo il tema e, per il personalizzato, i colori; scritto a ogni accesso riuscito e a ogni salvataggio
del tema; l'uscita non lo cancella). Senza cookie, o con un valore non valido, è verde. I colori arrivano già nella
risposta del server, senza lampo: sfondo `--bg` (nel Blue `#cfdeed`), scheda, campi, pulsante e messaggi d'errore
usano solo variabili; le ombre restano verdastre come altrove.

Il logo è quello vero (`public/SVG/logo.svg`), non cambia con il tema e sta su un riquadro arrotondato largo 3,25rem,
con l'immagine larga 2,25rem. Il riquadro c'è solo qui: nella fascia laterale il logo sta direttamente sul verde, senza
sfondo (decisione del proprietario, 17/11/2026, vedi la fascia). Il riquadro è `--base-strong` e non `--base`: le forme chiare del logo (bianco e grigio
`#ededed`) sul verde di base fanno 2,85:1 e 2,43:1, sotto la soglia di 3:1 dei segni grafici; su `--base-strong` fanno
5,38 / 4,59 in Green e 6,27 / 5,35 in Blue. Il punto verde scuro del logo (`#294922`) su quel fondo si vede poco (1,89
in Green, 1,62 in Blue): è un dettaglio del disegno, non porta il segno. Il logo è decorativo (`alt=""`): il nome
«Iconweave OS» è scritto accanto come titolo.

Colori del tema Blue (in grassetto quelli diversi dal verde; gli stati sono uguali alla tabella sopra, salvo
«informazione»):

| Variabile | Valore | Variabile | Valore |
| --- | --- | --- | --- |
| `--base` | **`#0082e4`** | `--surface-hover` | **`#e6eef6`** |
| `--base-hover` | **`#2b95ea`** | `--field-border` | **`#74869a`** |
| `--base-strong` | **`#0062ad`** | `--separator` | **`#c3d3e3`** |
| `--on-base` | **`#021226`** | `--divider` | **`#e5ecf3`** |
| `--tint` | **`#e4f0fb`** | `--text` | **`#173a5e`** |
| `--tint-strong` | **`#d2e5f6`** | `--text-2` | **`#55657a`** |
| `--ink` | **`#0c2747`** | `--text-3` | **`#5a697c`** |
| `--ink-hover` | **`#16395f`** | `--on-ink`, `--on-strong` | `#ffffff` |
| `--bg` | **`#cfdeed`** | `--focus` | **`#0c2747`** |
| `--panel` | `#f5f5f5` | `--neutral-text` / `--neutral-bg` | **`#536070`** / **`#ebeff4`** |
| `--surface` | `#ffffff` | `--accent-text` / `--accent-bg` | **`#0a5594`** / **`#e4f0fb`** |
| `--surface-soft` | **`#eff4f9`** | `--info-text` / `--info-bg` / `--info-mark` | **`#5b2a9e`** / **`#efe6fb`** / **`#7e4cc4`** (viola) |
| | | altri stati (`--success-*`, `--warning-*`, `--danger-*`, `--orange-*`, `--amber-*`) | come il verde |

Contrasti principali del Blue: testo su scheda / pannello / tinta 11,65 / 10,68 / 10,07; testo secondario su scheda /
pannello / tinta 5,95 / 5,46 / 5,15; etichette su scheda / pannello 5,61 / 5,14; collegamenti su scheda / pannello
6,27 / 5,75; testo sul blu 4,76 (sul blu al passaggio 5,90); bianco sul blu scuro 6,27 e sul pulsante scuro 15,03;
pulsante scuro e fuoco sul blu 3,80; confine dei campi su scheda / pannello / zona tenue / tinta 3,74 / 3,43 / 3,38 /
3,23. «Informazione» viola (tinta circa 265°, contro circa 207° del blu d'accento e della tinta: una prova in
`lib/themes.test.ts` chiede almeno 40° di distanza): testo sul suo fondo / su scheda / su pannello 7,65 / 9,25 / 8,48;
segno su scheda 5,64. Prima era il blu del verde e somigliava alle etichette d'accento e alla tinta (circa 1,05:1).

## Forme, spazi, ombre

- Scala: tutte le misure in rem con `--scale: 0.85` (il ritocco del 13/11/2026, «tutto più piccolo del 15%», resta).
  I caratteri hanno in più `--font-scale: 1.1` (17/11/2026, vedi «Tipografia»), che non tocca spazi e riquadri.
- Raggi: `--radius-xs` 0,375rem (etichette piccole), `--radius-sm` 0,625rem (pulsanti, campi), `--radius-md`
  0,875rem (riquadri delle icone), `--radius-lg` 1,375rem (schede interne; i riquadri in alto usano 0,75 × `--radius-xl`), `--radius-xl` 1,75rem
  (schede e dialoghi), `--radius-panel` 3,5rem (scheda della pagina di accesso; il pannello grande non ha angoli), `--radius-pill` per pillole e indicatori.
- Ombre verdastre e morbide (colore del testo a bassa opacità): `--shadow-card` per le schede, `--shadow-raised` per
  il primo elemento «sollevato» di un elenco (come la prima riga di «Notifications» e «Today tasks» nell'immagine),
  `--shadow-panel` per la scheda della pagina di accesso (il pannello grande non ha ombra), `--shadow-button` per i pulsanti pieni.
- **Niente contorni** (decisione del proprietario, 14/11/2026): nessuna superficie ha una linea attorno, né le schede,
  né i riquadri in alto (anche «Nuovo», senza tratteggio: lo riconoscono la tinta e il «+»), né gli elementi dentro le
  schede, le etichette, i pulsanti chiari, gli avvisi, i dialoghi, i menu, le celle del calendario. Una superficie si
  stacca solo con il fondo e l'ombra: bianca con `--shadow-card` sul pannello; dentro una scheda bianca usa
  `--surface-soft` (voci di «Da guardare» e del CRM, riquadri dei conteggi, versioni, righe da scegliere, testo JSON);
  una scelta attiva usa `--tint-strong` (filtri, opzioni, righe scelte) o, nei conteggi dello scadenzario, il bianco con
  `--shadow-raised` e la barra colorata più larga; il giorno di oggi nel calendario è in `--tint`; una funzione
  sospesa è in `--neutral-bg`; un avviso grave (arresto di emergenza, azioni da chiarire, «Da guardare» del
  calendario) ha il fondo rosso tenue o una barra rossa a sinistra al posto del contorno rosso.
- **Linee che restano**, perché senza non si usa o non si legge: il confine dei campi (`input`, `select`, `textarea`,
  ricerca in alto e cerchio di spunta) in `--field-border`, almeno 3:1; lo stato di errore dei campi (rosso, con
  anello di 1px); l'anello del fuoco da tastiera; i separatori tra le righe di tabelle, elenchi e dati
  (`--divider`), il tratteggio che separa i giorni dell'agenda e la linea di rientro dei campi annidati di
  un'approvazione (`--separator`); le barre colorate a sinistra che dicono uno stato o un tipo (agenda, scadenze del
  calendario, citazioni, conteggi dello scadenzario).
- Etichette di stato a pillola con fondo tenue.
- **Fascia dei mesi** delle fatture (`components/invoice-month-band.tsx`, 14/11/2026, dall'esempio
  `riferimento-fatture-mesi.png`): scheda bianca sotto le schede Emesse / Ricevute / Importazioni, con anno precedente,
  dodici mesi e anno successivo come colonne-collegamento senza contorni; in ogni colonna nome, «N doc» e importo, e
  una barra tenue di fondo in `--tint-strong` alta in proporzione all'importo del mese (vuota con importi negativi o
  tutti a zero; gli anni ai lati in `--surface-soft`, senza barra). Il mese scelto ha il fondo `--tint` e la riga di
  base `--base-strong` di 3px; «Seleziona tutto» a destra è il pulsante primario quando nessun mese è scelto,
  altrimenti il secondario. Sul telefono la fascia scorre dentro di sé con il mese scelto al centro e «Seleziona tutto»
  va sotto.
- Pulsanti: primario verde di base con testo `--on-base`; scuro (`ui-button-dark`) verde molto scuro con testo bianco;
  secondario in tinta pallida; fantasma; pericolo rosso pieno.
- Icone lineari di Lucide a tratto sottile (1.9 su 24, `ICON_STROKE_WIDTH` in `components/icons.tsx`, decisione del
  proprietario del 16/11/2026), del colore del testo, misurate in rem dalla `size` in pixel del riferimento, decorative
  (`aria-hidden`); ogni icona che fa da comando ha un nome accessibile e un suggerimento (`title`). Fanno eccezione le due piccole icone incorporate nel foglio di stile (spunta delle caselle e freccia dei
  menu a tendina), che restano SVG in `globals.css`: la spunta è una maschera colorata con `--on-base` e segue il tema,
  la freccia ha il suo colore scritto dentro.
- Fuoco della tastiera sempre visibile: anello `--focus` di 2px con distacco.

## Struttura della pagina

- **Pannello** a tutta finestra (14/11/2026): fondo `--panel` `#f5f5f5`, nessun margine esterno, nessun raggio agli
  angoli, nessuna ombra; anche il fondo della pagina prende `--panel`, così lo scorrimento elastico non mostra un altro
  colore. Intestazione e contenuto stanno in una colonna centrata larga al massimo `--content-max` (110rem, circa
  1.500 px, margini interni compresi): fino a circa 1.600 px di finestra occupano tutto lo spazio a destra della fascia,
  oltre restano centrati, così i blocchi mantengono le proporzioni del riferimento e le righe non si allungano.
- **Fascia laterale verde** attaccata al bordo sinistro, che ora è quello della finestra, di sole icone: un rettangolo
  `--base` dritto, senza estremità curve, alto quanto la finestra (`position: sticky; top: 0`, `100dvh` con `100vh` di
  riserva) e fermo mentre il contenuto scorre, anche con pagine più corte o molto più lunghe della finestra (decisione
  del proprietario, 16/11/2026). Tre zone (decisione del proprietario, 16/11/2026, disposizione presa da
  `riferimento-fascia-laterale.webp`):
  - **in cima il logo** (vettoriale, `public/SVG/logo.svg` con la cartella in maiuscolo, viewBox 39.79 × 29.96;
    nell'`<img>` gli attributi 40 × 30 dichiarano le proporzioni, scarto 0,4%), direttamente sul verde `--base`, senza
    riquadro né sfondo: decisione del proprietario del 17/11/2026, dopo aver visto il riquadro `--base-strong` provato
    lo stesso giorno, che resta solo nella scheda di accesso. Largo 3.25rem come le voci (`max-width: 100%`, altezza
    dalle proporzioni, circa 2.45rem), centrato nel collegamento, un bersaglio quadrato di 3.25rem (la colonna della
    fascia e la soglia della finestra bassa, 39em, non cambiano). **Eccezione dichiarata al contrasto dei segni
    grafici**: il bianco del logo su `--base` fa 2,85:1 in Green (il grigio `#ededed` 2,43), sotto la soglia di 3:1,
    accettato dal proprietario; in Blue 3,95 (grigio 3,38). L'eccezione ha un nome (`SIDEBAR_LOGO_EXCEPTION` in
    `lib/palette-pairs.ts`) e una prova che la misura: Green tra 2,8 e 3:1, gli altri temi almeno 3:1, così un cambio
    di colori non passa in silenzio. Passaggio del puntatore: nessun cambiamento d'aspetto (niente fondo, opacità,
    ombra o trasformazione), solo `cursor: pointer`. Fuoco da tastiera: il contorno comune `:focus-visible` (`--focus`
    sulla fascia, 4,74:1 in Green, 3,80:1 in Blue). Prove su viewBox, contenuto senza script né riferimenti
    esterni e grafia esatta del percorso sul disco; il proxy esclude solo quel file, così si vede anche senza sessione),
    collegamento alla Home con il solo testo alternativo «Iconweave OS», a 2.5rem dal bordo superiore come
    l'intestazione della pagina;
  - **al centro il menu**: le icone del gruppo attivo, nel `<nav>` delle sezioni, centrate in verticale nello spazio
    che resta tra logo e Impostazioni (`margin-block: auto`, non `justify-content: center`, che in una finestra bassa
    taglierebbe l'inizio della colonna), con almeno 3rem di stacco da logo e Impostazioni;
  - **in fondo le Impostazioni**: l'ingranaggio con la forma, il bersaglio e i colori delle voci, `aria-current="page"`
    e la barra verde scuro della voce attiva quando la pagina è aperta, il numero delle azioni incerte del registro come indicatore scuro e nel
    nome per i lettori di schermo; a 2.5rem dal bordo inferiore, come il logo da quello superiore.

  La fascia è un contenitore (`div`): logo e Impostazioni stanno fuori dal `<nav>` delle sezioni, che contiene solo le
  voci del gruppo; le Impostazioni sono un semplice collegamento dopo il `<nav>` (`SidebarService` in
  `components/shell.tsx`). In una finestra bassa (sotto 39em di altezza, dove logo, sei icone e Impostazioni non
  stanno: la colonna è alta 45.75rem, 38.89em con `--scale` a 0.85) la fascia scorre al suo interno con tutte e tre
  le zone, senza barra visibile e senza sovrapporle, e il conteggio passa sull'angolo in alto a destra dell'icona, per
  non essere tagliato. Mostra solo le voci del gruppo attivo; icone `--on-base`, passaggio del puntatore
  `--base-hover` (anche sulla voce attiva, che resta un collegamento), voce attiva segnata da una barra verticale
  `--ink` (il verde scuro del pulsante «Nuovo lead», 4,74:1 sul verde di base) attaccata al bordo sinistro della fascia,
  alta 2.75rem (poco meno della voce, 3.25rem), larga 0.3rem, arrotondata solo dal lato interno, senza fondo né ombra e
  con l'icona `--on-base` come le altre (decisione del proprietario, 16/11/2026, al posto del quadrato bianco); sul
  telefono diventa una barretta orizzontale (1.5rem × 0.3rem) in cima alla voce, dentro il suo riquadro, centrata
  sopra l'icona e arrotondata in basso (sul bordo superiore della barra in basso, tagliata dagli angoli con
  `overflow: hidden`, nel browser non si vedeva); i conteggi veri
  (approvazioni, candidati, bozze, scadenze, azioni incerte) sono un piccolo indicatore scuro accanto all'icona.
- **Intestazione** in alto: i tre gruppi come schede (Giornata, Anagrafiche e vendite, Amministrazione) con la somma
  dei conteggi del gruppo e una sottolineatura sotto la scheda attiva; la scheda attiva decide le icone della fascia.
  Poi la ricerca dei clienti (modulo GET verso `/clienti?q=`), la campanella (verso «Da guardare» della Home, con il
  totale), il pulsante chiaro (Esci) e il pulsante scuro (Nuovo lead). L'ingranaggio delle Impostazioni sta
  nell'intestazione solo sul telefono; dai 760px in su è in fondo alla fascia.
- Sotto: la fascia dell'arresto di emergenza quando è attivo, poi l'intestazione della pagina (sopratitolo, titolo,
  azioni) e il contenuto.
- **Telefono (sotto 760px)**: pannello in colonna, la fascia diventa una barra verde fissa in basso con le
  sole icone del gruppo (fino a sei), senza logo né Impostazioni: l'ingranaggio torna nell'intestazione, con lo stesso
  nome e lo stesso conteggio. Ciò che non si vede è nascosto con `display: none`, quindi a ogni larghezza i lettori di
  schermo trovano un solo collegamento alle Impostazioni. L'intestazione va a capo (schede, comandi, ricerca), le
  tabelle diventano schede impilate, bersagli tattili di almeno 40px, nessuno scorrimento orizzontale a 375px.
  Moduli fino a 320px (17/11/2026): la colonna del modulo è `minmax(0, 1fr)`; nelle file di comandi (`ui-form-actions`,
  finestre di conferma, `ui-button-row`) i pulsanti vanno a capo tra loro e un pulsante non supera la fila: l'etichetta
  va a capo solo se non ci sta nemmeno da sola su una riga, quindi a larghezza normale non cambia nulla. Le griglie
  automatiche scrivono il minimo come `min(100%, X)`, salvo i minimi che entrano comunque nella scheda a 320px
  (elenco motivato in `app/narrow-layout-style.test.ts`).
  **Eccezione dichiarata: giorni dei calendari a griglia** (17/11/2026; vista del mese di `/calendario` anche in Home e
  in `/anteprima-stile`, mese e settimana della Home). Sette colonne da 40px non entrano in 320px: la scheda lascia
  circa 262px, con 2px tra le celle restano circa 35-37px a cella. Il bersaglio è allora tutta la cella in larghezza e
  almeno 40px in altezza (`height: max(2.5rem, 40px)`), non solo il cerchio; il cerchio (fondo di oggi e del passaggio
  del puntatore) è largo `min(diametro, 100%)` e alto quanto largo, centrato, quindi non supera mai la cella e, dove
  la cella è più larga, resta com'era (2.5rem nella vista del mese, 40px nei giorni collegati della Home). Prima un
  minimo fisso (2.5rem, e 40px nella Home) sbordava di qualche pixel nella cella accanto tra 320 e 360px.
- **Tabella delle fatture** (`components/invoice-table.tsx`, elenco `/fatture` e schede di clienti e fornitori): la
  forma a schede dipende dalla larghezza del suo riquadro (contenitore `inv-table`, container query), non della
  finestra: sotto 63.5rem (circa 864px con il carattere di base di 13,6px) diventa a schede come sul telefono, con le
  etichette, l'IVA sotto l'imponibile e la riga di totale come scheda finale, una per valuta. Con il pannello di oggi
  il passaggio cade tra 1024 e 1100px di finestra nei tre posti; sopra, la tabella con IVA sotto l'imponibile e celle
  strette fino a 1279px, poi quella piena.

## La Home, blocco per blocco

| Blocco dell'immagine | Blocco di Iconweave OS | Dati |
| --- | --- | --- |
| Saluto su due righe e frase | «Buongiorno/Buonasera, {nome}!» / «Che cosa c'è da fare oggi?» e una frase vera sull'azienda | Nome e azienda da `/me` |
| Riquadro «+» | «Nuovo»: apre l'elenco delle pagine di inserimento che esistono già | Nessun dato |
| Tre riquadri con illustrazione | Scadenze, Fatture, CRM con un numero vero ciascuno | Riepilogo delle scadenze, fatture emesse da incassare, lead e trattative |

Da 1280 px in su i quattro riquadri in alto sono alti `--home-tile` (14/11/2026, «più piccoli del 25%»: 10,625rem,
144,5 px), con spazio `--home-tile-gap` tra loro; illustrazione, spaziature interne, raggio e «+» scalati di 0,75. Dal
17/11/2026 non sono più quadrati di lato fisso: il saluto tiene la larghezza della sua frase (`--home-hero-width`,
34rem, e a 1280 px quella che i riquadri minimi gli lasciano, 462 px come prima) e i riquadri prendono tutto il resto
della riga, a `--gap` dal saluto, in quattro parti uguali mai più strette di `--home-tile`
(`repeat(4, minmax(var(--home-tile), 1fr))`): 145 px a 1280 px, 185 px a 1440 px, 226,5 px a 1920 px (la colonna si
ferma a `--content-max`), rettangoli più larghi che alti, senza il vuoto di 180 px che a 1440 px restava in mezzo.
L'illustrazione resta centrata e di 96,8 px (0,67 × `--home-tile`); «Nuovo» ha la stessa altezza e la stessa larghezza
degli altri. Il dato sotto il titolo resta a 13 px (il minimo, dal 17/11/2026) e, se non entra in due righe, si tronca
con i puntini; i margini laterali sono di 0.375rem alla larghezza minima, perché il dato del CRM stia in due righe, e
crescono con il riquadro (`clamp(0.375rem, calc(50% - 5rem), 0.75rem)`): la riga utile non scende mai sotto 134,3 px.
La larghezza del saluto è riservata: una frase più corta di 34rem lascia uno spazio alla sua destra.
Sotto 1280 px (17/11/2026) vanno a capo sotto il saluto e occupano tutta la riga, allineati ai bordi delle schede
sotto: quattro colonne uguali (`minmax(0, 1fr)`), sul telefono (sotto 760 px) due per riga. Lì non sono più quadrati:
disegno di 5rem in alto al centro, titolo e dato sotto nel flusso, altezza dal contenuto e uguale nella stessa riga;
il dato va a capo intero, senza puntini; «Nuovo» riempie la sua cella. Sul telefono il menu di «Nuovo» parte dal
margine sinistro e non supera la larghezza dello schermo meno i due margini, con voci alte almeno 2,75rem.
| Notifications | «Da guardare»: approvazioni in attesa, azioni incerte, candidati dalla posta, bozze F24, calendario, provvigioni da esaminare | Conteggi dell'API |
| Assignments | CRM: fino a due trattative o lead, conteggi, pulsante largo «Nuovo lead» | `/opportunities`, `/leads` |
| Calendario | Mese, settimana con frecce, prossime scadenze raggruppate per giorno | Scadenze aperte |
| Today tasks | Scadenze: le prime tre aperte con tipo e stato | `/deadlines?view=open` |
| Go premium | Approvazioni: riquadro verde con l'illustrazione e il pulsante scuro | Approvazioni in attesa |
| Due anelli | Fatture emesse e ricevute: pagate sul totale | Conteggi per verso dall'API; «Nessuna fattura importata» se zero |
| Board meeting | Prossima scadenza con i suoi comandi veri (Chiudi con evidenza; Modifica e Annulla se manuale) | Prima scadenza aperta da oggi |

Le illustrazioni (17/11/2026) sono le versioni vettoriali del proprietario in
`apps/web/public/SVG/{scadenze,fatture,crm,approvazioni}.svg` (512×512), con i colori del tema. Il server legge ogni
file una volta per processo (`lib/illustrations.ts`, cartella `public/SVG` da `process.cwd()`) e lo analizza con regole
strette (`lib/illustration-svg.ts`: solo `<svg>` 512×512, `<title>` ignorato, rettangolo bianco di fondo scartato,
`<path>` con `fill`, `fill-rule` e `d`; qualsiasi altra cosa fa rifiutare il file).

Consegna: i tracciati non stanno nella pagina. La route `app/illustrazioni-tema/[file]/route.ts` genera al build un
file per illustrazione valida, `/illustrazioni-tema/<nome>.<impronta>.svg`, ricostruito dalle forme analizzate
(`lib/illustration-asset.ts`): `<svg><g id="art"><path style="fill:var(--ill-<ruolo>)" fill-rule d/>…</g></svg>`, mai il
testo del file. `Cache-Control: public, max-age=31536000, immutable`; l'impronta (SHA-256 del contenuto, 12 cifre) nel
nome evita che la cache serva un disegno vecchio. Nomi diversi dai quattro, impronta sbagliata, file mancante o
rifiutato ⇒ 404 e nessun disegno. Il filtro dell'accesso (`proxy.ts`) lascia passare solo questi quattro nomi senza
sessione (servono anche a `/anteprima-stile`; non contengono dati). La route non è un'API né logica di dominio: serve
un'immagine statica dell'interfaccia, come un file di `public/`.

Nella pagina il componente del server `Illustration` (`components/illustration.tsx`) rende solo
`<svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" class="illustration …"><use href="…#art"/></svg>`
(circa 200 byte, senza `role` né `<title>`); senza file valido resta l'`<svg>` vuoto delle stesse misure. I colori
arrivano per ereditarietà: le proprietà personalizzate valgono anche dentro l'albero clonato da `<use>` di un file
esterno della stessa origine, per questo il file usa `style` e non l'attributo `fill="var(…)"`. Il fondo è trasparente:
su scheda bianca non cambia nulla, sul riquadro pieno delle approvazioni il verde si vede attraverso come faceva
`mix-blend-mode: multiply` con il PNG (tolto).

Tabella dei ruoli: colore sorgente → ruolo in `lib/illustration-colors.ts` (ammessa dalla prova dei colori scritti a
mano perché i colori sono dati di confronto con i file, mai applicati); ruolo → colore del tema in `globals.css`
(`.illustration`, `.illustration-on-base`):

| Colori nel file | Ruolo | Proprietà | Colore del tema | Perché |
| --- | --- | --- | --- | --- |
| `#264827`, `#123518`, `#14361a`, `#16371d` | scuri: contorni e tratti | `--ill-dark` | `--text` (riquadro pieno: `--on-base`) | nel Green `#294922`, quasi uguale |
| `#9cb50f`, `#a4bb22`, `#abbe33` | medi: pieni | `--ill-mid` | `--base` | il colore principale del tema |
| `#cee192`, `#e3f0bf`, `#e4f2bd` | chiari: campiture | `--ill-light` | `--tint-strong` | nel Green `#e2eac6`, il più vicino; `--tint` sbiadisce |
| `#e4d59f` (solo fatture) | crema: mollette di legno | `--ill-cream` | `--amber-bg` | resta un legno caldo, distinto dalla carta |
| `#ffffff` | rettangolo di fondo | — | scartato | fondo trasparente |

Sul riquadro pieno gli scuri passano a `--on-base`: `--text` su `--base` fa 3,56:1 nel Green ma 2,95:1 nel Blue, sotto
i 3:1 di un segno grafico; `--on-base` fa 5,43:1 e 4,76:1 ed è già nelle coppie provate. I PNG generati con fal.ai in
`apps/web/public/illustrazioni/` restano nel repository ma non sono più usati; il filtro dell'accesso li lascia ancora
passare senza sessione.

## Grafici

I grafici del cruscotto (`/amministrazione`) sono HTML e CSS, senza librerie né SVG generati.

- **Colori** solo dalle variabili `--chart-*` di `:root` (entrate `--chart-in`, uscite `--chart-out`, anno prima
  `--chart-prev`, linea dello zero `--chart-zero`, binario `--chart-track`, fasce dello scaduto `--chart-age-1..4`);
  i contrasti con le superfici sono provati in `palette.test.ts` (3:1 per i segni grafici).
- **Mai solo il colore**: entrate a barra piena, uscite a righe, anno precedente a tratteggio, mesi futuri a fondo a
  puntini, valori negativi sotto la linea dello zero; la legenda ripete il segno accanto alla parola.
- **Sempre il numero**: ogni grafico ha titolo, una riga che dice come leggerlo e la tabella «Numeri in tabella»; il
  disegno è `aria-hidden`, la tabella è ciò che leggono gli screen reader.
- **Proporzioni** calcolate da funzioni pure e provate (`lib/finance-chart.ts`), passate al CSS come variabile `--r`;
  zero, negativi e serie vuote non producono mai NaN né barre oltre il bordo.
- Su telefono i grafici restano in colonna senza scorrimento orizzontale a 375 px.

## Che cosa non si è riprodotto, e perché

- **Commutatore chiaro/scuro**: esiste un solo tema.
- **Testo nero e bianco dell'immagine**: il testo è verde scuro `#294922` per decisione; sul verde di base il testo è
  verde molto scuro e non bianco, perché il bianco avrebbe 2,85:1.
- **Avatar, chip decorativi accanto al saluto, comandi «Edit/Share/Clear», barre di avanzamento dei compiti, durata
  dei compiti**: non esistono dati o comandi veri corrispondenti; la durata è sostituita dal tipo della scadenza.
- **«Export data» e «Add new board»** diventano Esci e Nuovo lead, gli unici comandi veri che hanno senso lì.
- **Ricerca**: cerca solo i clienti (l'API non ha una ricerca globale).
- **Fascia laterale dritta e a tutta altezza** (decisione del proprietario, 16/11/2026): nell'immagine la fascia è
  più corta della finestra e ha le estremità curve; qui è un rettangolo verde dal bordo superiore a quello inferiore
  della finestra. Un gruppo ha al massimo sei icone, non otto come l'immagine.
- **Fascia laterale del secondo riferimento** (`riferimento-fascia-laterale.webp`): se ne tiene la disposizione (logo
  in alto, menu al centro, comando di servizio in basso), non il fondo bianco né la lineetta chiara sul bordo della
  voce attiva, provati e tolti dal proprietario il 16/11/2026; la voce attiva ha poi ripreso una barra sul bordo della
  fascia, ma verde scuro `--ink` sul verde di base (stesso giorno). In fondo alla barra l'immagine ha avatar e campanella: qui
  c'è l'ingranaggio delle Impostazioni, mentre campanella ed Esci restano nell'intestazione.
- **Ultimo riquadro in alto** che nell'immagine sporge oltre il bordo del pannello: non si fa sporgere, per non
  tagliare un contenuto vero.

## Regole per Iconweave OS

- Testi in italiano; i dati che vengono da fuori (mittenti, oggetti, note) restano testo semplice.
- Nessun dato inventato: una scheda senza dati veri mostra uno stato vuoto. I dati di esempio stanno solo nella pagina
  `/anteprima-stile` (solo in sviluppo), marcati come dimostrativi.
- Le azioni che non si annullano chiedono conferma.
- Lo stile sta nelle variabili e nei componenti condivisi, non ripetuto pagina per pagina; nessuna libreria UI (le
  icone di Lucide sono l'unica eccezione),
  nessun carattere o immagine scaricati dalla rete alla visita (Barlow Condensed e Quicksand li scarica `next/font`
  durante la build e li serve l'applicazione; vedi «Tipografia»).
