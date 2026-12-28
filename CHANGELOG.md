# Changelog

Todos los cambios notables de `skill-workflow` se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico](https://semver.org/lang/es/).

## [1.6.0] - 2026-12-28

### Añadido
- **Módulo opcional de memoria persistente LLM Wiki (patrón Karpathy):**
  - 5 plantillas en `templates/wiki/` (`index.md.tmpl`, `architecture.md.tmpl`, `decisions/README.md.tmpl`, `gotchas.md.tmpl`, `log.md.tmpl`), manteniendo `docs/registro-cambios.md` intacto para micro-cambios.
  - Opt-in explícito en `swf install-global` (`--with-wiki` / `--no-wiki`) y `swf init` (`--with-wiki` / `--no-wiki` / `--wiki-mode <repo|external>`), con prompts interactivos solo en TTY y sin bloquear en CI/`--json`/PTYs no interactivos.
  - **Modo híbrido `repo` y `external`:**
    - `repo`: crea `docs/wiki/` dentro del proyecto, guarda `wiki: { enabled: true, mode: "repo", path: "docs/wiki" }` en `.agents/skill-workflow.json` y añade bloque corto en `AGENTS.md`. Exige *trust* local en `~/.skill-workflow/wikis/registry.json` antes de inyectar contenido de repos clonados.
    - `external`: crea `~/.skill-workflow/wikis/<slug>/` (slug único con hash SHA-256) y vincula la ruta del proyecto en `~/.skill-workflow/wikis/registry.json` sin crear archivos dentro de repos de terceros o clientes.
  - **Skill dedicada opcional `skills/llm-wiki/`** (`SKILL.md` + `references/schema.md`), instalada solo cuando el usuario activa la wiki en `install-global` (incluyendo cobertura para Antigravity, `~/.agents/skills/` y `~/.claude/skills/` cuando aplica).
  - **Protocolo dual en `SessionStart`** (`src/hooks/session-start-hook.mjs`): soporte nativo para Antigravity (`injectSteps`) y Claude Code (`--host claude` / `hookSpecificOutput`), inyectando extracto compacto de `index.md` (`<= 40` líneas / `2560` bytes UTF-8) envuelto como referencia no confiable (`<wiki_index untrusted="true">`).
  - **Nuevo grupo CLI `swf wiki`** (`init`, `status`, `context`, `lint`, `on`, `off`, `review`) integrado en `swf status`, `swf doctor`, `swf release --check`, `swf commands` y `swf update`.
  - **Escaneo de secretos reforzado** en `swf wiki lint` y en `templates/githooks/pre-commit` / `.githooks/pre-commit` (URIs con credenciales, `whsec_`, `npm_`, JWTs y `Authorization: Bearer` en `lint`).
  - **Verificación estática ampliada** en `scripts/check.mjs`: audita `skills/llm-wiki/SKILL.md`, las 5 plantillas de `templates/wiki/` y la ausencia de imports relativos en `src/hooks/session-start-hook.mjs`.

### Cambiado
- `swf uninstall-global` elimina únicamente los archivos runtime en `~/.skill-workflow/` y las skills globales (incluida `llm-wiki` y la entrada de Claude Code en `~/.claude/settings.json`), **preservando siempre `~/.skill-workflow/wikis/`**.
- `swf init` hace merge seguro de `.agents/skill-workflow.json` para preservar `gitGuide` y `wiki` existentes en re-ejecuciones; `swf install-global` preserva `wikiEnabled` previo si no se pasan flags explícitos.

## [1.5.0] - 2026-12-19

### Añadido
- **Candado anti-secretos Capa 2** en `templates/githooks/pre-commit` y `.githooks/pre-commit` (en cualquier rama, incluida `dev`):
  - Bloquea archivos sensibles en staging (`.env`, `.env.*` salvo plantillas `.env.example`/`.env.prod.example`/`.env.sample`/`.env.template`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`, `credentials.json`, `secrets.json`).
  - Escanea líneas añadidas en staging con patrones de alta precisión (llaves privadas, `ghp_`, `github_pat_`, `gho_`, `AKIA...`, `AIza...`, `sk-...`, `sk_live_`, `xox[baprs]-`).
  - Incluye instrucciones accionables (`git reset HEAD`) y escape explícito `SKILL_WORKFLOW_ALLOW_SECRETS=1`.
- **Bloque inteligente de secretos en `.gitignore`** durante `swf init` (`# skill-workflow:secrets:start/end`), preservando reglas previas del usuario e idempotente.
- **Chequeo `gitignore-secrets`** en `swf doctor` y `swf release --check` usando `git check-ignore -q .env`.
- **Verificación real de Branch Protection / Rulesets (`branch-protection`)** en `swf doctor --online` y `swf release --check --online` vía `gh api` (con degradación segura si no hay red o permisos).
- **Seguridad Capa 3 en CI generado** (`src/ci-template.mjs`): nuevo paso `Secret scan (tracked files & patterns)` en `init --with-github`.
- **Nuevo comando `swf status`**: vista ejecutiva en 1 pantalla de rama, sync `dev`/`main`, cambios, hooks, `.gitignore` y siguiente comando sugerido (`--color`, `--no-color`, `--json`).
- **Paridad de hooks en `npm run check`** (`scripts/check.mjs`): comprueba que `.githooks/pre-commit` y `.githooks/pre-push` coincidan con `templates/githooks/*`.

### Corregido
- `swf guide pr --shell ps` ahora usa `$prBody | gh pr create ... --body-file -` para evitar errores de parseo de comillas dobles internas en Windows PowerShell 5.1.

## [1.4.0] - 2026-12-19

### Añadido
- Fase **`[POST-MERGE]`** en `swf guide pr` (y objeto `pr.postMerge` en `--json`):
  - En releases `dev → main`: sugiere actualizar `main`, crear/subir el tag `v<version>` si aún no existe en Git, volver a `dev`, ejecutar `git merge main` + `git push origin dev` para mantener ambas ramas alineadas, recordatorio de usar **"Create a merge commit"** en GitHub, aviso de migraciones si `hasPersistence: true` y actualización global si el repo es `skill-workflow`.
  - En PRs diarios (`feat/*`, `fix/*`, etc. → `dev`): sugiere actualizar `dev` y eliminar la rama temporal (`git branch -d <rama>`).
  - En `hotfix/*` → `main`: integra el flujo post-merge con el back-merge obligatorio a `dev`, tag opcional y limpieza de rama temporal (manteniendo `pr.backMergeCommands`).
- Nuevo check **`branch-sync`** en `swf doctor` y `swf release --check` para detectar cuándo `main` tiene commits aún no traídos a `dev`, recomendando `git switch dev && git merge main`.
- Helpers de solo lectura `hasGitTag` e `inspectBranchDivergence` en `src/git.mjs`.

## [1.3.0] - 2026-12-19

### Añadido
- Nuevo comando `swf commands` (alias `swf list`, `swf cheat`) con hoja de referencia agrupada por escenario, paleta ANSI y soporte `--json`.
- Ayuda específica por comando (`swf <cmd> --help` y `swf help <cmd>`) y catálogo centralizado en `src/cli-spec.mjs`.
- Validación estricta de flags desconocidos, flags cortos inválidos y flags que requieren valor, con sugerencias de typo (*"¿Quisiste decir ...?"*).
- Nuevo comando `swf log` para registrar micro-cambios en `docs/registro-cambios.md` autodetectando fecha, rama y archivos modificados en Git (con escape seguro de Markdown y bloqueo en `main`/`master`).
- Verificación pre-release mediante `swf release --check` y atajo `swf doctor --release` (con `--run-tests` opcional para ejecutar `npm test`).
- Nuevo comando `swf uninstall-global` para revertir de forma segura e idempotente el bloque marcado en `AGENTS.md`/`CLAUDE.md`, la entrada en `hooks.json`, las skills globales y `~/.skill-workflow/`.
- Sugerencias accionables y copiables al final de `swf doctor` cuando existen avisos (`WARN`/`FAIL`), también expuestas en `recommendations` con `--json`.
- Script de verificación estática cero dependencias `npm run check` (`scripts/check.mjs`) integrado en `.github/workflows/ci.yml`.
- Bloque de *Comandos frecuentes (`swf`)* en `templates/AGENTS.md.tmpl` y `AGENTS.md`.
- Bloque de *Comandos rápidos* y badges al inicio de `README.md`, además de este `CHANGELOG.md`.

### Cambiado
- `docs/guia-comandos.md` y `CHANGELOG.md` incluidos en `"files"` de `package.json` para viajar en instalaciones vía `npm`/`npx`.
- `.gitattributes` ampliado para normalizar finales de línea LF (`eol=lf`) en código, Markdown, plantillas, YAML y JSON entre Windows y Linux.
- Tests dinámicos de sincronización de versiones, contratos y empaquetado en `test/cli.test.mjs` (eliminada la versión fija `'1.2.1'`).

## [1.2.1] - 2026-12-15

### Añadido
- `install-global` instala también la skill global en `~/.gemini/config/skills/skill-workflow/` para descubrimiento nativo en Antigravity (App, IDE y CLI), manteniendo `~/.agents/skills/skill-workflow/`.
- `doctor` reporta cobertura de ambas rutas globales de la skill.

## [1.2.0] - 2026-12-14

### Añadido
- Nuevo comando `swf guide` (`on`, `off`, `status`, `commit`, `push`, `pr`) con paleta ANSI exclusiva para comandos de commit, push y Pull Request (consola `gh` y GitHub Web).
- Guías completas de comandos en `docs/guia-comandos.md` y `skills/skill-workflow/references/commands.md`.
- Preferencia `gitGuide` en `.agents/skill-workflow.json` (apagada por defecto; activable con `swf guide on` o `init --with-guide`).

## [1.1.0] - 2026-12-10

### Añadido
- Generación de `.github/workflows/ci.yml` adaptado al stack detectado en `init --with-github`.
- Alias corto `swf` en `package.json` `"bin"`.
- Soporte cross-platform en tests de hooks y matriz de CI en Ubuntu/Windows con Node 20 y 22.

## [1.0.0] - 2026-12-08

### Añadido
- Lanzamiento inicial del Contrato Universal de Desarrollo de Software (`CONTRACT.md`, Agent Skill y CLI cero dependencias).
- Comandos `install-global`, `init`, `update`, `doctor`, `check-update`, hook `SessionStart` y candados locales `.githooks/pre-commit` y `.githooks/pre-push`.
