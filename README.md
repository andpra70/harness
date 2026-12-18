# Atlante

Atlante è una console web e CLI per eseguire agenti locali, coordinare più passaggi di analisi e lavorare su un workspace tramite strumenti MCP controllati. L’inferenza è affidata esclusivamente a Ollama locale.

## Requisiti

- Bun per la console web e le dipendenze JavaScript.
- Node.js 24 per CLI, server MCP e server HTTP di produzione.
- Python 3, make e compilatore C++ su Linux per il terminale Bash nativo.
- Ollama locale sulla porta `11434` per l’inferenza via Ollama.
- Ollama con almeno un modello installato, ad esempio `ollama pull llama3.2`.

## Avvio rapido

Dalla radice del progetto:

```bash
./go.sh
```

Lo script verifica Bun e Node.js, installa le dipendenze web e Harness se mancanti, controlla la disponibilità di Ollama e avvia Vite. Per eseguire i passaggi manualmente:

```bash
bun install --ignore-scripts
bun run terminal:prepare
bun run dev
```

Apri l’indirizzo stampato da Vite. La console è disponibile anche su `/harness`; in sviluppo usa l’API locale per parlare con Ollama e con il workspace corrente.

Comandi principali:

```bash
bun run build
node --test src/server/tests/*.test.ts
node src/server/cli.ts --list
node src/server/cli.ts --model llama3.2 "Esamina il progetto e spiegami come avviarlo"
node src/server/mcp-server.ts
```

La CLI e il server MCP sono descritti in [src/server/README.md](src/server/README.md). Il server MCP espone operazioni di lettura, diagnostica e scrittura con autorizzazione esplicita; non espone un esecutore Bash generico.

## Struttura

- `src/server/harness/runtime` — orchestrazione degli agenti, log e piani di scrittura.
- `src/server/harness/mcp` — server MCP, accesso al workspace e strumenti locali controllati.
- `src/server/harness/web` — API HTTP usata dalla console durante lo sviluppo.
- `src/client/harness` — console React, editor Monaco e terminale xterm.
- `src/server` — server HTTP, API, MCP, runtime, skill e CLI.
- `gwen3.5-9B` — launcher separato per usare Qwen tramite Ollama.
- `src` — entrypoint e stile della console web.

Il flusso web è: `src/client/main.tsx` monta la console, `src/server/harness/web/api.ts` gestisce le richieste, `src/server/harness/runtime` coordina gli agenti e `src/server/harness/mcp` applica i permessi sugli strumenti.

Le chat sono salvate per progetto in `workspace/<progetto>/.atlante/sessions/`. Seleziona una sessione dalla barra superiore per riprendere la conversazione; il modello riceve gli ultimi sei turni completati come contesto. I log operativi restano separati e compatti, con prompt e dettagli espandibili.

## Modelli

La console e la CLI usano esclusivamente i modelli già presenti nell’istanza Ollama locale. La lista viene letta da `http://127.0.0.1:11434/api/tags`; Atlante non scarica modelli, non gestisce repository GGUF e non usa runtime ONNX nel browser.

## Build e deploy

La build di produzione è generata con:

```bash
bun run build
```

L’immagine Alpine contiene Harness client/server, Ollama e le toolchain Node, Bun, Go e Rust. Avvia tutto con:

```bash
docker compose up --build
```

Apri `http://localhost:8080/harness/`. L’applicazione è pubblicata sotto `/harness/`; Vite costruisce gli asset con questo prefisso e il preview di produzione serve anche API e terminale WebSocket allo stesso percorso. Ollama scarica `llama3.2` al primo avvio; i pesi persistono nel volume `ollama-data`. Il tab **Settings** configura indirizzo e porta del servizio Ollama. I sorgenti dei prototipi sono sotto `workspace/<progetto>/`; il progetto predefinito è `workspace/prototype` e si cambia con `HARNESS_PROJECT`. La shell, l’editor e gli agenti operano nella directory del progetto selezionato. Nel container Playwright è sempre headless.

Per pubblicazione e aggiornamento remoto vedere gli script `publish.sh`, `deploy.sh` e `deploy-server.sh`. Le istruzioni specifiche del launcher sono in [gwen3.5-9B/README.md](gwen3.5-9B/README.md).
