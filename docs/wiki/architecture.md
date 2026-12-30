---
title: Arquitectura de skill-workflow
status: active
updated: 2026-12-30
sources:
  - package.json
  - bin/cli.mjs
  - src/constants.mjs
  - src/security-rules.mjs
  - src/detect.mjs
  - src/verify.mjs
  - src/specs.mjs
  - src/commands/verify.mjs
  - src/wiki.mjs
  - src/hooks/session-start-hook.mjs
---
# Arquitectura de `skill-workflow`

CLI y Agent Skills en Node.js `>= 18` ESM con **0 dependencias** (`dependencies`/`devDependencies`) para gobernanza de desarrollo y memoria persistente opcional (LLM Wiki).

## 1. Dos capas y catálogo de skills
- **Capa A (`CONTRACT.md`):** núcleo universal (Git/GitHub, `main`/`dev`/`hotfix/*`, autoría Git siempre humana, triage en 4 carriles con 0/1/2 puertas, persistencia de specs en `docs/specs/` o externa, aislamiento BD/secretos). Paridad exacta LF con `.agents/rules/contract.md` y `skills/skill-workflow/references/contract.md`.
- **Capa B (`AGENTS.md`):** perfil local (comandos de verificación, BD o `N/A`, bloque opcional `<!-- skill-workflow:wiki:start/end -->`).
- **SSOT de skills (`src/constants.mjs`):** `CORE_SKILLS` (`skill-workflow`, `spec-and-slice`, `debug`, `security-audit`) + `OPTIONAL_SKILLS` (`llm-wiki`). Consumido por `global-hooks.mjs`, `install-global`, `uninstall-global`, `doctor` y `scripts/check.mjs`.

## 2. CLI y módulos base (`bin/`, `src/`)
- `bin/cli.mjs` + `src/cli-spec.mjs` → barrel sobre `src/cli/{flags,commands-spec,help-formatter}.mjs` (`SHORT_FLAG_ALIASES`, tabla `COMMAND_HANDLERS`, `VALUE_FLAGS` derivado, `VERSION`/`HELP` case-insensitive).
- `src/git.mjs` + `src/git-guide.mjs` → façade sobre `src/git/{shell-quote,commit-advisor,pr-advisor}.mjs` + `src/git-graph.mjs` (`isProtectedBranch`, `listTrackedSensitiveFiles`, `detectDefaultShell` unificado, manejo estricto de Rulesets API).
- `src/detect.mjs`: autodetección de stacks **Node**, **Python**, **Go**, **Rust**, **Flutter** (`pubspec.yaml`) y **Android/Gradle** (`build.gradle*` / `settings.gradle*`).
- `src/security-rules.mjs`: SSOT de archivos sensibles (incluye firmas móviles `*.keystore`, `*.jks`, `*.p12`, `*.mobileprovision`, `AuthKey_*.p8` vía `SENSITIVE_NAME_PATTERNS`), 14 `SECRET_RULES` y `POSIX_SECRET_PATTERN` derivado (compartido con `src/ci-template.mjs`, `.gitignore` y `pre-commit`).
- `src/verify.mjs` + `src/verify/{commands,diff-scanner,risk,cache}.mjs` + `src/commands/verify.mjs`: Quality Gate `swf verify` (`manifest.verify` → `AGENTS.md`, `--diff-only` con `NOT_RUN`, escaneo anti falsos positivos de diff, clasificación Tier `0/1/2` leída desde `base-ref` y cache local `<git-dir>/swf-verify-last.json` integrado en `swf release --check`).
- `src/json-store.mjs`: `readJsonState` (`ok`/`missing`/`corrupted`), `readJsonIfExists`, `writeJsonAtomic`.
- `src/semver.mjs`: SemVer 2.0.0 completo (prereleases y `+build`).
- `src/ui.mjs`: helpers ANSI (`renderHeader`, `renderBoxBanner`, `renderSectionDivider`, `renderBadge`, `renderStatusLine`, `renderNextStep`, `detectDefaultShell`, `formatShellCommands`).
- `src/commands/_shared/`: `cli-io.mjs`, `project-files.mjs`, `checks.mjs` (compartido `doctor`/`release`), `global-hooks.mjs` (hooks Gemini/Claude con coincidencia estricta `.skill-workflow/session-start-hook.mjs`).

## 3. LLM Wiki (`src/wiki.mjs`, `src/wiki/`, `src/commands/wiki/`)
- `registry.mjs`: `canonicalizeProjectPath`, `isContainedInside(child, parent)`, `resolveContainedRepoDir` (bloquea `..`/`''`), resolvers por modo y `pruneWikiRegistry`.
- `markdown.mjs`: `stripHtmlComments`, `stripFencedCodeBlocks`, `iterateVisibleMarkdownLines` (fences + comentarios 1/varias líneas).
- `frontmatter.mjs` / `context.mjs`: YAML mínimo y extracto compacto (`<=40` L / `2560` B) con escape XML.
- `lint.mjs`: 7 verificadores cohesivos, caché de `git log`, esquema unificado `{ id, level, file, line, message }` (incluido `wiki-disabled`).
- `src/specs.mjs`: lector de specs (`docs/specs/*.md` o `~/.skill-workflow/wikis/<slug>/specs/*.md` en modo `external`), checklists sin bloques fenced, `swarmReady` y `activeSpec`.
- `src/wiki.mjs` + `src/wiki/review.mjs`: parser determinista de `gotchas.md`, escalera de promoción *Compounding Loop* (`recommendPromotionLevel`) y detección de *escapes* desde `git revert` (`detectGitEscapes`).
- `mutate.mjs` → barrel sobre `lifecycle.mjs` (guarda `manifestState.corrupted`) y `gotchas.mjs` (sin `new RegExp` dinámico).
- `src/commands/wiki.mjs`: dispatcher sobre `src/commands/wiki/{shared,lifecycle,inspect,gotchas}.mjs`.

## 4. Hook `SessionStart` (`src/hooks/session-start-hook.mjs`)
- **0 imports relativos** (copiado suelto a `~/.skill-workflow/`), 6 secciones internas, dual-host (**Antigravity** `injectSteps` / **Claude** `hookSpecificOutput`).
- Paridad con `registry.mjs` (`canonicalizeProjectPath`, `isContainedInside(child, parent)`, `resolveContainedRepoDir`), `writeJsonAtomicSafe` (limpia `.tmp`), `<wiki_index untrusted="true">` y aviso de 1 línea del Spec activo (`SPECS_REPO_DIR`, solo ruta/estado/conteo).
- Registra `active-workspaces.json` (tope 50) y pill `sidecar://skill-workflow/swf_panel/` **solo en Antigravity**.

## 5. Sidecar UI Antigravity (`plugins/antigravity/sidecars/swf_panel/`)
- Instalado vía `swf ui install` / `swf install-global --with-ui` (copia recursiva in-place en `src/commands/ui.mjs`; nunca en `~/.claude`/`~/.agents`).
- `main.mjs`: ensambla los módulos `client/*.js` + `app.js` en un único script IIFE clásico en `GET /app.js` (compatible con `SafeContentFrame`/`blob:` sin `type="module"`), `readJsonBody` (`400`/`413`).
- `server-core.mjs` + `server/{runtime-loader,workspaces,payloads,clipboard}.mjs`: `withWorkspace`, `400` validación vs `403` rama protegida; rutas `v1.8.0` (`GET /api/specs`, `GET /api/verify` solo diff, `POST /api/verify/run` con `confirm: true` y guarda de confianza) y `badges`/`activeSpec`/`verifyStatus` en `/api/state`.
- Cliente modular sin bundler (`client/{state,api,dom}.js` + `client/views/{header,graph,guide,log,doctor,wiki,commands}.js`, IIFE `((swf)=>{...})(swf)`): **0 `innerHTML`/`esc()`**, 2 grupos y 6 subpestañas (`Grafo` con banner Spec activo + chip `Verify`, `Registro` con `Micro-cambios | Specs`, `Auditoría` con `Doctor | Verify | Pre-Release`, `Wiki` con promoción + `Escapes`, `Comandos` con `Flujos / Skills`, y badges en subpestañas).
