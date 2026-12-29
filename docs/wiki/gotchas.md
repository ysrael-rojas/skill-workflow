# Gotchas, Contradicciones y Fricciones — skill-workflow

<!-- Parseable por `swf wiki review`. Tipo: gotcha|contradiction|friction · Estado: open|resolved|promoted -->

> Registro estructurado de trampas técnicas recurrentes, contradicciones entre documentación y código, y fricciones de flujo (Nivel 1).

## Activas

### [G-001] `session-start-hook.mjs` no debe contener imports relativos
- **Tipo:** gotcha
- **Estado:** promoted
- **Fecha:** 2026-12-28
- **Fuentes:** `src/hooks/session-start-hook.mjs`, `scripts/check.mjs`
- **Detalle:** `swf install-global` copia `src/hooks/session-start-hook.mjs` suelto a `~/.skill-workflow/session-start-hook.mjs`. Cualquier `import` relativo (`./` o `../`) rompe el hook fuera del repo. Helpers compartidos como `compareSemver` y `canonicalizeProjectPath` deben replicarse en línea dentro del hook (verificado por Check 9 en `npm run check`).

### [G-002] Paridad y finales de línea LF estrictos en contratos y hooks
- **Tipo:** gotcha
- **Estado:** promoted
- **Fecha:** 2026-12-28
- **Fuentes:** `CONTRACT.md`, `.githooks/pre-commit`, `templates/githooks/pre-commit`, `scripts/check.mjs`
- **Detalle:** `CONTRACT.md` debe coincidir exactamente con `.agents/rules/contract.md` y `skills/skill-workflow/references/contract.md`. Los hooks en `.githooks/` y `templates/githooks/` exigen finales de línea LF (sin CRLF) y paridad exacta (`pre-commit` y `pre-push`), además de `-c core.quotepath=false` y tokens anti-secretos (verificado por Checks 2, 2b, 3 y 12 en `npm run check`).

### [G-003] Firma top-level y paridad de seguridad en session-start-hook.mjs
- **Tipo:** gotcha
- **Estado:** open
- **Fecha:** 2026-12-29
- **Fuentes:** `src/hooks/session-start-hook.mjs`, `src/wiki/registry.mjs`, `test/v160.test.mjs`
- **Detalle:** test/v160.test.mjs extrae function canonicalizeProjectPath(dirPath) del hook mediante regex. Mantener esa firma top-level exacta, el orden isContainedInside(child, parent) y la validacion de segmentos '..'/'' en resolveContainedRepoDir sincronizados con src/wiki/registry.mjs.

### [G-004] Esquema hooks.json de Antigravity y preservacion de hooks de terceros en Claude
- **Tipo:** gotcha
- **Estado:** open
- **Fecha:** 2026-12-29
- **Fuentes:** `src/commands/_shared/global-hooks.mjs`, `test/cli.test.mjs`, `test/v170.test.mjs`
- **Detalle:** Antigravity exige en ~/.gemini/config/hooks.json el esquema anidado { enabled: true, SessionStart: [{ type: 'command', command: 'node <posix-path>', timeout: 5 }] } con slashes POSIX. En ~/.claude/settings.json la deteccion del hook propio debe coincidir con '.skill-workflow/session-start-hook.mjs' (no solo 'session-start-hook.mjs') para no sobrescribir hooks de terceros.

### [G-005] Empaquetado sincronizado del Sidecar UI ES modules sin bundler
- **Tipo:** gotcha
- **Estado:** open
- **Fecha:** 2026-12-29
- **Fuentes:** `src/commands/ui.mjs`, `plugins/antigravity/sidecars/swf_panel/main.mjs`, `scripts/check.mjs`
- **Detalle:** Al anadir o mover modulos en plugins/antigravity/sidecars/swf_panel/{client,server}/, mantener sincronizados tres puntos: copia recursiva in-place en src/commands/ui.mjs, allowlist dinamico buildStaticAssetMap en main.mjs (evita path traversal) y verificacion de sintaxis .mjs/.js en scripts/check.mjs.

### [G-006] Sidecar UI de Antigravity debe servir JS clasico (sin script type=module)
- **Tipo:** gotcha
- **Estado:** open
- **Fecha:** 2026-12-29
- **Fuentes:** `plugins/antigravity/sidecars/swf_panel/index.html`, `plugins/antigravity/sidecars/swf_panel/main.mjs`, `plugins/antigravity/sidecars/swf_panel/app.js`
- **Detalle:** Antigravity renderiza sidecars dentro de un SafeContentFrame (blob:) donde <script type=module> con imports relativos ./client/* falla en silencio dejando la UI congelada en Cargando estado. Mantener modulos client/* en formato IIFE clasico ((swf)=>{...})(swf) ensamblados por main.mjs en GET /app.js y cargados con <script src=/app.js>.

## Resueltas / Promovidas




