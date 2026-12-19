# Atlante

Atlante è una console web e CLI per un agente di coding event-driven. L’agente usa quattro strumenti nativi nel progetto selezionato e può collegare server MCP on-demand. L’inferenza è affidata a Ollama locale.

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

## OpenRouter

Per provare `thinkingmachines/inkling-2-small:free` con una richiesta testuale singola, crea una chiave su [OpenRouter](https://openrouter.ai/keys), poi dalla radice:

```bash
export OPENROUTER_API_KEY='sk-or-v1-...'
./openrouter.sh "Spiegami a cosa serve questo progetto"
```

Lo script invia la richiesta a OpenRouter e stampa la risposta; non legge o modifica il workspace e non sostituisce la CLI o la console Atlante basate su Ollama. Evita di inviare dati riservati: l'endpoint gratuito è destinato a harness agentici e i prompt e le risposte possono essere registrati e usati per migliorare i modelli, secondo i termini di Thinking Machines Lab. L'endpoint gratuito è soggetto a limiti e non è disponibile con il routing regionale UE.

La CLI e il runtime sono descritti in [src/server/README.md](src/server/README.md). I quattro strumenti nativi sono `read`, `write`, `edit` e `bash`; non mostrano conferme e operano con i permessi del processo. Configura eventuali server MCP nel file `mcp.json` del progetto.

## Struttura

- `src/server/harness/runtime` — loop agentico, adattatore Ollama, strumenti nativi e adapter MCP.
- `src/server/harness/mcp` — server MCP, accesso al workspace e strumenti locali controllati.
- `src/server/harness/web` — API HTTP usata dalla console durante lo sviluppo.
- `src/client/harness` — console React, editor Monaco e terminale xterm.
- `src/server` — server HTTP, API, MCP, runtime, skill e CLI.
- `gwen3.5-9B` — launcher separato per usare Qwen tramite Ollama.
- `src` — entrypoint e stile della console web.

Il flusso web è: `src/client/main.tsx` monta la console, `src/server/harness/web/api.ts` gestisce le richieste e `src/server/harness/runtime/agent-loop.ts` esegue il loop e registra gli eventi.

Le chat sono salvate per progetto in `workspace/<progetto>/.atlante/sessions/`. Ogni esecuzione parte dal task corrente; gli eventi persistono in JSONL con `id` e `parentId`. Il runtime carica le istruzioni `AGENTS.md` globali e quelle degli antenati del progetto. Compatta il contesto quando supera la soglia configurata.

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
