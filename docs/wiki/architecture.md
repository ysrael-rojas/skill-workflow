---
title: Arquitectura de skill-workflow
status: active
updated: 2026-12-29
sources:
  - package.json
  - bin/cli.mjs
  - src/wiki.mjs
  - src/hooks/session-start-hook.mjs
---
# Arquitectura de `skill-workflow`

`skill-workflow` (`swf`) es un CLI y conjunto de Agent Skills en Node.js `>= 18` ESM con **0 dependencias externas** que implementa gobernanza de desarrollo y memoria persistente opcional (LLM Wiki).

## 1. Arquitectura en 2 capas
- **Capa A (`CONTRACT.md`):** núcleo universal invariante (Git/GitHub, ramas `main`/`dev`/`hotfix/*`, triage, aislamiento de BD/secretos). Se mantiene con paridad exacta en `CONTRACT.md`, `.agents/rules/contract.md` y `skills/skill-workflow/references/contract.md`.
- **Capa B (`AGENTS.md`):** perfil breve por proyecto (comandos de verificación, BD `dev`/`prod` o `N/A`, comandos frecuentes y bloque opcional `<!-- skill-workflow:wiki:start/end -->`).

## 2. Entrada CLI y utilidades base (`bin/`, `src/`)
- `bin/cli.mjs` + `src/cli-spec.mjs` (barrel sobre `src/cli/{flags,commands-spec,help-formatter}.mjs`): parseo estricto con `SHORT_FLAG_ALIASES`, tabla de despacho `COMMAND_HANDLERS`, `VALUE_FLAGS` derivado, validación case-insensitive (`VERSION`/`HELP`), sugerencias de typo (`suggestClosest`) y ayuda agrupada.
- `src/git.mjs` + `src/git-guide.mjs` (façade sobre `src/git/{shell-quote,commit-advisor,pr-advisor}.mjs`) + `src/git-graph.mjs`: utilidades Git/GitHub con `isProtectedBranch`, `listTrackedSensitiveFiles`, detección de shell unificada (`detectDefaultShell`), manejo estricto de errores en Rulesets API y grafo DAG modular por etapa.
- `src/security-rules.mjs`: fuente única de verdad (SSOT) para archivos sensibles (`isSensitiveFile`), 14 `SECRET_RULES` (`scanSecretsInText` sin exponer valores literales) y `POSIX_SECRET_PATTERN` derivado programáticamente y compartido con `src/ci-template.mjs` y `pre-commit`.
- `src/json-store.mjs`: persistencia segura (`readJsonState` distingue `ok`/`missing`/`corrupted`, `readJsonIfExists`, `writeJsonAtomic` con archivo temporal y `rename`).
- `src/semver.mjs`: comparación SemVer 2.0.0 completa (incluyendo prereleases `alpha`/`beta`/`rc` y `+build`).
- `src/ui.mjs`: helpers compartidos de presentación ANSI (`renderHeader`, `renderBoxBanner`, `renderSectionDivider`, `renderSection`, `renderBadge`, `renderStatusLine`, `renderNextStep`, `detectDefaultShell`, `formatShellCommands`).
- `src/commands/_shared/`: infraestructura compartida por los 12 comandos CLI — `cli-io.mjs` (`isPlainObject`, `deduplicate`, `emitCommandError`), `project-files.mjs` (`getProjectPaths`, `readProjectManifest`, `writeManagedFile`, sync de hooks/GitHub), `checks.mjs` (colector + checks compartidos de `doctor` y `release`) y `global-hooks.mjs` (registro/limpieza simétrica de hooks Gemini/Claude con coincidencia estricta `.skill-workflow/session-start-hook.mjs`).

## 3. Módulo modular LLM Wiki (`src/wiki.mjs` + `src/wiki/` + `src/commands/wiki/`)
`src/wiki.mjs` actúa como barrel limpio sobre los submódulos:
- `src/wiki/registry.mjs`: `canonicalizeProjectPath` (paridad estricta con el hook), `isContainedInside(child, parent)`, `resolveContainedRepoDir` con validación de segmentos `..`/`''`, resolvers separados por modo y `pruneWikiRegistry`.
- `src/wiki/markdown.mjs`: utilidades compartidas (`stripHtmlComments`, `stripFencedCodeBlocks`, `iterateVisibleMarkdownLines` para bloques fenced y comentarios HTML de 1 o varias líneas).
- `src/wiki/frontmatter.mjs`: parseo YAML mínimo, limpieza de comentarios/frontmatter y conteo de páginas.
- `src/wiki/context.mjs`: extracto compacto (`<= 40` líneas / `2560` bytes) con escape XML (`escapeXmlAttr`) y supresión de bloques vacíos.
- `src/wiki/lint.mjs`: 7 verificadores cohesivos, caché por corrida de `git log`, esquema unificado `{ id, level, file, line, message }` (incluyendo `id: 'wiki-disabled'` cuando `enabled: false`) y escaneo de secretos.
- `src/wiki/review.mjs`: parser determinista de `gotchas.md` (`parseGotchasContent`/`parseGotchasFile`) y generación de prompt Nivel 1.
- `src/wiki/mutate.mjs` (barrel sobre `src/wiki/lifecycle.mjs` y `src/wiki/gotchas.mjs`): ciclo de vida con guarda explícita de `manifestState.corrupted`, gestión de gotchas sin `new RegExp` dinámico, búsqueda y migración.
- `src/commands/wiki.mjs`: dispatcher ligero sobre `src/commands/wiki/{shared,lifecycle,inspect,gotchas}.mjs`.

## 4. Hook `SessionStart` dual-host (`src/hooks/session-start-hook.mjs`)
- Script **100% autocontenido** (sin imports relativos) copiado a `~/.skill-workflow/session-start-hook.mjs`, organizado en 6 secciones internas cohesivas.
- Soporta protocolo **Antigravity** (`injectSteps`) y **Claude Code** (`--host claude` / `hookSpecificOutput`).
- Replica `canonicalizeProjectPath`, `isContainedInside(child, parent)` alineado, `resolveContainedRepoDir` con validación de segmentos, `compareSemver` SemVer 2.0.0 y `writeJsonAtomicSafe` (con limpieza de `.tmp` si falla `rename`).
- Envuelve el extracto de `index.md` en `<wiki_index untrusted="true">` para mitigar *prompt injection* en repositorios clonados.
- Avisa sobre el pill clicable `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` y registra el workspace activo (tope `byConversation` de 50) **únicamente en host Antigravity** cuando el plugin sidecar está instalado (nunca con `--host claude`).

## 5. Plugin Sidecar UI exclusivo de Antigravity (`plugins/antigravity/sidecars/swf_panel/`, `src/git-graph.mjs`, `src/commands/ui.mjs`)
- **Exclusivo para Antigravity:** instalado en `~/.gemini/config/plugins/skill-workflow/` vía `swf ui install` o `swf install-global --with-ui`; `src/commands/ui.mjs` copia `sidecars/swf_panel/` de forma recursiva e in-place (sin `rmSync` previo, evitando `EPERM` en Windows). Usa `SIDECAR_UI_ENTRYPOINT_AUX_PANE` y habilita el pill clicable `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` al pie del chat.
- **0 dependencias totales y 0 bundler:** `main.mjs` construye un mapa allowlist de estáticos (`styles.css`, `app.js`, `client/**/*.js`) para `SidecarApp` y `node:http` standalone, con validación estricta de `readJsonBody` (`400`/`413`).
- **Backend modular (`server-core.mjs` + `server/`):** `runtime-loader.mjs`, `workspaces.mjs`, `payloads.mjs` y `clipboard.mjs`, con wrapper `withWorkspace` y códigos HTTP diferenciados (`400` validación vs `403` rama protegida).
- **Cliente ES modules (`index.html`, `styles.css`, `app.js` + `client/`):** `state.js` (guardas anti-*stale-response*), `api.js`, `dom.js` (`svgEl` con `createElementNS`, **0 `innerHTML`/`esc()`**, `isSafeHttpUrl`) y `views/{header,graph,guide,log,doctor,wiki,commands}.js`.
- **Seguridad:** portapapeles con fallback 3 niveles (`clipboard` → `execCommand` → `POST /api/clipboard`), bloqueo de escrituras (`git-guide`, `log`, `wiki/toggle` modo `repo`) en ramas `main`/`master` y `switchProject` validando `/api/state` antes de cambiar `state.cwd`.
