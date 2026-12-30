# Changelog

Todos los cambios notables de `skill-workflow` se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico](https://semver.org/lang/es/).

## [1.8.0] - 2026-12-30

### Añadido
- **Fase 1 — SSOT de skills, Capa A 1P/2P, `docs/specs/` y soporte Mobile:**
  - Centralizado el catálogo en `src/constants.mjs` (`CORE_SKILLS`, `OPTIONAL_SKILLS`, `ALL_SKILLS`, `SPECS_REPO_DIR`) consumido por `install-global`, `uninstall-global`, `global-hooks`, `doctor`, `release` y `scripts/check.mjs`.
  - Añadidas 3 nuevas skills compactas: `spec-and-slice` (con plantilla `references/spec-template.md`, anti-validación, 4 preguntas, `decision-challenge`, 1/2 puertas y brief `/swarm`), `debug` (causa raíz antes de parchear) y `security-audit` (solo lectura con evidencia `archivo:línea`).
  - Actualizado `CONTRACT.md` (y copias sincronizadas) con autoría Git siempre humana, triage en 4 carriles (`Solo lectura`, `Micro-cambio`, `Mediano 1P`, `Grande 2P`) y persistencia de specs en `docs/specs/` (o ruta externa).
  - Enriquecido `Bootstrap` en `skills/llm-wiki/SKILL.md` con recon *breadth-first* y convivencia explícita con `docs/specs/`.
  - Soporte Mobile de serie: bloqueo de firmas (`*.keystore`, `*.jks`, `*.p12`, `*.mobileprovision`, `AuthKey_*.p8`) en `src/security-rules.mjs`, `.gitignore`, `.githooks/pre-commit` y CI, más autodetección y CI para **Flutter** y **Android/Gradle** en `src/detect.mjs` y `src/ci-template.mjs`.
- **Fase 2 — Quality Gate mecánico `swf verify`:**
  - Nuevos módulos `src/verify/{commands,diff-scanner,risk,cache}.mjs`, barrel `src/verify.mjs` y comando CLI `swf verify` (`--diff-only`, `--base`, `--timeout`, `--no-cache`, `--json`).
  - Estados honestos `OK | FAIL | SKIP | NOT_RUN`, diff scanner anti falsos positivos (`.skip`/`.only` solo en tests, `catch {}`, secretos `FAIL`, presupuesto de líneas/archivos `WARN`), riesgo Tier `0/1/2` leído exclusivamente desde la rama base y cache local `<git-dir>/swf-verify-last.json` integrado en `swf release --check`.
- **Fase 3 — *Compounding Loop*, *Escapes*, lector de Specs y `SessionStart`:**
  - Nuevo `src/specs.mjs` para listar/parsear specs en modo `repo` y `external` (frontmatter, checklists sin bloques fenced, `swarmReady`, `activeSpec`).
  - Escalera de promoción (`recommendPromotionLevel`) y detección de *escapes* desde `git revert` (`detectGitEscapes`) en `src/wiki/review.mjs`.
  - Aviso autocontenido de 1 línea del Spec activo en `src/hooks/session-start-hook.mjs` (0 imports relativos, paridad `SPECS_REPO_DIR` en Check 11).
- **Fase 4 — Sidecar UI `v1.8.0`:**
  - Mantiene 2 grupos y 6 subpestañas (0 dependencias, 0 `innerHTML`, bundle IIFE clásico): banner de Spec activo y chip `Verify` en `Grafo`, `Registro` (`Micro-cambios | Specs / Planes` con `Copiar /swarm` y refresh `onPollState`), `Auditoría` (`Doctor | Verify | Pre-Release` con ejecución bajo demanda `POST /api/verify/run` protegida por `confirm: true`), tarjeta `Escapes recientes` y promoción en `Wiki`, bloque `Flujos / Skills` en `Comandos` y badges discretos en subpestañas.

## [1.7.0] - 2026-12-28

### Cambiado
- **Bloque A — Eliminación total de Engram y dogfooding `docs/wiki/`:**
  - Eliminadas todas las menciones activas a Engram en `CONTRACT.md`, `.agents/rules/contract.md`, `skills/skill-workflow/references/contract.md`, `templates/AGENTS.md.tmpl`, `AGENTS.md`, `src/templates.mjs` (`WIKI_AGENTS_BLOCK`), `skills/llm-wiki/SKILL.md` y `skills/llm-wiki/references/schema.md` (se conserva el historial en `docs/registro-cambios.md`).
  - Documentado `~/.gemini/config/AGENTS.md` (fuera del bloque marcado `skill-workflow:start/end`) como ubicación de preferencias personales globales cross-proyecto.
  - Inicializada la LLM Wiki propia del repositorio (`docs/wiki/` en modo `repo`, sin incluirla en `"files"` de `package.json`) con `index.md`, `architecture.md`, `decisions/001-llm-wiki-replaces-engram.md`, `gotchas.md` y `log.md`.

### Corregido
- **Bloque B — Bugs críticos de seguridad, confianza, rutas, JSON, CLI y ramas:**
  - **Aislamiento estricto de `trusted` en modo `repo`** (`src/wiki/registry.mjs` y `src/hooks/session-start-hook.mjs`): coincidencia exacta de clave en `registry.json` sin heredar `trusted` desde un directorio padre.
  - **Symlinks/junctions en rutas aún inexistentes:** `canonicalizeProjectPath` camina al ancestro existente más cercano antes de `fs.realpathSync`; ambos (`src/wiki/registry.mjs` y `SessionStart`) respetan `manifest.wiki.path` validando contención estricta.
  - **Protección ante JSON corrupto:** nueva capa `src/json-store.mjs` (`readJsonState` + `writeJsonAtomic`) que distingue `missing` vs `corrupted` y evita sobrescribir `registry.json` o `.agents/skill-workflow.json` dañados.
  - **Rutas no-ASCII / `core.quotepath`:** `templates/githooks/pre-commit`, `.githooks/pre-commit` y `src/git.mjs` usan `-c core.quotepath=false` y decodificación octal UTF-8.
  - **Guardas de rama y hooks:** `assertSafeBranchForWrite` bloquea escritura en `main`/`master` en `update`, `guide on|off` y `wiki on|off|migrate`; acotado el match de `~/.claude/settings.json` a `.skill-workflow/session-start-hook.mjs`.
  - **SemVer 2.0.0 y avisos `SessionStart`:** nuevo `src/semver.mjs` con soporte completo de prereleases (replicado en `session-start-hook.mjs`), avisos independientes de falta de `origin` y rama `main`, escape XML y supresión de `<wiki_index>` vacío.
  - **Wiki, Git y CLI:** `swf wiki lint`/`review` respetan `enabled: false` y `sourceRoot` en subcarpetas `external`; `parseGotchas` ignora bloques fenced y comentarios HTML; `swf status`/`doctor`/`release` manejan `DETACHED HEAD` y repos con 0 commits; `git-guide.mjs` usa `git add --`, heredoc único `EOF_SWF` y URL compare conservando `/`; `bin/cli.mjs` soporta `--flag=false`, `-y`, valores que empiezan con `-`, rechaza `swf <cmd> --version` y posicionales sobrantes.
- **Bloque C — Victorias rápidas de UX, ayuda, PowerShell y Bootstrap:**
  - Overrides de descripción de flags por comando/subcomando en `src/cli-spec.mjs`, ayuda global agrupada por `COMMAND_GROUPS` con color y sugerencias `suggestClosest` en subcomandos de `wiki` y `guide`.
  - Eliminada la doble confirmación en `swf wiki init`, añadido recordatorio **Bootstrap** post-init, traducción `unseeded` → `sin poblar` en `swf status` y limpieza de `manifest.wiki` + `WIKI_AGENTS_BLOCK` al cambiar de `repo` a `external`.
  - Comandos sugeridos PowerShell-safe (`; ` en Windows) mediante `formatShellCommands`, ruta corregida en `swf commands` y alias `--no-hooks` en `install-global`.

### Añadido
- **Bloque D — UI unificada, nuevos subcomandos `swf wiki`, wizards y SSOT de seguridad:**
  - Nuevo `src/ui.mjs` con helpers compartidos (`renderHeader`, `renderSection`, `renderBadge`, `renderStatusLine`, `renderNextStep`, `detectDefaultShell`, `formatShellCommands`) y soporte extendido de `--color`/`--no-color`/`--json` en `install-global`, `init`, `update`, `log` y `check-update`.
  - **6 nuevos subcomandos en `swf wiki` (13 en total):** `add`, `resolve`, `search`, `migrate`, `path` y `prune`.
  - **Wizards interactivos** en `swf init` (con `--yes`/`-y` para omitir prompts) y `swf log` (cuando faltan `--asked`/`--done` en TTY).
  - **SSOT de seguridad** `src/security-rules.mjs` (14 reglas + `POSIX_SECRET_PATTERN` compartido con `ci-template.mjs` y `pre-commit`).
  - **Modularización de `src/wiki.mjs`** en barrel limpio + 6 submódulos en `src/wiki/` (`registry.mjs`, `frontmatter.mjs`, `context.mjs`, `lint.mjs`, `review.mjs`, `mutate.mjs`).
  - **Checks 11 y 12 en `scripts/check.mjs`:** cero menciones activas a Engram y verificación de `core.quotepath=false` + tokens clave en `templates/githooks/pre-commit`.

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
