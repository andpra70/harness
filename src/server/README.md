# Runtime Harness

## Esecuzione

Richiede Node.js 24 o successivo, Bun per installare le dipendenze e Ollama attivo. Dalla radice del repository:

```bash
node src/server/cli.ts --list
node src/server/cli.ts --model llama3.2 "Esamina il progetto e spiegami come avviarlo"
```

La console avvia lo stesso runtime nella directory del progetto selezionato. Il task corrente è il contesto iniziale; non vengono aggiunti automaticamente i turni precedenti.

## Loop, strumenti e istruzioni

`src/server/harness/runtime/agent-loop.ts` esegue un loop reattivo con code di steering e follow-up, chiamate strumenti in parallelo, eventi di ciclo e compattazione automatica del contesto. `provider.ts` converte il formato normalizzato nella chat Ollama. `instructions.ts` carica `AGENTS.md` globale e quelli dagli antenati fino alla directory di lavoro.

I quattro strumenti nativi sono:

- `read` legge un file UTF-8.
- `write` crea o sostituisce un file.
- `edit` applica una sostituzione testuale univoca.
- `bash` esegue Bash nella directory del progetto.

Non mostrano conferme: usano i permessi del processo e il progetto corrente come directory di lavoro. `read`, `write` ed `edit` restano confinati ai percorsi visibili del progetto; Bash eredita i permessi dell’utente che ha avviato Harness.

## MCP opzionale

I server MCP sono configurati nel `mcp.json` di progetto oppure in `.atlante/mcp.json`; il repository fornisce anche un `mcp.json` predefinito con il server workspace. Le configurazioni di progetto aggiungono o sostituiscono server per nome. Non vengono avviati all’inizio della sessione: l’agente riceve una descrizione breve e `mcp_execute` apre il server alla prima chiamata. Il wrapper accetta snippet JavaScript asincroni che usano `await mcp.call(server, tool, args)`; il risultato restituito al modello è limitato a 12 KiB. I metadati dei tool vengono memorizzati in `.atlante/mcp-tools.json`. `keepAlive` mantiene il server attivo per la sessione; `directTools` espone direttamente i tool presenti nella cache dopo il primo utilizzo.

Esempio:

```json
{
  "mcpServers": {
    "docs": {
      "command": "node",
      "args": ["./tools/docs-server.js"],
      "summary": "Cerca e legge la documentazione interna",
      "keepAlive": false,
      "approveTools": "destructive",
      "directTools": ["search_docs"]
    },
    "remote": {
      "url": "https://mcp.example.test/mcp",
      "transport": "streamable-http",
      "summary": "Ricerca nel catalogo remoto"
    }
  }
}
```

I trasporti supportati sono stdio, Streamable HTTP e SSE. `approveTools: "destructive"` richiede conferma per tool annotati distruttivi o con nomi che indicano scrittura, creazione, invio, aggiornamento o cancellazione. `approveTools: true` richiede conferma per ogni tool del server.

## Sessioni ed eventi

Le sessioni si trovano in `workspace/<progetto>/.atlante/sessions/`. Ogni esecuzione aggiunge righe JSONL con `id` e `parentId` per messaggi, chiamate, risultati, cambi modello e compattazioni. L’append-only log si affianca al riepilogo JSON usato dalla console.

Per il server MCP standalone e l’interfaccia web vedere gli entrypoint `src/server/mcp-server.ts` e `src/server/serve.ts`. La console si avvia con `bun run dev` e si apre su `http://localhost:5173/harness`.
