# Plan de mejoras propuestas — `skill-workflow` (v1.8.0)

> **Estado:** Guardado para futura implementación (`v1.8.0`). Pendiente de validación en campo (2–3 tareas reales usando `v1.7.0` + Clean Code global + LLM Wiki `trusted: true`) y de confirmación explícita del usuario antes de modificar código.

## Contexto y estado actual

- **Versión base:** `v1.7.0` en `dev` (tras el refactor Clean Code de 6 fases, commit `972d887` / PR #11).
- **Verificación base:** `npm run check` **14/14 `[OK]`** (85 archivos `.mjs`/`.js`), `npm test` **80/80 en verde**, `0` dependencias externas (`dependencies` / `devDependencies`).
- **Memoria persistente:** LLM Wiki en modo `repo` aprobada localmente (`trusted: true`, `G-001`..`G-005`, `architecture.md` condensado a `4.2 KB` / 40 líneas); servidor MCP `engram` desactivado en `~/.gemini/config/mcp_config.json`.
- **Calidad transversal:** regla global `always_on` de Clean Code en `~/.gemini/config/AGENTS.md` + skill `clean-code-review` en `~/.gemini/config/skills/clean-code-review/`.

## Criterio de entrada (antes de implementar)

1. Congelar `skill-workflow` en `v1.7.0` y probar el flujo actual en **2–3 tareas reales** (idealmente incluyendo un repo con BD, API o frontend).
2. Registrar fricciones reales con:
   ```powershell
   swf wiki add --type friction --title "..." --detail "..."
   ```
3. Implementar únicamente los bloques que resuelvan dolor observado, evitando sobre-ingeniería e inflación de contexto.

---

## Bloque A — Quality Gate mecánico `swf verify` (Prioridad 1)

Objetivo: sustituir guardarraíles blandos (recordatorios en Markdown) por verificaciones deterministas agnósticas al stack con **0 dependencias**.

- **Ejecución declarativa:** leer y ejecutar los comandos definidos en `AGENTS.md` (`lint`, `typecheck`, `test`, `build`) exigiendo evidencia real posterior a la última edición.
- **Análisis automático del `git diff`:**
  - **Anti-trampa en tests:** detectar nuevos `.skip`, `.only`, `xit`, `xdescribe` o debilitamiento de pruebas/aserciones sin justificación explícita.
  - **Señales de calidad / Clean Code:** alertar sobre `catch {}` vacíos, funciones o archivos fuera de presupuesto configurable y patrones de secretos.
  - **Guardia de alcance (*Scope & Diff Budget*):** advertir si un micro-cambio supera 2 archivos o si una rama/PR supera ~400 líneas (sugiriendo `chained-pr`).
- **Salida dual:** resumen legible en terminal + `--json` para agentes, CI y Sidecar UI.

---

## Bloque B — Skill compacta `spec-and-slice` (Prioridad 2)

Objetivo: cerrar el vacío entre planificación y codificación combinando **SDD ligero** con ejecución por *vertical slices* (patrones destilados de Matt Pocock, sin duplicar el ecosistema existente).

- **Spec verificable de 1 página (5 bloques):** *Objetivo*, *Contratos I/O*, *Casos borde*, *No-objetivos* y *Criterios de aceptación testeables*.
- **Oráculo verificable por capa (en vez de TDD dogmático):**
  - Fronteras y datos → tipos estrictos y validación en runtime (schemas).
  - Lógica de negocio, CLI y APIs → *vertical slices* con TDD (`Red → Green → Refactor` sobre la interfaz pública).
  - UI → verificación visual / navegador real en lugar de tests unitarios frágiles de DOM.
- **Integración nativa con `docs/wiki/`:** entrevista breve cruzando `decisions/` y `gotchas.md` (equivalente a `grill-with-docs` sin crear `CONTEXT.md` paralelos).
- **Plantilla de brief para `/swarm`:** propiedad exclusiva de archivos, criterios de aceptación del Spec, gotchas aplicables, cumplimiento de Clean Code y worker revisor independiente (`clean-code-review`) aprobando solo con `0 Blockers`.

---

## Bloque C — *Compounding Loop* y Triage en 3 carriles (Prioridad 3)

Objetivo: que cada error o fricción mejore el harness de forma permanente en lugar de repetir instrucciones.

- **Promoción guiada en `swf wiki review`:** al detectar gotchas repetidos, sugerir promoverlos al nivel más alto posible:
  1. **Test de regresión** (prioridad máxima).
  2. **Check estático / regla de linter** (invariantes estructurales).
  3. **Nota en `docs/wiki/gotchas.md`** (solo si no es automatizable).
- **Triage en 3 carriles en Capa A (`CONTRACT.md`):** evaluar dividir el flujo actual en *Micro* / *Estándar* / *Arquitectónico* solo si el uso en proyectos reales confirma que los 2 carriles actuales se quedan cortos.

---

## Riesgos y mitigaciones

- **Inflación de contexto ("meta-harness infinito"):** priorizar checks mecánicos sobre nuevas instrucciones extensas; mantener cada skill concisa y bajo demanda.
- **Compatibilidad y portabilidad:** mantener `0` dependencias en `package.json`, Node `>= 18` ESM y funcionamiento idéntico en Windows/Linux.
- **Cambios en Capa A:** cualquier ajuste futuro a `CONTRACT.md` requiere sincronizar las 3 copias verificadas por `npm run check`.

## Comandos de verificación al retomar

```powershell
npm run check
npm test
node bin/cli.mjs wiki lint
node bin/cli.mjs doctor --no-color
```
