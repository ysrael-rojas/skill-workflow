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
- `bin/cli.mjs` + `src/cli-spec.mjs`: parseo estricto, validación por comando y subcomando, alias, sugerencias de typo (`suggestClosest`) y ayuda agrupada (`COMMAND_GROUPS`).
- `src/security-rules.mjs`: fuente única de verdad (SSOT) para archivos sensibles (`isSensitiveFile`), 14 `SECRET_RULES` (`scanSecretsInText` sin exponer valores literales) y `POSIX_SECRET_PATTERN` compartido con CI y `pre-commit`.
- `src/json-store.mjs`: persistencia segura (`readJsonState` distingue `ok`/`missing`/`corrupted`; `writeJsonAtomic` con archivo temporal y `rename`).
- `src/semver.mjs`: comparación SemVer 2.0.0 completa (incluyendo prereleases `alpha`/`beta`/`rc` y `+build`).
- `src/ui.mjs`: helpers compartidos de presentación ANSI (`renderHeader`, `renderSection`, `renderBadge`, `renderStatusLine`, `renderNextStep`, `detectDefaultShell`, `formatShellCommands`).

## 3. Módulo modular LLM Wiki (`src/wiki.mjs` + `src/wiki/`)
`src/wiki.mjs` actúa como barrel limpio sobre 6 submódulos:
- `src/wiki/registry.mjs`: `canonicalizeProjectPath` (camina al ancestro existente antes de `realpathSync`), aislamiento estricto de `trusted` por clave exacta en modo `repo`, contención de `manifest.wiki.path`, registro externo y `pruneWikiRegistry`.
- `src/wiki/frontmatter.mjs`: parseo YAML mínimo, limpieza de comentarios/frontmatter y conteo de páginas.
- `src/wiki/context.mjs`: extracto compacto (`<= 40` líneas / `2560` bytes) con escape XML (`escapeXmlAttr`) y supresión de bloques vacíos.
- `src/wiki/lint.mjs`: auditoría de enlaces (`decodeURIComponent`), huérfanas, límites de `index.md`, `sources:` contra `projectRoot`, formato de `gotchas.md` y escaneo de secretos.
- `src/wiki/review.mjs`: parser determinista de `gotchas.md` (ignora bloques fenced y comentarios HTML) y generación de prompt Nivel 1.
- `src/wiki/mutate.mjs`: `initProjectWiki`, `setProjectWikiEnabled`, `addWikiGotcha`, `resolveWikiGotcha`, `searchProjectWiki` y `migrateProjectWiki`.

## 4. Hook `SessionStart` dual-host (`src/hooks/session-start-hook.mjs`)
- Script **100% autocontenido** (sin imports relativos) copiado a `~/.skill-workflow/session-start-hook.mjs`.
- Soporta protocolo **Antigravity** (`injectSteps`) y **Claude Code** (`--host claude` / `hookSpecificOutput`).
- Replica `canonicalizeProjectPath`, aislamiento exacto de `trusted` en modo `repo`, validación de contención de `manifest.wiki.path` y `compareSemver` SemVer 2.0.0.
- Envuelve el extracto de `index.md` en `<wiki_index untrusted="true">` para mitigar *prompt injection* en repositorios clonados.
- Avisa sobre el pill clicable `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` y registra el workspace activo en `~/.skill-workflow/active-workspaces.json` **únicamente en host Antigravity** cuando el plugin sidecar está instalado (nunca con `--host claude`).

## 5. Plugin Sidecar UI exclusivo de Antigravity (`plugins/antigravity/sidecars/swf_panel/`, `src/git-graph.mjs`, `src/commands/ui.mjs`)
- **Exclusivo para Antigravity:** instalado en `~/.gemini/config/plugins/skill-workflow/` vía `swf ui install` o `swf install-global --with-ui`; nunca se instala en `~/.claude/` ni `~/.agents/`. Usa `SIDECAR_UI_ENTRYPOINT_AUX_PANE` y habilita el pill clicable `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` al pie del chat sin auto-abrir el panel.
- **0 dependencias totales (ni en `dependencies` ni en `devDependencies`):** `main.mjs` carga `sidecar_sdk` en Antigravity (o cae a `node:http` en modo standalone/tests) y `server-core.mjs` reutiliza los helpers puros de `src/commands/` y `src/git-graph.mjs` con copia `runtime/` in-place (sin `rmSync` previo, evitando `EPERM` en Windows).
- **UI estilo Swarm (`index.html`, `styles.css`, `app.js`):** monocromática con tokens del host vía `/preload.js`, indicador `Live` con polling `etag`, 2 pestañas principales con subpestañas — **Flujo** (`Grafo` SVG interactivo de gobernanza Git, `Guía Git` stepper, `Micro-log`) y **Calidad y Wiki** (`Auditoría`, `Wiki`, `Comandos`).
- **Seguridad:** portapapeles con fallback 3 niveles (`clipboard` → `execCommand` → `POST /api/clipboard`), bloqueo de escrituras (`git-guide`, `log`, `wiki/toggle` modo `repo`) en ramas `main`/`master`, y escape estricto (`esc()`/`textContent`) en SVG y DOM.
