# Harness Ollama e MCP

## Terminale e interfaccia

Il pannello destro contiene i Log AI sopra la chat ancorata al bordo inferiore. La tab Terminale nella navbar apre Bash a tutta larghezza e altezza disponibile sotto la barra. Progetto ripristina editor e chat; la sessione Bash rimane attiva cambiando vista.

Il terminale usa xterm.js e una vera Bash interattiva tramite node-pty e WebSocket: supporta `cd`, variabili, cronologia, completamento con Tab, Ctrl+C e programmi interattivi. Parte dalla directory del progetto, con i permessi dell’utente che avvia Vite. Non è confinato a quella directory. La connessione è accettata soltanto da loopback e dall’origine della UI. Chiudendo o ricaricando la pagina si chiude la shell.

Su Linux occorrono Python 3, make, un compilatore C++ e gli header Node per compilare node-pty. Dalla radice:

```bash
bun install --ignore-scripts
bun run terminal:prepare
./go.sh
```

Il launcher prepara automaticamente il modulo nativo se manca. Per la verifica browser esegui `bunx playwright install chromium` e `bun run test:ui`. Il test avvia e chiude automaticamente Vite sulla porta 5187; simula gli eventi AI, ma esegue i comandi terminale sulla Bash reale. In Docker Compose Chromium usa quello Alpine ed è sempre headless; in locale la finestra è visibile quando richiesta dall’utente.

Richiede Ollama locale attivo sulla porta 11434, Node.js 24 e Bun per installare le dipendenze. Dalla radice del progetto:

```bash
node src/server/cli.ts --list
node src/server/cli.ts --model llama3.2 "Esamina il progetto e spiegami come avviarlo"
node src/server/cli.ts --model llama3.2 "Descrivi le dipendenze del progetto"
```

`--list` mostra i modelli già installati in Ollama. Ometti `--model` per sceglierne uno da un menu interattivo. Atlante non esegue `ollama pull`: il modello richiesto deve essere già presente localmente.

I tre agenti usano lo stesso modello in sequenza. Il primo esamina la directory di lavoro, il secondo riceve il suo rapporto e consulta le fonti pertinenti, il terzo integra i risultati. Le istruzioni si modificano in `src/server/skills/`. Per ispezionare un altro progetto, avvia la CLI da quella directory usando il percorso assoluto di `src/server/cli.ts`.

Il server MCP stdio si avvia anche con `node src/server/mcp-server.ts`. Espone lettura ed elenco dei file visibili, diagnostiche Bash predefinite, informazioni di sistema in sola lettura (sistema, CPU, memoria e interfacce di rete), DNS e lettura HTTPS sui domini documentati nella skill ricerca. Non espone un esecutore Bash generico: i comandi e gli script arbitrari non sono accettati.

I log su stderr mostrano orario, agente, iterazione, attesa di Ollama, argomenti MCP e dettagli degli errori. Durante una chiamata pendente compare un aggiornamento ogni 10 secondi. Per conservare la traccia e seguirla nel terminale Bash:

```bash
node src/server/cli.ts --model llama3.2 "Esamina il progetto e spiegami come avviarlo" 2> >(tee harness.log >&2)
```

La traccia mostra i messaggi del prompt raggruppati per ruolo. A ogni iterazione compaiono i nuovi messaggi aggiunti alla cronologia e la risposta di Ollama. I dettagli possono includere il contenuto dei file letti.

## Console web

Avvia `bun run dev` dalla radice e apri `http://localhost:5173/harness`. Seleziona uno dei modelli Ollama installati, inserisci la richiesta e avvia l’esecuzione. Nella cronologia puoi espandere i prompt e le risposte durante il lavoro degli agenti. Il pulsante Interrompi annulla l’esecuzione corrente.

## Organizzazione e scritture

Il codice Harness è organizzato in `src/server/harness/runtime/`, `src/server/harness/mcp/`, `src/server/harness/web/`, `src/server/skills/` e `src/client/harness/`, rispettivamente orchestrazione, strumenti filesystem e diagnostici, API della console, istruzioni degli agenti e componenti React.

L’agente progetto traduce le richieste di creazione in un piano di percorsi. Ogni chiamata a file_mkdir o file_write richiede una conferma con gli argomenti effettivi. file_mkdir crea anche i genitori mancanti; file_write crea automaticamente le directory mancanti lungo il percorso del file e richiede overwrite per sostituire un file esistente. Nel tab Editor puoi navigare, modificare e salvare manualmente i sorgenti.

Esegui i test del filesystem dalla radice con `node --test src/server/tests/*.test.ts`. Un esempio di verifica interattiva è `node src/server/cli.ts --model llama3.2 "Crea la directory esempi/demo e il file esempi/demo/testo.txt con il contenuto ciao"`.
