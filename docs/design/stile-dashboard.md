# Stile della dashboard

Decisione del proprietario (13 novembre 2026): lo stile della dashboard deve essere uguale all'immagine di
riferimento, `docs/design/riferimento-dashboard.webp`. L'immagine fa fede per l'aspetto; questo documento ne ricava
le regole. I contenuti dell'immagine (lezioni, playlist, abitudini) sono di un'altra applicazione e non si copiano:
si copia lo stile.

## Carattere generale

Interfaccia scura, viola, con schede semitrasparenti su uno sfondo sfumato. Angoli molto arrotondati, bordi sottili,
molto spazio. Un solo colore d'accento, il viola, usato per ciò che è attivo o primario.

## Colori

| Uso | Valore indicativo |
| --- | --- |
| Sfondo della pagina | Blu notte quasi nero (`#0a0915`) con un alone viola in alto a destra (`#2a1a5e` sfumato) |
| Scheda | Bianco al 4–6% su sfondo scuro, con sfocatura dello sfondo |
| Bordo della scheda | Bianco all'8–10%, 1 px |
| Accento primario | Viola `#7c5cff`; sfumatura verso il magenta `#c26bff` per anelli e titoli in evidenza |
| Testo principale | Bianco `#ffffff` |
| Testo secondario | Lavanda grigio `#a9a6c7` |
| Testo terziario, etichette | `#9491b8` (il `#77749a` stimato dall'immagine non raggiunge il contrasto minimo sulle schede) |
| Stati | Verde `#34d399`, arancione `#f59e0b`, blu `#3b82f6`, rosa `#ec4899` |

I valori sono ricavati a occhio dall'immagine: vanno affinati confrontando il risultato con il riferimento.

## Forme e spazi

- Schede con raggio di circa 20 px, rientro interno di 20–24 px, distanza tra schede di 16–20 px.
- Pulsanti e etichette a pillola. Pulsante primario pieno viola; secondario con bordo sottile.
- Etichette di priorità con bordo e testo colorati su fondo trasparente (alta, media).
- Icone lineari, tratto sottile, dentro riquadri arrotondati colorati quando indicano una categoria.
- Elenchi con righe separate da una linea sottile al 6% di bianco; caselle rotonde, piena viola se selezionata.

## Struttura della pagina

- **Barra laterale** a sinistra: colonna stretta e arrotondata con sole icone; la voce attiva ha il riquadro viola
  pieno. In fondo, separata, un'icona di servizio.
- **Intestazione**: a sinistra il saluto su due righe ("Buongiorno," e il nome in viola) con una riga di motto; a
  destra l'ora grande e sottile e la data sotto.
- **Griglia di schede** su più colonne, di larghezze diverse; ogni scheda ha un titolo in alto a sinistra e, se
  serve, un'azione in alto a destra.
- **Barra in basso** al centro, a pillola, con icone grandi per le scorciatoie.

## Ritocchi decisi dal proprietario (13 novembre 2026)

Dopo aver usato le pagine, tre differenze volute rispetto all'immagine:

- **Larghezza piena**: il contenuto occupa tutta la finestra, senza colonna centrata.
- **Barra laterale ancorata a sinistra**, per tutta l'altezza, ferma mentre il contenuto scorre.
- **Tutto più piccolo del 15%** rispetto alle misure ricavate dall'immagine: caratteri, spazi, raggi, icone.

Dove queste regole e l'immagine divergono, valgono queste regole.

## Tipografia

Carattere geometrico senza grazie (nel riferimento simile a Plus Jakarta Sans). Titoli delle schede 18–20 px, peso
medio. Ora in intestazione molto grande e leggera. Testo 14–15 px; etichette 12–13 px.

## Regole per Iconweave OS

- Testi in italiano.
- Nessun dato inventato: una scheda senza dati veri mostra uno stato vuoto. Eventuali dati di esempio stanno solo
  nella pagina di anteprima dello stile, marcati come dimostrativi.
- Contrasto leggibile: il testo secondario non scende sotto un rapporto di 4,5:1 sullo sfondo delle schede.
- Lo stile sta in pochi componenti e variabili condivise, non ripetuto pagina per pagina.
