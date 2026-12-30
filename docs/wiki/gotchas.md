# Gotchas, Contradicciones y Fricciones — skill-workflow

<!-- Parseable por `swf wiki review`. Tipo: gotcha|contradiction|friction · Estado: open|resolved|promoted -->

> Registro estructurado de trampas técnicas recurrentes, contradicciones entre documentación y código, y fricciones de flujo (Nivel 1).

## Activas

## Resueltas / Promovidas
- `[G-001]` (promoted, Blindado por Checks 10 y 11 de scripts/check.mjs (0 imports relativos y paridad de constantes), 2026-12-30) `session-start-hook.mjs` no debe contener imports relativos
- `[G-002]` (promoted, Blindado por Checks 2, 3, 4 y 13 de scripts/check.mjs (LF, paridad hooks/CONTRACT.md y tokens pre-commit), 2026-12-30) Paridad y finales de línea LF estrictos en contratos y hooks
- `[G-003]` (promoted, Cubierto por test/v160.test.mjs (canonicalizeProjectPath) y test/clean-code-regressions.test.mjs [B-7], 2026-12-30) Firma top-level y paridad de seguridad en session-start-hook.mjs
- `[G-004]` (promoted, Cubierto por test/cli.test.mjs (hooks.json POSIX) y test/v170.test.mjs (B4 Claude settings.json), 2026-12-30) Esquema hooks.json de Antigravity y preservacion de hooks de terceros en Claude
- `[G-005]` (resolved, Superado por bundle IIFE clásico (G-006); paridad de CLIENT_BUNDLE_FILES cubierta por test/ui-plugin.test.mjs, 2026-12-30) Empaquetado sincronizado del Sidecar UI ES modules sin bundler
- `[G-006]` (promoted, Cubierto por test/ui-plugin.test.mjs (sin type=module, bundle IIFE clásico y paridad CLIENT_BUNDLE_FILES), 2026-12-30) Sidecar UI de Antigravity debe servir JS clasico (sin script type=module)
