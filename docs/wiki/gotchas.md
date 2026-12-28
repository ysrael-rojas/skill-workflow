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

## Resueltas / Promovidas
