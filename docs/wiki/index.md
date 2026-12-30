---
status: active
updated: 2026-12-29
---
# Wiki — skill-workflow

> Fuentes crudas (`raw`): código fuente e historial Git. Mantener este índice en `<= 40` líneas / `2.5 KB`.

## Mapa
- [architecture.md](architecture.md) — Arquitectura Capa A/B, CLI, `src/wiki/`, seguridad, UI y `SessionStart` dual-host
- [decisions/README.md](decisions/README.md) — Índice de decisiones técnicas (ADRs)
- [gotchas.md](gotchas.md) — Invariantes técnicas, trampas recurrentes y fricciones Nivel 1
- [log.md](log.md) — Registro cronológico de mutaciones y lints de la wiki

## Resumen rápido
- **Contrato universal (v1.8.0):** Node `>= 18` ESM, cero dependencias externas, binarios `skill-workflow` y `swf`.
- **Memoria:** LLM Wiki en `docs/wiki/` (modo `repo`); micro-cambios exclusivamente en `docs/registro-cambios.md`.
- **Preferencias personales:** `~/.gemini/config/AGENTS.md` fuera del bloque `skill-workflow:start/end`.
