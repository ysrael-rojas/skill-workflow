# Plan de mejoras propuestas — `skill-workflow` (v1.3.0+)

> **Estado:** Guardado para retomar en Antigravity Desktop. Pendiente de selección de alcance y confirmación explícita del usuario antes de modificar código.

## Contexto y estado actual

- **Versión actual:** `v1.2.1`
- **Rama activa:** `dev` (sincronizada con `origin/dev`)
- **Pruebas:** `npm test` — **14 passed**, **0 failed**, **2 skipped** (pruebas en vivo de hooks `pre-commit`/`pre-push`, saltadas en sandbox Windows por `sh.exe` y ejecutadas en CI Ubuntu/Windows).
- **Base técnica:** cero dependencias externas de `npm`, arquitectura en 2 capas (`Capa A` universal vs `Capa B` por proyecto), CLI con alias `swf` y guía `swf guide`.

---

## Prioridad 1 — Hacer la lista de comandos realmente accesible

Hoy la tabla de comandos en `README.md` está en la **Sección 9** (línea 191), `swf --help` mezcla 19 opciones de todos los comandos en una sola lista plana (`bin/cli.mjs`), y `docs/guia-comandos.md` no está incluida en `"files"` de `package.json`.

1. **Bloque de *Comandos rápidos* al inicio de `README.md`:**
   - Colocar un resumen compacto justo debajo de la introducción (antes de la teoría).
   - Incluir los comandos más usados (`install-global`, `init`, `guide`, `doctor`, `update`, `check-update`).
   - Enlace directo y visible a `docs/guia-comandos.md`.
2. **Nuevo comando `swf commands` (alias: `swf list`, `swf cheat`):**
   - Referencia rápida en terminal **agrupada por escenario**: Instalación, Proyecto, Día a día Git/PR, Diagnóstico y Actualización.
   - Reutilizar la paleta ANSI de `src/colors.mjs`.
   - Soportar salida estructurada `--json`.
3. **Ayuda específica por comando (`swf <cmd> --help` y `swf help <cmd>`):**
   - Actualmente `swf guide --help` o `swf init --help` imprimen la ayuda global en `bin/cli.mjs`.
   - Separar la ayuda contextual por comando y dejar `swf --help` más limpio.
4. **Empaquetar la guía y exponer comandos en proyectos inicializados:**
   - Añadir `"docs/guia-comandos.md"` a `"files"` en `package.json` para que viaje en instalaciones vía `npm`/`npx`.
   - Agregar un bloque corto de *"Comandos frecuentes (`swf`)"* en `templates/AGENTS.md.tmpl`.

---

## Prioridad 2 — Mejoras funcionales del CLI para el día a día

1. **Validación de flags desconocidos por comando (`bin/cli.mjs`):**
   - Hoy los typos (ej. `swf init --with-githb`) se ignoran en silencio.
   - Validar flags permitidos por comando y devolver error claro con sugerencia (*"¿Quisiste decir `--with-github`?"*).
2. **Nuevo comando `swf log` para micro-cambios:**
   - Registrar filas en `docs/registro-cambios.md` vía CLI (ej. `swf log --asked "..." --done "..."`).
   - Autodetectar fecha, rama actual y archivos tocados en Git.
3. **Verificación pre-release (`swf release --check` o `swf doctor --release`):**
   - Automatizar el checklist de `skills/skill-workflow/references/release-checklist.md`: rama `dev`, working tree limpio, tests en verde y versiones sincronizadas antes de abrir PR a `main`.
4. **Comando `swf uninstall-global`:**
   - Revertir limpiamente el bloque marcado en `~/.gemini/config/AGENTS.md`, la entrada del hook en `~/.gemini/config/hooks.json`, los archivos de `~/.skill-workflow/` y las skills globales.
5. **Sugerencias accionables en `src/commands/doctor.mjs`:**
   - Cuando existan `WARN` o `FAIL`, mostrar al final un bloque *"Comandos recomendados para corregir avisos"* copiables con el tema de colores.

---

## Prioridad 3 — Calidad, mantenimiento y presentación del repo

1. **Tests dinámicos de sincronización de versiones y contratos (`test/cli.test.mjs`):**
   - Eliminar la versión hardcodeada `'1.2.1'`.
   - Verificar automáticamente que `package.json`, `skills/skill-workflow/SKILL.md` (`metadata.version`), `CONTRACT.md`, `skills/skill-workflow/references/contract.md` y `.agents/rules/contract.md` estén sincronizados.
2. **Script `npm run check` sin dependencias externas:**
   - Ejecutar `node --check` sobre todos los `.mjs`.
   - Verificar finales de línea LF en `.githooks/` y consistencia de plantillas.
   - Integrar `npm run check` en `.github/workflows/ci.yml`.
3. **Normalizar finales de línea en `.gitattributes`:**
   - Definir `eol=lf` para código y Markdown para evitar diffs innecesarios entre Windows y Linux (actualmente hay mezcla entre CRLF y LF).
4. **Crear `CHANGELOG.md` y añadir badges en `README.md`:**
   - `CHANGELOG.md` para ver de un vistazo qué cambió entre `v1.0.0`, `v1.1.0`, `v1.2.0`, `v1.2.1`, etc.
   - Badges en la cabecera de `README.md` (CI, versión, `Node >=18`, Zero-deps, MIT).

---

## Propuesta recomendada de primer entregable (`v1.3.0`)

1. **Prioridad 1 completa:** bloque de comandos rápidos en `README.md` + `swf commands` (`list`/`cheat`) con colores y `--json` + ayuda por comando (`swf <cmd> --help` / `swf help <cmd>`) + `"docs/guia-comandos.md"` en `package.json` + bloque de comandos frecuentes en `templates/AGENTS.md.tmpl`.
2. **Calidad base:** validación de flags desconocidos en el CLI + `CHANGELOG.md` + tests dinámicos de sincronización de versiones/contratos.

---

## Cómo retomar en Antigravity Desktop

1. Revisar este archivo: `docs/plan-mejoras-v1.3.0.md`.
2. Confirmar qué ítems entran en `v1.3.0` (por ejemplo: *"Implementa el paquete recomendado de v1.3.0"* o ajustar la selección).
3. Antes de editar código, el agente debe confirmar la rama `dev`, presentar el plan definitivo de archivos a tocar y esperar confirmación explícita según el contrato (`skill-workflow`).
