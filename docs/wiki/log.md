# Log de Wiki — skill-workflow

> Registro **append-only** de operaciones sobre la wiki (`init`, `bootstrap`, `compile`, `ingest`, `supersede`, `lint`, `resolve`). Los micro-cambios de código van en `docs/registro-cambios.md`.

## [2026-12-28] init | Inicialización de LLM Wiki en modo repo
- Páginas: `index.md`, `architecture.md`, `decisions/README.md`, `gotchas.md`, `log.md`
- Motivo: Dogfooding de memoria persistente propia en `skill-workflow` v1.7.0 (sin añadir `docs/wiki/` a `package.json` `"files"`).

## [2026-12-28] bootstrap | Compilación inicial desde el repositorio v1.7.0
- Páginas: `index.md`, `architecture.md`, `decisions/README.md`, `decisions/001-llm-wiki-replaces-engram.md`, `gotchas.md`
- Motivo: Documentar arquitectura modular (`src/wiki/`, `src/security-rules.mjs`, `src/json-store.mjs`, `src/semver.mjs`, `src/ui.mjs`, `SessionStart` dual-host), ADR-001 (reemplazo de Engram) e invariantes `G-001`/`G-002`.
