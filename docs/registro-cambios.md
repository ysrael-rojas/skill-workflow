# Registro de cambios menores

Log auditable de micro-cambios ejecutados en `dev` bajo el **Contrato Universal de Desarrollo (`skill-workflow`)**.

> Nota: usa la rama o referencia legible (ej. `dev` o `feat/copy-login`). No intentes incluir el hash del commit actual dentro del mismo commit.

| Fecha | Rama / Referencia | Qué se pidió implementar | Qué se hizo realmente | Archivos modificados |
| --- | --- | --- | --- | --- |
| YYYY-MM-DD HH:mm | `dev` | `<solicitud original>` | `<cambio aplicado y verificación>` | `<ruta/archivo>` |
| 2026-12-19 12:39 | `dev` | Guardar plan de mejoras propuestas para retomar en Antigravity Desktop | Creación de `docs/plan-mejoras-v1.3.0.md` y guardado en memoria Engram sin modificar código | `docs/plan-mejoras-v1.3.0.md` |
| 2026-12-28 17:03 | `dev` | Actualizar AGENTS.md para trabajar con LLM Wiki en lugar de Engram | Actualizado AGENTS.md quitando Engram y documentando LLM Wiki y swf wiki; verificado con npm run check | `AGENTS.md` |
| 2026-12-29 07:23 | `dev` | Guardar mejoras futuras de v1.8.0 (swf verify, spec-and-slice, compounding loop) como pendiente | Creado docs/plan-mejoras-v1.8.0.md siguiendo la convencion del repo; verificado con npm run check y wiki lint | `docs/plan-mejoras-v1.8.0.md` |
| 2026-12-29 07:33 | `dev` | Corregir fallo CI stale-source en decisions/001-llm-wiki-replaces-engram.md | Actualizado updated: 2026-12-29 en ADR-001 tras cambio en AGENTS.md; verificado con npm run check, wiki lint y test/v170.test.mjs | `docs/wiki/decisions/001-llm-wiki-replaces-engram.md` |
| 2026-12-30 07:53 | `dev` | Revisar gotchas de la wiki y añadir test de paridad CLIENT_BUNDLE_FILES | Añadido test de paridad de CLIENT_BUNDLE_FILES en test/ui-plugin.test.mjs y promovidos/resueltos G-001..G-006 en docs/wiki/gotchas.md; verificado con npm run check, npm test y swf wiki lint/review | `test/ui-plugin.test.mjs` |
| 2026-12-30 16:45 | `dev` | Actualizar docs/plan-mejoras-v1.8.0.md con aprendizajes de rsc-harness y OKF | Actualizado docs/plan-mejoras-v1.8.0.md incorporando mejoras a swf verify, 3 skills compactas (spec-and-slice, debug, security-audit), mejoras absorbidas, compounding loop con escapes y lista de exclusiones; verificado con npm run check y swf wiki lint | `docs/plan-mejoras-v1.8.0.md` |
| 2026-12-30 17:13 | `dev` | Actualizar docs/plan-mejoras-v1.8.0.md con auditoría arquitectónica, docs/specs, 1/2 puertas, Sidecar UI y plan en 4 fases | Actualizado docs/plan-mejoras-v1.8.0.md con decisiones cerradas de arquitectura (docs/specs fuera de wiki, SSOT skills, seguridad verify, anti falsos positivos), diseño del Sidecar UI y roadmap en 4 fases; verificado con npm run check y swf wiki lint | `docs/plan-mejoras-v1.8.0.md` |
| 2026-12-30 17:28 | `dev` | Sumar las 6 mejoras de Sidecar UI, SessionStart, cache de verify y soporte mobile a docs/plan-mejoras-v1.8.0.md | Actualizado docs/plan-mejoras-v1.8.0.md con banner Spec activo, badges en subtabs, botón Copiar /swarm, aviso de Spec en SessionStart, cache .git/swf-verify-last.json y soporte mobile en security-rules/detect; verificado con npm run check y swf wiki lint | `docs/plan-mejoras-v1.8.0.md` |
