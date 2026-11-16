# Puntata 24 — Il tema

Durata prevista: circa 10 minuti.

Stato: in scrittura. Per ora contiene i prompt; obiettivo definitivo, scaletta e testo completo arrivano a lavoro
finito.

## Obiettivo

Alla fine della puntata il proprietario sceglie dalle impostazioni il tema dell'interfaccia: verde, blu o personalizzato
colore per colore, e la scelta resta salvata.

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
