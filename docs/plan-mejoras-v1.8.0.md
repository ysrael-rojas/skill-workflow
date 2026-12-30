# Plan de mejoras propuestas — `skill-workflow` (v1.8.0)

> **Estado:** Diseño cerrado pre-implementación (`v1.8.0`). Pendiente de confirmación explícita del usuario para iniciar Fase 1 (o congelar tras 2–3 tareas reales en `v1.7.0`).

## Contexto y estado actual

- **Versión base:** `v1.7.0` en `dev`/`main` (tras refactor Clean Code de 6 fases en PR #11 y fix del bundle IIFE del Sidecar UI en PR #12, `74d7dce`).
- **Verificación base:** `npm run check` **14/14 `[OK]`** (85 archivos `.mjs`/`.js`), `npm test` **81/81 en verde** (incluye test de paridad `CLIENT_BUNDLE_FILES`), `0` dependencias externas (`dependencies` / `devDependencies`).
- **Memoria persistente:** LLM Wiki en modo `repo` aprobada localmente (`trusted: true`, `architecture.md` condensado, gotchas `G-001`..`G-006` cerrados/promovidos en `docs/wiki/gotchas.md`, `0` incidencias en `swf wiki lint`).
- **Calidad transversal:** regla global `always_on` de Clean Code en `~/.gemini/config/AGENTS.md` + skills globales (`clean-code-review`, `judgment-day`, `chained-pr`, `work-unit-commits`, `context7-mcp`).

## Criterio de entrada

- Validar en 2–3 tareas reales si `v1.7.0` muestra fricción (registrando con `swf wiki add --type friction ...`), **o** iniciar directamente la Fase 1 bajo confirmación explícita del usuario.

---

## Decisiones de arquitectura cerradas (pre-implementación)

1. **Persistencia de Specs/Planes fuera de `docs/wiki/`:**
   - Modo `repo`: guardar en `docs/specs/YYYY-MM-DD-<slug>.md`.
   - Modo `external` (repos de terceros/clientes): guardar en `~/.skill-workflow/wikis/<slug>/specs/` para no ensuciar el repositorio ajeno.
   - Frontmatter ligero: `status: draft | approved | in-progress | done`, `gates: 1 | 2`, `tier: 0 | 1 | 2`.
   - Motivo: no romper el presupuesto de `docs/wiki/index.md` (`<= 40` líneas / `2.5 KB`) ni disparar `orphan-page` en `swf wiki lint`.

2. **Matriz de Triage y Puertas en Capa A (`CONTRACT.md`):**

   | Carril | Cuándo aplica | Artefacto / Registro | Confirmaciones previas |
   | --- | --- | --- | --- |
   | **Solo lectura** | Preguntas, auditorías, revisiones | Ninguno (0 archivos tocados) | 0 |
   | **Micro-cambio** | 1–2 archivos sin impacto en BD, contratos, auth, deps o CI | `docs/registro-cambios.md` | 0 (edita en `dev` y verifica) |
   | **Mediano / estándar** | 3+ archivos o lógica acotada sin decisiones irreversibles | `docs/specs/YYYY-MM-DD-<slug>.md` (Spec + tareas juntos) | **1 puerta** antes de editar |
   | **Grande / arquitectónico** | Software nuevo, módulo nuevo, BD/auth/contratos o decisiones acopladas | `docs/specs/YYYY-MM-DD-<slug>.md` + compilación final a `docs/wiki/` | **2 puertas** (1º Spec WHAT/WHY `status: approved`; 2º desdoble en tareas/*slices*) |

3. **SSOT del catálogo de skills en `src/constants.mjs`:**
   - Declarar `CORE_SKILLS = ['skill-workflow', 'spec-and-slice', 'debug', 'security-audit']` y `OPTIONAL_SKILLS = ['llm-wiki']`.
   - Consumido por `install-global`, `uninstall-global`, `src/commands/_shared/global-hooks.mjs`, `swf doctor` y `scripts/check.mjs` para evitar listas hardcodeadas desincronizadas.

4. **Seguridad (anti-RCE) y honestidad en `swf verify`:**
   - Separar `--diff-only` (100% seguro, solo lectura de `git diff`) de la ejecución de comandos (`lint`, `typecheck`, `test`, `build`).
   - Exigir trust/confirmación local al ejecutar comandos desde el Sidecar UI; **nunca** ejecutar comandos dentro del polling de `2.5s`.
   - Soportar configuración estructurada opcional `"verify"` en `.agents/skill-workflow.json` (con fallback a `AGENTS.md`), timeout por comando y estado explícito **`NOT RUN`** / **`SKIP`** (nunca reportar `OK` si no corrió).

5. **Anti falsos positivos en el diff scanner:**
   - Inspeccionar únicamente **líneas añadidas (`+`)**.
   - Detección de `.skip`, `.only`, `xit`, `xdescribe` restringida a archivos de test (`*.test.*`, `*.spec.*`, `test/**`, `__tests__/**`).
   - Separar severidad: **`FAIL` (bloqueante)** = comando fallido o secreto detectado (reutilizando `src/security-rules.mjs`) vs **`WARN` (informativo)** = `.skip`/`.only`, `catch {}` vacío, diff `> 400` líneas (sugiere `chained-pr`) o `> 2` archivos en micro-cambio.

---

## Bloques funcionales

### Bloque A — Quality Gate mecánico `swf verify` (Prioridad 1)
- Ejecución declarativa con evidencia posterior a la última edición y regla **`NOT RUN` ≠ `passed`**.
- Análisis de diff según las decisiones 4 y 5.
- Clasificación opcional de riesgo por diff (**tiers `0 / 1 / 2`**) según rutas y líneas sensibles (BD, auth, CI, secretos, contratos), **leyendo siempre la política desde la rama base (`dev`/`main`)** para evitar auto-relajación en la rama saliente.
- **Evidencia ligada al hash del diff (`.git/swf-verify-last.json`):** guarda localmente (fuera del árbol versionado) el veredicto y la huella del diff actual para que `Grafo`, `Auditoría › Verify` y `swf release --check` muestren `Verify OK` y vuelvan automáticamente a `NOT RUN` en cuanto cambie cualquier línea.
- Salida dual: resumen legible en terminal + `--json` para agentes, CI y Sidecar UI.

### Bloque B — Skills compactas nuevas (máx. 5 en total) y mejoras absorbidas (Prioridad 2)
- **`spec-and-slice`:**
  - Spec de 1 página (5 bloques: *Objetivo*, *Contratos I/O*, *Casos borde*, *No-objetivos*, *Criterios testeables*) persistido en `docs/specs/` (o ruta externa).
  - Anti-validación en la primera frase (resumen en 1 oración + objeción más fuerte), 4 preguntas verificables, micro-check opcional `decision-challenge` (`proceed / hold / stop`) ante cambios irreversibles y lectura de versiones reales en lockfiles.
  - Flujo de **1 puerta** (mediano) o **2 puertas** (grande) alineado con Capa A.
  - Oráculo verificable por capa (schemas/tipos en fronteras, *vertical slices* + TDD en lógica/CLI/API, verificación visual real en UI), cruce con `docs/wiki/` y plantilla de brief para `/swarm` (`0 Blockers` con `clean-code-review`).
- **`debug`:** *reproducir → aislar → confirmar causa raíz → test que falla → fix mínimo → test en verde*, conectado al *Compounding Loop* de `docs/wiki/`.
- **`security-audit`:** auditoría bajo demanda en solo lectura (código, OWASP, auth/permisos, secretos, dependencias, CI), evidencia `archivo:línea` y trato del repo auditado como datos no confiables (sin generadores HTML ni `01-TOOLS/`).
- **Absorbido en lo existente (sin crear skills nuevas):**
  - Recon *breadth-first* (entry points, flujo, side-effects ocultos, hotspots) dentro de `bootstrap` en `skills/llm-wiki/SKILL.md` directo a `docs/wiki/architecture.md`.
  - Regla de autoría Git siempre humana (sin `Co-Authored-By` de IA ni pies de herramienta) en `CONTRACT.md` y `swf guide`.
  - Interoperabilidad opcional con OKF v0.2: evaluar añadir solo `type:` liviano en plantillas de wiki si aporta valor, manteniendo `git log` para *staleness*.
  - **Soporte Mobile de serie (`security-rules.mjs`, `.githooks/pre-commit`, `.gitignore` y `detect.mjs`):** proteger archivos de firma móvil (`*.keystore`, `*.jks`, `*.p12`, `*.mobileprovision`, `AuthKey_*.p8`) y añadir autodetección ligera de **Flutter** (`pubspec.yaml`) y **Android/Gradle** (`build.gradle` / `build.gradle.kts`).

### Bloque C — *Compounding Loop* y lectura de `docs/specs/` (Prioridad 3)
- **Promoción guiada en `swf wiki review`:** `1. Test de regresión` → `2. Check estático / linter` → `3. Nota en docs/wiki/gotchas.md`.
- **Seguimiento de *escapes*:** detectar commits `git revert` recientes para convertirlos en casos de regresión o entradas de revisión.
- **Utilidades de lectura/estado de `docs/specs/`:** parsear frontmatter y checklist de tareas (`done/total`) para CLI y Sidecar UI.
- **Aviso de 1 línea del Spec activo en `SessionStart` (`src/hooks/session-start-hook.mjs`):** si existe un spec en `approved` o `in-progress`, inyectar 1 línea (`Spec activo: <ruta> (<status>, X/Y tareas)`) para continuidad inmediata entre chats, cambios de modelo o compactaciones (manteniendo 0 imports relativos en el hook).

---

## Integración en el Panel Lateral (`Sidecar UI`)

Mantiene **2 grupos y 6 subpestañas** (mismo bundle IIFE y `0` dependencias, protegido por el test `CLIENT_BUNDLE_FILES`):

```text
[ Flujo ]                                 [ Calidad y Wiki ]
 ├─ Grafo       ← chip T0/T1/T2 + Verify   ├─ Auditoría  ← [ Doctor | Verify | Pre-Release ]
 ├─ Guía Git                               ├─ Wiki       ← promoción + tarjeta Escapes
 └─ Registro    ← [ Micro-cambios | Specs] └─ Comandos   ← bloque "Flujos / Skills" (1 clic)
```

- **`Flujo › Grafo`:** banner compacto de 1 línea cuando exista un spec en `approved`/`in-progress` (`Spec: <slug> · 2P · Tier 2 · 4/6 [Abrir] [Copiar /swarm]`; oculto si no hay spec activo) + chip de carril/Tier (`T0`/`T1`/`T2`) y estado de `Verify` sobre el nodo `Working Tree`.
- **`Flujo › Registro`** *(antes `Micro-log`)*: segmentado **`Micro-cambios` | `Specs / Planes`** (tabla de `docs/registro-cambios.md` + lista de `docs/specs/*.md` con `status`, puertas `1P`/`2P`, Tier, progreso de checklist, botón abrir y **`Copiar /swarm`** cuando el spec esté `approved` con `>= 2` slices paralelizables). Refrescar `onPollState` tras guardar un micro-cambio en `log.js`.
- **`Calidad y Wiki › Auditoría`:** segmentado **`Doctor` | `Verify` | `Pre-Release`** (Tier, *Scope & Diff Budget* con componente `meter`, checks con `NOT RUN`, botón `Ejecutar Verify` bajo demanda).
- **`Calidad y Wiki › Wiki`:** escalera de promoción en gotchas abiertos + tarjeta condicional **`Escapes recientes`** (`git revert`).
- **`Calidad y Wiki › Comandos`:** bloque superior **`Flujos / Skills`** con botones de 1 clic (`Copiar prompt`) para `spec-and-slice`, `debug` y `security-audit`.
- **Badges discretos en subpestañas** (reutilizando `buildStatePayload`, sin polling extra): punto en `Auditoría` (`hooks OFF`, `.env` sin proteger o último `Verify` fallido), contador en `Wiki` (gotchas `open` o `Escapes`) y contador en `Registro` (specs activos).

---

## Hoja de ruta en 4 fases (PRs independientes sobre `dev`)

1. **Fase 1 — Contrato, Catálogo de Skills, `docs/specs/` y soporte Mobile:** SSOT de skills en `src/constants.mjs`, Capa A (`CONTRACT.md` + copias sincronizadas: triage, 1P/2P, autoría humana), 3 skills nuevas (`spec-and-slice`, `debug`, `security-audit`), mejora `bootstrap` en `llm-wiki`, convención `docs/specs/`, soporte mobile (firmas en `security-rules.mjs`/`.githooks/pre-commit`/`.gitignore` + Flutter/Android en `detect.mjs`), ajustes en `install-global`/`uninstall-global`/`global-hooks`/`doctor`/`scripts/check.mjs` + tests.
2. **Fase 2 — Quality Gate `swf verify`:** comando CLI + `--diff-only` + config opcional `"verify"` + timeout + `NOT RUN` + diff scanner anti falsos positivos + Tier desde rama base + cache `.git/swf-verify-last.json` ligado al hash del diff + `--json` + tests.
3. **Fase 3 — *Compounding Loop*, *Escapes*, lector de Specs y `SessionStart`:** promoción guiada en `swf wiki review`, detección de `git revert`, módulo lector de `docs/specs/` (repo y externo), aviso de 1 línea del Spec activo en `session-start-hook.mjs` + tests.
4. **Fase 4 — Sidecar UI `v1.8.0`:** banner Spec activo y chip Tier/Verify en `Grafo`, `Registro (Micro-cambios | Specs)` con botón `Copiar /swarm` y refresh `onPollState` en `log.js`, `Auditoría › Verify` (endpoint bajo demanda con trust), tarjeta `Escapes` en `Wiki`, bloque `Flujos / Skills` en `Comandos`, badges en subpestañas + tests.

---

## Fuera de alcance explícito (anti-bloat)

- **No** añadir catálogo masivo de skills por stack, negocio, marketing o gamedev.
- **No** implementar auto-updates silenciosos ni commits automáticos de ramas de intercambio (`rsc/knowledge`).
- **No** añadir servidores externos ni bases de datos (tipo `rsc-brain`) ni dependencias npm.
- **No** duplicar skills/capacidades ya cubiertas por el entorno (`clean-code-review`, `judgment-day`, `/swarm`, `/compact`, subagentes).
- **No** forzar conformidad estricta con OKF v0.2 completa (`Attested Computation`, `usage_count`, YAML anidado complejo).

## Riesgos y mitigaciones

- **Inflación de contexto ("meta-harness infinito"):** priorizar checks mecánicos sobre instrucciones extensas; mantener cada skill concisa y bajo demanda.
- **Compatibilidad y portabilidad:** `0` dependencias en `package.json`, Node `>= 18` ESM, Windows/Linux.
- **Cambios en Capa A:** sincronizar siempre las 3 copias de `CONTRACT.md` verificadas por `npm run check`.

## Comandos de verificación al retomar

```powershell
npm run check
npm test
node bin/cli.mjs wiki lint
node bin/cli.mjs doctor --no-color
```
