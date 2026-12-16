# Harness Ollama e MCP

Richiede Ollama locale attivo sulla porta 11434, Node.js 24 e Bun per installare le dipendenze. Dalla radice del progetto:

```bash
(cd harness && bun install)
node harness/cli.ts --list
node harness/cli.ts --model 9b "Esamina il progetto e spiegami come avviarlo"
node harness/cli.ts --model 14b "Descrivi le dipendenze del progetto"
```

Ometti `--model` per scegliere da un menu interattivo. Puoi passare anche un identificatore completo restituito da `--list`. Il catalogo integra i repository GGUF della collezione Qwen4 al momento della richiesta. Il primo utilizzo scarica la variante selezionata tramite Ollama. Usa `--quant TAG` per scegliere un tag pubblicato dal repository, altrimenti viene richiesto Q4_K_M.

I tre agenti usano lo stesso modello in sequenza. Il primo esamina la directory di lavoro, il secondo riceve il suo rapporto e consulta le fonti pertinenti, il terzo integra i risultati. Le istruzioni si modificano in `skills/`. Per ispezionare un altro progetto, avvia la CLI da quella directory usando il percorso assoluto di cli.ts.

Il server MCP stdio si avvia anche con `node harness/server.ts`. Espone lettura ed elenco dei file visibili, diagnostiche Bash predefinite, DNS e lettura HTTPS sui domini documentati nella skill ricerca.

I log su stderr mostrano orario, agente, iterazione, attesa di Ollama, argomenti MCP e dettagli degli errori. Durante una chiamata pendente compare un aggiornamento ogni 10 secondi. Per conservare la traccia e seguirla nel terminale Bash:

```bash
node harness/cli.ts --model 9b "Esamina il progetto e spiegami come avviarlo" 2> >(tee harness.log >&2)
```

La traccia mostra i messaggi del prompt raggruppati per ruolo. A ogni iterazione compaiono i nuovi messaggi aggiunti alla cronologia e la risposta di Ollama. I dettagli possono includere il contenuto dei file letti.

## Console web

Avvia `bun run dev` dalla radice e apri `http://localhost:5173/harness`. Seleziona modello e quantizzazione, inserisci la richiesta e avvia l’esecuzione. Nella cronologia puoi espandere i prompt e le risposte durante il lavoro degli agenti. Il pulsante Interrompi annulla l’esecuzione corrente. Per il catalogo dei repository Qwen4 usa `node harness/cli.ts --list`.

## Organizzazione e scritture

Le cartelle `runtime/`, `mcp/`, `web/` e `ui/` contengono rispettivamente orchestrazione, strumenti filesystem e diagnostici, API della console e componenti React. Gli entry point pubblici rimangono cli.ts e server.ts.

L’agente progetto traduce le richieste di creazione in un piano di percorsi. Ogni chiamata a file_mkdir o file_write richiede una conferma con gli argomenti effettivi. file_mkdir crea anche i genitori mancanti; file_write crea automaticamente le directory mancanti lungo il percorso del file e richiede overwrite per sostituire un file esistente. Nel tab Editor puoi navigare, modificare e salvare manualmente i sorgenti.

Esegui i test del filesystem dalla radice con `node --test harness/tests/*.test.ts`. Un esempio di verifica interattiva è `node harness/cli.ts --model 9b "Crea la directory esempi/demo e il file esempi/demo/testo.txt con il contenuto ciao"`.

## Inferenza nella scheda del browser

Nella console locale scegli **Browser · WebGPU** oppure **Browser · WebNN (sperimentale)**. Il harness avvia gli agenti e gestisce i permessi MCP sul server locale. La scheda esegue tokenizzazione e generazione in un worker; in questa modalità Ollama non è necessario.

Il primo avvio carica circa 5,14 GB dal repository [Qwen3.5-9B INT4](https://huggingface.co/Ruurd/Qwen3.5-9B-ONNX-WebGPU-INT4). I singoli file vengono salvati in Cache Storage con una revisione fissa. Le esecuzioni successive riutilizzano i file disponibili sullo stesso origin. La cancellazione dei dati del sito o l’esaurimento della quota possono richiedere un nuovo download.

L’export è validato dal suo autore per WebGPU con shader-f16 e JSPI. WebNN tenta la compilazione dello stesso grafo sul dispositivo disponibile; il supporto agli operatori dipende dal runtime e dal driver. Un errore viene mostrato nella console. Il pannello distingue backend inizializzato, stato dei tensori del decoder, limite del singolo buffer GPU, heap JavaScript e RAM approssimata. La VRAM totale e libera non è fornita dalle API browser usate.
