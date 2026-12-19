# Runtime Harness

## Esecuzione

La console web avvia il runtime nella directory del progetto selezionato. Il task corrente è il contesto iniziale; non vengono aggiunti automaticamente i turni precedenti.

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

## Skill

Ogni skill è una directory con un file `SKILL.md` in formato Agent Skills. Il frontmatter YAML contiene almeno `name` e `description`. Conserva risorse, riferimenti e script nella stessa directory.

Il runtime cerca le skill del progetto in `.pi/skills/` e `.agents/skills/` dalla directory selezionata fino alla radice Git, quindi in `~/.pi/agent/skills/`, `~/.agents/skills/`, nelle skill incluse con Atlante e nel catalogo Anthropic installato. In caso di omonimia prevale la prima corrispondenza. Le directory vengono visitate ricorsivamente e le directory di Pi accettano anche file Markdown con frontmatter direttamente al loro interno.

Il modello riceve nome, descrizione e percorso e usa `read_skill` per leggere la skill pertinente. Usa il selettore **Skill** nella chat o scrivi `/skill:developer Prepara il rilascio 1.2.3` per caricarla esplicitamente. Il flag `disable-model-invocation: true` riserva la skill all’invocazione esplicita. Le skill possono descrivere l’uso di strumenti MCP configurati nel progetto.

Dalla radice del repository, `bun run skills:install` scarica la revisione fissata di [Anthropic Skills](https://github.com/anthropics/skills) in `.atlante/anthropic-skills/`, mantenendo licenze e risorse originali. Ricarica la console per aggiornare il selettore. Il catalogo è locale e non viene versionato. Esegui il comando prima di costruire l’immagine Docker se vuoi includere il catalogo nell’immagine. Le dipendenze operative delle singole skill sono indicate nelle loro istruzioni.

## Thinking e strumenti Ollama

In **Settings**, il flag **Thinking** è attivo per impostazione predefinita. **Salva e verifica** applica la scelta ai turni successivi. La console mostra il thinking quando è attivo e il modello restituisce `message.thinking` e lo conserva nella cronologia del turno. Per creare ed eseguire file serve un modello Ollama che produca chiamate a strumenti. Per una richiesta di salvataggio o esecuzione riconosciuta, se manca una chiamata riuscita il runtime sollecita il modello una volta. Se mancano ancora le operazioni richieste, il turno riporta un errore.

La configurazione predefinita espone `mcp_playwright_browser_search`, `mcp_playwright_browser_navigate` e `mcp_playwright_browser_snapshot`. Il tool di ricerca usa SearXNG all’indirizzo `SEARXNG_BASE_URL` e restituisce titoli e URL da aprire nel browser. Il browser viene avviato alla prima chiamata. Per navigare dalla chat usa ad esempio `/skill:playwright Apri https://example.com e leggi il titolo`. In locale installa Chromium con `bunx playwright install chromium`.

Se Playwright incontra un CAPTCHA in modalità visibile, l’agente può mettere in pausa il turno con `playwright_wait_for_user`. Completa la verifica nella finestra Chromium e fai clic su **Continua** nella console. Questa pausa non usa un timeout e riprende dalla stessa pagina. Il browser viene chiuso quando si conclude o si interrompe il turno. In Docker Chromium resta headless.
