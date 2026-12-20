# Git, pull request e rilasci

Il tool `bash_exec` riceve `{"command":"..."}` ed esegue nella directory del progetto. Ogni chiamata apre una nuova shell. Se il lavoro richiede operazioni Git, inizia con:

```json
{"command":"git rev-parse --show-toplevel && git status --short --branch && git branch -vv && git diff --stat && git diff --cached --stat"}
```

Per identificare le destinazioni usa `git remote` e `git symbolic-ref --short refs/remotes/origin/HEAD` quando il remote si chiama `origin`. Sostituisci i nomi di esempio con quelli osservati. Controlla l’exit status di ogni comando. Concatena passi dipendenti con `&&`; per pipeline usa `set -o pipefail`.

## Commit, push e pull request

Esegui commit, pubblicazioni, merge, tag e rilasci quando rientrano nella richiesta o nelle autorizzazioni già concesse. Per il commit seleziona i file pertinenti e controlla l’index. Se contiene già modifiche altrui, fermati prima del commit e risolvi l’isolamento. Usa il formato di commit del progetto.

```bash
git add -- src/percorso.ts tests/percorso.test.ts
git diff --cached --check
git diff --cached
git commit -m "fix: descrivi il comportamento corretto"
git show --stat --oneline HEAD
```

Per aggiornare i riferimenti e pubblicare un branch di lavoro autorizzato:

```bash
git fetch origin --prune
git push -u origin feature/nome
```

Se il progetto usa GitHub, `gh pr create --base develop --head feature/nome --title "Titolo" --body-file /percorso/descrizione.md` apre la PR quando richiesto. Indica motivazione, cambiamenti, test e rischi operativi. Verifica la CI con `gh pr checks --watch` e i requisiti di review prima del merge. Per un branch protetto usa il flusso di PR documentato. Se il push è rifiutato, controlla il divergere dei branch; preserva la storia e le modifiche locali.

## Gitflow e rilasci

Applica Gitflow nei repository che lo adottano. I nomi sotto assumono `main` per produzione e `develop` per integrazione. Nei repository trunk-based usa il branch di integrazione e il processo di release documentati. Prima di cambiare branch, verifica che il worktree e l’index consentano l’operazione senza trascinare modifiche estranee.

- **Feature**. Dopo `git fetch origin --prune`, crea il branch con `git switch -c feature/nome origin/develop`. Implementa, verifica, pubblica il branch e integra con una PR verso `develop`.
- **Release**. Crea `git switch -c release/1.2.3 origin/develop`. Aggiorna versione e changelog secondo le regole del progetto, esegui le verifiche di release, pubblica il branch e apri la PR verso `main`. Integra poi le modifiche di release in `develop`, usando la PR o il merge indicato dal progetto. Con merge squash, verifica che il branch usato per il riallineamento contenga le modifiche effettivamente rilasciate.
- **Hotfix**. Parti da `origin/main` oppure dal tag di produzione verificato, con `git switch -c hotfix/1.2.4 origin/main`. Prepara il fix, verifica la regressione e integra su `main`. Riporta la correzione in `develop` e nei branch di release ancora attivi secondo la policy del progetto.

Per un rilascio autorizzato, dopo il merge e la CI, identifica lo SHA esatto su `main`. Controlla che il tag non esista già sia localmente sia sul remote. Usa un tag annotato, o firmato se previsto:

```bash
git fetch origin main --tags
git log -5 --oneline origin/main
git tag --list v1.2.3
git ls-remote --tags origin refs/tags/v1.2.3
git tag -a v1.2.3 SHA_VERIFICATO -m "Release v1.2.3"
git show --no-patch v1.2.3
git push origin refs/tags/v1.2.3
```

Controlla i risultati dei primi quattro comandi prima di creare il tag. Sostituisci `SHA_VERIFICATO` con lo SHA del commit approvato. Se richiesto, pubblica la release con `gh release create v1.2.3 --verify-tag --notes-file /percorso/note.md` oppure usa la pipeline prevista. Verifica tag remoto, artefatti, stato della pipeline e smoke test dell’ambiente di destinazione. Per correggere una release pubblicata usa la procedura del progetto, normalmente una nuova versione o un revert con PR. Mantieni i tag pubblicati e la cronologia condivisa.

Riporta ciò che è stato consegnato, i test con esito, eventuali limiti e i riferimenti effettivi a commit, PR, tag o release. Distingui sempre una preparazione locale da una pubblicazione verificata.
