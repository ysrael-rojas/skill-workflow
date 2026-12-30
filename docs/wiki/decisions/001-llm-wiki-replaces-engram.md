---
title: "ADR-001: Reemplazar Engram por LLM Wiki como memoria persistente"
status: active
updated: 2026-12-30
sources:
  - CONTRACT.md
  - AGENTS.md
  - skills/llm-wiki/SKILL.md
---
# ADR-001: Reemplazar Engram por LLM Wiki como memoria persistente

## Contexto
Antes de `v1.7.0`, `CONTRACT.md`, `AGENTS.md`, `templates/AGENTS.md.tmpl`, `WIKI_AGENTS_BLOCK` y `skills/llm-wiki/` mantenían referencias a Engram junto con el nuevo módulo LLM Wiki. Mantener dos sistemas generaba duplicación de hechos estructurales, ambigüedad sobre dónde registrar decisiones/gotchas y dependencia de una herramienta externa fuera del repositorio.

## Decisión
1. **Eliminar todas las referencias activas a Engram** en contratos, plantillas, `WIKI_AGENTS_BLOCK` y la skill `llm-wiki` (preservando intacto el registro histórico pasado en `docs/registro-cambios.md`).
2. **Adoptar LLM Wiki como única memoria persistente de proyecto** (`docs/wiki/` en modo `repo` o `~/.skill-workflow/wikis/<slug>/` en modo `external`), con `docs/registro-cambios.md` reservado exclusivamente para micro-cambios.
3. **Ubicación de preferencias personales globales:** las preferencias cross-proyecto del usuario residen en `~/.gemini/config/AGENTS.md` fuera del bloque marcado `<!-- skill-workflow:start/end -->` (preservado por `swf install-global`).
4. **Aplicar dogfooding en este repo:** mantener `docs/wiki/` en modo `repo` sin añadirla a `"files"` en `package.json`.
5. **Garantizar no-regresión:** añadir el Check 11 en `scripts/check.mjs` para impedir que vuelvan a introducirse menciones activas a Engram en Capa A, plantillas o `llm-wiki`.

## Consecuencias
- **Positivas:** cero dependencias externas de memoria, trazabilidad versionada en Git, búsqueda rápida (`swf wiki search`) y captura/cierre estructurado (`swf wiki add`/`resolve`).
- **Trade-offs:** proyectos creados antes de `v1.7.0` conservan su bloque previo de `AGENTS.md` hasta ejecutar `swf wiki on` o editarlo manualmente; la copia global se actualiza al correr `swf install-global --with-wiki`.
- **Descartado:** mantener coexistencia documental con Engram o mezclar micro-cambios dentro de `docs/wiki/log.md`.
