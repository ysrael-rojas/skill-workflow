# Log de Wiki — skill-workflow

> Registro **append-only** de operaciones sobre la wiki (`init`, `bootstrap`, `compile`, `ingest`, `supersede`, `lint`, `resolve`). Los micro-cambios de código van en `docs/registro-cambios.md`.

## [2026-12-28] init | Inicialización de LLM Wiki en modo repo
- Páginas: `index.md`, `architecture.md`, `decisions/README.md`, `gotchas.md`, `log.md`
- Motivo: Dogfooding de memoria persistente propia en `skill-workflow` v1.7.0 (sin añadir `docs/wiki/` a `package.json` `"files"`).

## [2026-12-28] bootstrap | Compilación inicial desde el repositorio v1.7.0
- Páginas: `index.md`, `architecture.md`, `decisions/README.md`, `decisions/001-llm-wiki-replaces-engram.md`, `gotchas.md`
- Motivo: Documentar arquitectura modular (`src/wiki/`, `src/security-rules.mjs`, `src/json-store.mjs`, `src/semver.mjs`, `src/ui.mjs`, `SessionStart` dual-host), ADR-001 (reemplazo de Engram) e invariantes `G-001`/`G-002`.

## [2026-12-28] compile | Panel UI MCP App exclusivo de Antigravity (`swf ui`)
- Páginas: `architecture.md`, `log.md`
- Motivo: Documentar el plugin MCP App exclusivo de Antigravity (`plugins/antigravity/`, `ui-src/`, `src/commands/ui.mjs`), helpers puros extraídos en `src/commands/`, navegación agrupada (`Flujo` / `Calidad y Wiki`) y aviso `SessionStart` solo para host Antigravity.

## [2026-12-29] supersede | Migración a Sidecar UI estilo Swarm + Grafo Git (`sidecar://skill-workflow/swf_panel/`)
- Páginas: `architecture.md`, `log.md`
- Motivo: Reemplazar el MCP App v1 por el Sidecar UI nativo de Antigravity con 0 dependencias totales, pill clicable al pie del chat, grafo SVG interactivo (`src/git-graph.mjs`), Guía Git tipo stepper, polling `Live` con `etag` y actualización in-place segura en Windows.

## [2026-12-29] compile | Refactorización Clean Code completa (6 fases)
- Páginas: `architecture.md`, `log.md`
- Motivo: Documentar corrección de 9 Blockers, infraestructura compartida (`src/commands/_shared/`), descomposición modular (`src/cli/`, `src/git/`, `src/commands/wiki/`, `src/wiki/{markdown,lifecycle,gotchas}.mjs`), hook `SessionStart` reorganizado en 6 secciones sin imports relativos, Sidecar UI modularizado en ES modules (`client/*`, `server/*`, 0 `innerHTML`/`esc()`), y esquema unificado de `wiki lint --json` cuando `disabled: true`.

## [2026-12-29] compile | Gotcha [G-003] Firma top-level y paridad de seguridad en session-start-hook.mjs
- Tipo: `gotcha` en `gotchas.md`
- Fuentes: `src/hooks/session-start-hook.mjs`, `src/wiki/registry.mjs`, `test/v160.test.mjs`

## [2026-12-29] compile | Gotcha [G-004] Esquema hooks.json de Antigravity y preservacion de hooks de terceros en Claude
- Tipo: `gotcha` en `gotchas.md`
- Fuentes: `src/commands/_shared/global-hooks.mjs`, `test/cli.test.mjs`, `test/v170.test.mjs`

## [2026-12-29] compile | Gotcha [G-005] Empaquetado sincronizado del Sidecar UI ES modules sin bundler
- Tipo: `gotcha` en `gotchas.md`
- Fuentes: `src/commands/ui.mjs`, `plugins/antigravity/sidecars/swf_panel/main.mjs`, `scripts/check.mjs`

## [2026-12-29] compile | Gotcha [G-006] Sidecar UI de Antigravity debe servir JS clasico (sin script type=module)
- Tipo: `gotcha` en `gotchas.md`
- Fuentes: `plugins/antigravity/sidecars/swf_panel/index.html`, `plugins/antigravity/sidecars/swf_panel/main.mjs`, `plugins/antigravity/sidecars/swf_panel/app.js`

## [2026-12-30] resolve | [G-001] promoted
- Movido de `## Activas` a `## Resueltas / Promovidas`: `session-start-hook.mjs` no debe contener imports relativos
- Nota: Blindado por Checks 10 y 11 de scripts/check.mjs (0 imports relativos y paridad de constantes)

## [2026-12-30] resolve | [G-002] promoted
- Movido de `## Activas` a `## Resueltas / Promovidas`: Paridad y finales de línea LF estrictos en contratos y hooks
- Nota: Blindado por Checks 2, 3, 4 y 13 de scripts/check.mjs (LF, paridad hooks/CONTRACT.md y tokens pre-commit)

## [2026-12-30] resolve | [G-003] promoted
- Movido de `## Activas` a `## Resueltas / Promovidas`: Firma top-level y paridad de seguridad en session-start-hook.mjs
- Nota: Cubierto por test/v160.test.mjs (canonicalizeProjectPath) y test/clean-code-regressions.test.mjs [B-7]

## [2026-12-30] resolve | [G-004] promoted
- Movido de `## Activas` a `## Resueltas / Promovidas`: Esquema hooks.json de Antigravity y preservacion de hooks de terceros en Claude
- Nota: Cubierto por test/cli.test.mjs (hooks.json POSIX) y test/v170.test.mjs (B4 Claude settings.json)

## [2026-12-30] resolve | [G-005] resolved
- Movido de `## Activas` a `## Resueltas / Promovidas`: Empaquetado sincronizado del Sidecar UI ES modules sin bundler
- Nota: Superado por bundle IIFE clásico (G-006); paridad de CLIENT_BUNDLE_FILES cubierta por test/ui-plugin.test.mjs

## [2026-12-30] resolve | [G-006] promoted
- Movido de `## Activas` a `## Resueltas / Promovidas`: Sidecar UI de Antigravity debe servir JS clasico (sin script type=module)
- Nota: Cubierto por test/ui-plugin.test.mjs (sin type=module, bundle IIFE clásico y paridad CLIENT_BUNDLE_FILES)

## [2026-12-30] compile | Fase 1 v1.8.0: SSOT skills, Capa A 1P/2P, docs/specs y soporte mobile
- Páginas: `architecture.md`, `log.md`
- Motivo: Documentar `CORE_SKILLS`/`OPTIONAL_SKILLS` en `src/constants.mjs`, triage en 4 carriles (0/1/2 puertas) y autoría Git humana en `CONTRACT.md`, las 3 nuevas skills (`spec-and-slice`, `debug`, `security-audit`), `docs/specs/` fuera de `docs/wiki/`, firmas móviles en `security-rules.mjs`/`pre-commit`/`.gitignore`/CI y autodetección Flutter/Android en `detect.mjs`.

## [2026-12-30] compile | Fase 2 v1.8.0: Quality Gate mecánico swf verify
- Páginas: `architecture.md`, `log.md`
- Motivo: Documentar `src/verify/{commands,diff-scanner,risk,cache}.mjs`, barrel `src/verify.mjs`, comando CLI `swf verify` (estados `OK`/`FAIL`/`SKIP`/`NOT_RUN`, diff scanner anti falsos positivos, riesgo Tier `0/1/2` leído desde rama base y cache `.git/swf-verify-last.json`) e integración en `swf release --check`.

## [2026-12-30] compile | Fase 3 v1.8.0: Compounding Loop, Escapes, lector de Specs y aviso en SessionStart
- Páginas: `architecture.md`, `log.md`
- Motivo: Documentar `src/specs.mjs` (repo y external), `recommendPromotionLevel` + `detectGitEscapes` en `src/wiki/review.mjs`, aviso autocontenido de 1 línea del Spec activo en `src/hooks/session-start-hook.mjs` y paridad `SPECS_REPO_DIR` en `scripts/check.mjs`.

## [2026-12-30] compile | Fase 4 y release v1.8.0: Sidecar UI completo y bump de versión
- Páginas: `index.md`, `architecture.md`, `log.md`
- Motivo: Documentar rutas `/api/specs`, `/api/verify`, `/api/verify/run` (con guarda `confirm: true`), badges en subpestañas, banner Spec activo + chip `Verify` en `Grafo`, `Registro` (`Micro-cambios | Specs`), `Auditoría` (`Doctor | Verify | Pre-Release`), `Escapes` en `Wiki`, `Flujos / Skills` en `Comandos` y bump final a `v1.8.0`.
