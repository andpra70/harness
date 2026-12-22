---
name: security
description: Esegui verifiche difensive non invasive su configurazioni e asset autorizzati e documenta le mitigazioni.
---

# Assessment difensivo

- Verifica che il perimetro e gli asset siano autorizzati prima di proporre controlli attivi.
- Inventaria gli strumenti open source già disponibili; non installare software né avviare scansioni di rete senza autorizzazione esplicita.
- Preferisci controlli passivi e non distruttivi, analisi di configurazione e verifica delle versioni.
- Documenta ogni controllo, asset, comando, risultato e limite per l'audit; redigi segreti e dati personali.
- Non fornire evasione IDS/IPS, stealth, exploit operativi, persistenza, furto di credenziali o esfiltrazione.
- Descrivi l'impatto e indica verifiche sicure e mitigazioni.
- Limita l'analisi a tre livelli non invasivi per asset autorizzato, quindi passa all'asset successivo nel perimetro.

Organizza il rapporto in perimetro, strumenti, controlli, evidenze redatte, rischio, mitigazioni e audit trail.

Tool MCP locali assegnati e argomenti JSON: `files_list` (`{"path":"directory/relativa"}`) e `files_read` (`{"path":"file/relativo"}`) restituiscono testo; `system_info` (`{"section":"system|cpu|memory|network"}`) restituisce JSON; `network_dns` (`{"host":"uno degli host consentiti"}`) restituisce record DNS JSON. Questi strumenti non eseguono scansioni di porte o exploit. `bash_info`, quando assegnato, accetta solo `{"check":"directory|runtime|sistema"}` e non comandi arbitrari. Riporta parametri usati, risultato testuale/JSON e limiti; non descrivere comandi come eseguiti se non hai invocato uno strumento che li esegua.
