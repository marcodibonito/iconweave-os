# Puntata 24 — Il tema

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario sceglie dalle impostazioni il tema dell'interfaccia: verde, blu o personalizzato
colore per colore, e la scelta resta salvata e lo segue su ogni browser.

## Prompt ottimizzati

### Prompt 1 — Dove si ricorda il tema: database e API

Origine: richiesta del proprietario del 16/11/2026 ("in impostazioni inserisci una nuova opzione: Tema. 1. Green
(quello attuale) 2. Blue (con colore principale #0082e4) 3. Personalizzato: estrapola tutti i colori utilizzati e dai
la possibilità di modificarli ricordandoti tale modifica"). La scelta di salvarlo nel database, per utente, è
dell'assistente: così il tema segue il proprietario su ogni browser e, domani, ogni utente di ogni azienda ha il suo.
Eseguito da un agente con il modello Opus 5.5.

```text
Prepara il posto dove si ricorda il tema dell'interfaccia: una preferenza per utente, nel database, con la sua API.

Contesto: oggi l'interfaccia ha un solo tema, verde, con i colori come variabili in un foglio di stile. Il proprietario
vuole scegliere tra verde, blu e personalizzato, e che la scelta resti. La pagina e i colori dei temi li fa il prompt
successivo: qui servono solo il dato e l'API.

Decisioni già prese:
- La preferenza è dell'utente, dentro la sua azienda. Chi non ha mai scelto ha il tema verde, senza una riga salvata.
- Il tema è uno tra `green`, `blue`, `custom`. I colori personalizzati sono una mappa nome → colore, salvata anche
  quando il tema scelto è un altro, così tornando a «personalizzato» si ritrovano.
- Un colore è solo `#rrggbb`, sei cifre esadecimali, in minuscolo. Niente altro: quei valori finiscono in un foglio di
  stile, quindi sono un dato da controllare con rigore, all'API e nel database.
- I nomi ammessi li dichiara un elenco condiviso tra API e interfaccia; un nome fuori elenco è rifiutato.
- La modifica porta la versione che l'utente sta guardando: se è cambiata, conflitto.
- Il tema non è un'azione degli agenti: non passa dal Governor e non scrive nell'audit.

Cosa fare:
1. Contratti condivisi: i temi, l'elenco dei nomi dei colori personalizzabili, la forma della richiesta e della
   risposta.
2. Database: una migrazione con la tabella della preferenza, isolata per azienda come le altre, una riga per utente,
   versione che cresce a ogni modifica, colori validi imposti anche dal database. Ogni vincolo con la sua prova.
3. API del proprietario: leggere la preferenza (predefinita se non c'è) e salvarla.

Vincoli: prove prima del codice; nessuna modifica all'interfaccia; nessun dato nel database di sviluppo oltre alla
migrazione.

Verifica: typecheck, build, prove e prove su database, con l'esito reale.
```

### Prompt 2 — I temi e la pagina per sceglierli

Origine: la stessa richiesta del proprietario del 16/11/2026, dopo la consegna del Prompt 1. Eseguito da un agente con
il modello Opus 5.5.

```text
Costruisci i temi dell'interfaccia e la pagina per sceglierli: Green, Blue, Personalizzato.

Contesto: l'API ricorda per utente il tema scelto (`green`, `blue`, `custom`) e una mappa di colori personalizzati, con
una versione. I colori dell'interfaccia sono 44 variabili in un foglio di stile, oggi con i valori del tema verde, e
una prova ne controlla i contrasti.

Cosa fare:
1. I temi come dati: per ogni tema, il valore di tutte le 44 variabili. Green è quello di oggi, identico. Blue nasce
   dal colore principale #0082e4: stessa struttura del verde, con tinte, fondi tenui, testi e pulsante scuro ricavati
   dal blu; i colori degli stati (pagato, scaduto, in attesa…) restano quelli di sempre, perché hanno un significato.
   La prova dei contrasti vale per ogni tema, non solo per il verde: se una coppia del blu non passa, si corregge il
   colore, non la prova.
2. Applicare il tema: la pagina arriva dal server già con i colori giusti, senza un lampo di verde. I valori scritti
   nella pagina sono solo quelli che passano il controllo `#rrggbb`: un valore diverso non viene mai scritto.
   La pagina di accesso, dove non c'è ancora un utente, resta verde. Se l'API non risponde, verde.
3. In Impostazioni, una scheda «Tema»: le tre scelte con un'anteprima a campioni di colore, quella in uso segnata.
   Scegliere Green o Blue lo applica subito.
4. Personalizzato: tutti i colori in elenco, raggruppati (colore principale, superfici, testi, stati), ognuno con il
   nome in parole, il selettore del colore e il valore; «Parti da Green» e «Parti da Blue» riempiono l'elenco;
   «Ripristina» riporta un colore al valore di partenza. Un'anteprima mostra il risultato prima di salvare.
5. Accanto alle coppie di colori che non raggiungono il contrasto minimo, un avviso in parole con il rapporto misurato.
   È un avviso: il proprietario può salvare lo stesso.
6. Salvataggio con la versione che la pagina sta guardando; se è cambiata, la pagina lo dice e ricarica.
7. Le illustrazioni e il logo sono immagini verdi e non cambiano con il tema: dillo nella pagina.

Vincoli: nessuna libreria; l'interfaccia non contiene regole di dominio; nessun colore scritto fuori dai dati dei
temi; testi in italiano; non toccare API e database.

Verifica: typecheck, build e prove; poi nel browser su porte libere con un database usa e getta: passaggio a Blue,
ritorno a Green, un colore personalizzato salvato e ritrovato dopo un nuovo accesso, un contrasto insufficiente
segnalato, il conflitto tra due schede. Riferisci l'esito reale e ciò che non hai potuto provare.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:40 | Titolo, la richiesta in tre righe | Sembra una questione di gusto, è una questione di dati |
| 0:40–2:00 | Dove ricordarlo: browser o database | Il tema è una preferenza dell'utente e lo segue |
| 2:00–3:30 | Prompt 1: un colore è solo `#rrggbb`; le prove con valori ostili | Un colore finisce nella pagina: è un dato da controllare |
| 3:30–4:40 | La tabella, la versione, l'elenco dei 44 nomi condiviso | Una prova tiene insieme elenco e foglio di stile |
| 4:40–6:20 | Prompt 2: il Blue ricavato da un colore, il bianco che non passa | Si corregge il colore, mai la soglia |
| 6:20–7:50 | La scheda Tema: tre scelte, l'editor, l'anteprima, l'avviso di contrasto | Avvisare, non impedire |
| 7:50–9:00 | La prova nel browser negata all'agente; la provo io | Un divieto non si aggira: si riferisce |
| 9:00–10:00 | Cosa non cambia con il tema, cosa resta aperto | Si scrive anche ciò che non è stato provato |

## Testo completo

**Apertura (0:00–0:40)**

Ciao, bentornato. Oggi una richiesta che sembra piccola: nelle impostazioni voglio scegliere il tema. Verde, com'è
adesso. Blu, con un colore che do io. E personalizzato: tutti i colori in elenco, li cambio, e il programma se lo
ricorda. Tre righe. Dentro ci sono due decisioni serie.

**Dove si ricorda (0:40–2:00)**

La prima: «se lo ricorda» dove? La strada corta è il browser. Ma cambio computer e il tema è sparito. L'assistente
sceglie il database, una riga per utente, e me lo dice come scelta sua, da confermare. Così il tema mi segue, e il
giorno in cui il programma servirà più aziende ogni persona avrà il suo.

E decide un'altra cosa: i colori personalizzati restano salvati anche se torno al verde. Quando riscelgo
«personalizzato», li ritrovo.

**Un colore è un dato (2:00–3:30)**

La seconda decisione è di sicurezza. Un colore scelto da me finisce scritto dentro la pagina, in un foglio di stile.
Se lì potesse arrivare un testo qualunque, qualcuno potrebbe chiudere lo stile e aprire uno script.

Quindi la regola è stretta: un colore è un cancelletto e sei cifre esadecimali. Nient'altro. La controlla l'API, la
controlla il database, e la ricontrolla l'interfaccia prima di scrivere. Guarda le prove: provano proprio il testo che
chiude lo stile e apre uno script. Rifiutato dall'API, dal database e dall'interfaccia.

**La tabella e l'elenco (3:30–4:40)**

Il resto del primo prompt è ordinario, ed è un bene. Una tabella, una riga per utente, una versione che cresce a ogni
modifica: se salvo da due schede, la seconda viene avvisata.

Quali colori si possono cambiare? Quarantaquattro: tutte le variabili di colore del foglio di stile. L'elenco sta nei
contratti condivisi, e una prova fallisce se l'elenco e il foglio di stile non dicono la stessa cosa.

**Il blu (4:40–6:20)**

Secondo prompt. Io ho dato un colore solo: il blu principale. Un tema ne ha quarantaquattro. L'agente ricava gli
altri: tinte, fondi tenui, testi, il pulsante scuro. I colori degli stati li lascia come sono, perché pagato e scaduto
hanno un significato che non dipende dal tema.

E qui torna la prova dei contrasti, che adesso vale per ogni tema. Il bianco sul mio blu fa tre virgola nove; il
minimo è quattro e mezzo. Quindi il testo sopra il blu è un blu notte, non il bianco. La regola del prompt era: se una
coppia non passa, si corregge il colore, non la soglia.

**La scheda (6:20–7:50)**

In Impostazioni c'è una scheda nuova. Tre scelte, ognuna con i suoi campioni. Scelgo Blue: la pagina arriva già blu
dal server, senza un lampo di verde.

Nel personalizzato cambio il colore del testo con un grigio chiaro. L'anteprima cambia subito, e compare un avviso con
il rapporto misurato. Posso salvare lo stesso, con una conferma. È una scelta dell'assistente: avvisare, non impedire.
I colori sono miei.

**La prova che non c'è stata (7:50–9:00)**

Ora una cosa che non è andata come previsto. L'agente doveva provare la scheda nel browser, su un ambiente usa e
getta. Per entrare gli serviva leggere il token di prova che lui stesso aveva generato, e il sistema dei permessi
gliel'ha negato.

Non l'ha aggirato. L'assistente non l'ha fatto al suo posto. Mi hanno scritto: questa parte non è provata, provala
tu. L'ho provata io, funziona, e solo allora abbiamo unito. È la regola di sempre: un divieto non si aggira, si
riferisce.

**Chiusura (9:00–10:00)**

Cosa non cambia con il tema: il logo, le illustrazioni, le ombre. E la pagina di accesso resta verde, perché lì non
c'è ancora un utente. Un limite del blu: le etichette di informazione, che erano già blu, ora si confondono con quelle
d'accento.

Era una richiesta di tre righe. È diventata una tabella, una regola di sicurezza e una prova dei contrasti che vale
per ogni tema. Ci vediamo alla prossima.
