# Atlante

Atlante è una console web per un agente di coding event-driven. L’agente dispone degli strumenti del workspace in ogni turno e può collegare server MCP on-demand. L’inferenza è affidata a Ollama locale.

## Requisiti

- Bun per la console web e le dipendenze JavaScript.
- Node.js 24 per il runtime, il server MCP e server HTTP di produzione.
- Python 3, make e compilatore C++ su Linux per il terminale Bash nativo.
- Docker e curl per avviare e verificare SearXNG.
- Ollama locale sulla porta `11434` per l’inferenza via Ollama.
- Ollama con almeno un modello installato, ad esempio `ollama pull llama3.2`.

## Avvio rapido

Dalla radice del progetto:

```bash
./go.sh
```

Lo script prepara le dipendenze, riusa Ollama se è già attivo oppure lo avvia, avvia SearXNG e poi avvia Vite. SearXNG risponde sulla porta `8080` e resta attivo in background. Lo script abilita `search.formats: json` nel `settings.yml` del container, affiancandolo ai formati esistenti, e riavvia SearXNG solo se la configurazione cambia. Per avviare i servizi separatamente dalla radice:

```bash
./servizi/gwen3.5-9B/run-ollama.sh --serve
# In un altro terminale
./servizi/searxng/run.sh
```

Apri l’indirizzo stampato da Vite. La console è disponibile anche su `/harness`; in sviluppo usa l’API locale per parlare con Ollama e con il workspace corrente.

Comandi principali:

```bash
bun run build
bun run test:mcp
node src/server/mcp-server.ts
```

La suite MCP usa Chromium headless. Installalo con `bunx playwright install chromium` prima di eseguire i test. Le risposte Gmail, DNS e HTTP sono simulate e i test usano workspace temporanei.

## OpenRouter

Per provare `thinkingmachines/inkling-2-small:free` con una richiesta testuale singola, crea una chiave su [OpenRouter](https://openrouter.ai/keys), poi dalla radice:

```bash
export OPENROUTER_API_KEY='sk-or-v1-...'
./openrouter.sh "Spiegami a cosa serve questo progetto"
```

Lo script invia la richiesta a OpenRouter e stampa la risposta; non legge o modifica il workspace. Evita di inviare dati riservati: l'endpoint gratuito è destinato a harness agentici e i prompt e le risposte possono essere registrati e usati per migliorare i modelli, secondo i termini di Thinking Machines Lab. L'endpoint gratuito è soggetto a limiti e non è disponibile con il routing regionale UE.

Il runtime è descritto in [src/server/README.md](src/server/README.md). Gli strumenti sempre disponibili sono `list_files`, `read_file`, `write_file`, `edit_file`, `make_directory` e `bash_exec`. Operano nella directory del progetto selezionato con i permessi del processo. Configura eventuali server MCP nel file `mcp.json` del progetto.

## Struttura

- `src/server/harness/runtime` — loop agentico, adattatore Ollama, strumenti nativi e adapter MCP.
- `src/server/mcp` — server MCP, accesso al workspace e strumenti locali controllati.
- `src/server/harness/web` — API HTTP usata dalla console durante lo sviluppo.
- `src/client/harness` — console React, editor Monaco e terminale xterm.
- `src/server` — server HTTP, API, MCP, runtime e skill.
- `servizi` — launcher Ollama/Qwen e script Docker per SearXNG.
- `src` — entrypoint e stile della console web.

Il flusso web è: `src/client/main.tsx` monta la console, `src/server/harness/web/api.ts` gestisce le richieste e `src/server/harness/runtime/agent-loop.ts` esegue il loop e registra gli eventi.

Le chat sono salvate per progetto in `workspace/<progetto>/.atlante/sessions/`. Ogni esecuzione parte dal task corrente; gli eventi persistono in JSONL con `id` e `parentId`. Il runtime carica le istruzioni `AGENTS.md` globali e quelle degli antenati del progetto. Compatta il contesto quando supera la soglia configurata.

## Modelli

La console usa esclusivamente i modelli già presenti nell’istanza Ollama locale. La lista viene letta da `http://127.0.0.1:11434/api/tags`; Atlante non scarica modelli, non gestisce repository GGUF e non usa runtime ONNX nel browser.

## Build e deploy

La build di produzione è generata con:

```bash
bun run build
```

L’immagine Debian contiene Harness client/server, Ollama e le toolchain Node, Bun, Go e Rust. Avvia tutto con:

```bash
docker compose up --build
```

Apri `http://localhost:8080/harness/`. L’applicazione è pubblicata sotto `/harness/`; Vite costruisce gli asset con questo prefisso e il preview di produzione serve anche API e terminale WebSocket allo stesso percorso. Ollama scarica `llama3.2` al primo avvio; i pesi persistono nel volume `ollama-data`. Il tab **Settings** configura indirizzo e porta del servizio Ollama. I sorgenti dei prototipi sono sotto `workspace/<progetto>/`; il progetto predefinito è `workspace/prototype` e si cambia con `HARNESS_PROJECT`. La shell, l’editor e gli agenti operano nella directory del progetto selezionato. Nel container Playwright è sempre headless.

Per usare la ricerca Playwright con Atlante in Compose, avvia SearXNG separatamente con `SEARXNG_PORT=8081 ./servizi/searxng/run.sh`. Compose usa l’indirizzo dell’host sulla porta `8081`, lasciando `8080` ad Atlante. Se SearXNG è già sulla porta `8080`, usa `ATLANTE_PORT=8082 SEARXNG_BASE_URL=http://host.docker.internal:8080 docker compose up --build` per avviare Atlante sulla porta `8082`. Se avvii Atlante con `go.sh`, la ricerca usa di default `http://127.0.0.1:8080`.

Per pubblicazione e aggiornamento remoto vedere gli script `publish.sh`, `deploy.sh` e `deploy-server.sh`. Le istruzioni specifiche del launcher sono in [servizi/gwen3.5-9B/README.md](servizi/gwen3.5-9B/README.md).
