# Plan de mejoras propuestas — `skill-workflow` (v1.5.0)

> **Estado:** Guardado para la siguiente iteración (`v1.5.0`). Pendiente de confirmación explícita del usuario antes de modificar código.

## Contexto y estado actual

- **Versión implementada en `dev`:** `v1.4.0` (pendiente de commit/PR hacia `main`).
  - Incluye fase **`[POST-MERGE]`** en `swf guide pr` / `swf release --check` (tag automático si `package.json` tiene versión sin tag, alineación `main → dev`, limpieza de ramas temporales y avisos de BD / actualización global en `skill-workflow`).
  - Incluye check **`branch-sync`** en `swf doctor` y `swf release --check`.
- **Verificación actual:** `npm run check` en verde (6/6) y `npm test` en verde (**26 passed, 0 failed, 0 skipped**).
- **Base técnica:** cero dependencias externas de `npm` (Node.js `>= 18` ESM + hooks POSIX `sh`).

---

## Bloque A — Seguridad local Capa 2 (Prioridad 1 para `v1.5.0`)

Objetivo: proteger contra fugas accidentales de credenciales/API keys incluso al ejecutar `git add .` y `git commit` manualmente en `dev`.

1. **Candado anti-secretos en `templates/githooks/pre-commit` y `.githooks/pre-commit` (en cualquier rama, incluida `dev`):**
   - **Bloqueo por nombre de archivo staged:** rechazar el commit si existen archivos sensibles en staging (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`, `credentials.json`, `secrets.json`), permitiendo explícitamente `.env.example`, `.env.prod.example`, `.env.sample` y `.env.template`.
   - **Bloqueo por contenido en líneas añadidas (`git diff --cached -U0 --diff-filter=ACM`):** escanear únicamente líneas nuevas (`+`) con patrones de alta precisión y bajo falso positivo (cero dependencias, POSIX `sh` + `grep -E`):
     - Llaves privadas (`-----BEGIN ... PRIVATE KEY-----`)
     - Tokens GitHub (`ghp_...`, `github_pat_...`, `gho_...`)
     - AWS Access Key ID (`AKIA[0-9A-Z]{16}`)
     - Google / Gemini API keys (`AIza[0-9A-Za-z_-]{35}`)
     - OpenAI / Anthropic keys (`sk-proj-...`, `sk-ant-api03-...`, `sk-...`)
     - Stripe live keys (`sk_live_...`) y Slack tokens (`xox[baprs]-...`)
   - **Mensaje accionable:** indicar exactamente qué archivo/regla bloqueó el commit y cómo sacarlo del staging (`git reset HEAD <archivo>`), con variable de escape explícita `SKILL_WORKFLOW_ALLOW_SECRETS=1` solo para casos justificados.
2. **Chequeo `gitignore-secrets` en `src/commands/doctor.mjs` y `src/commands/release.mjs`:**
   - Reutilizar helper en `src/git.mjs` con `git check-ignore -q .env` para comprobar si `.env` está protegido por `.gitignore`.
   - Si no está ignorado, reportar `WARN` (`gitignore-secrets`) con recomendación accionable para añadir `.env` y llaves a `.gitignore`.
3. **Paridad de hooks en `scripts/check.mjs` (`npm run check`):**
   - Verificar automáticamente que `.githooks/pre-commit` y `.githooks/pre-push` sean idénticos a `templates/githooks/*` (evita olvidar sincronizar los hooks del propio repositorio).
4. **Tests y documentación:**
   - Crear `test/secrets-hook.test.mjs` con pruebas en vivo confirmando que `pre-commit` bloquea `.env`, `*.key` y patrones de secreto en `dev`, permite `.env.example`/código normal y respeta `SKILL_WORKFLOW_ALLOW_SECRETS=1`; además probar `gitignore-secrets` en `doctor` y `release --check`.
   - Construir tokens de prueba concatenando cadenas (ej. `'AIza' + 'X'.repeat(35)`) para no disparar ni el hook local ni GitHub Push Protection.
   - Documentar el candado en `README.md`, `docs/guia-comandos.md` y `CHANGELOG.md`.

---

## Bloque B — Gobernanza GitHub + Seguridad Capa 3 (Prioridad 2 para `v1.5.0`)

1. **Verificación real de Branch Protection / Rulesets en GitHub (`swf doctor --online` / `swf release --check --online`):**
   - Si `gh` está autenticado y `origin` apunta a GitHub, consultar vía `gh api` si `main` tiene Branch Protection o Rulesets activos y emitir `WARN` con enlace directo a *Settings → Branches* si falta.
2. **Seguridad Capa 3 en el CI generado por `swf init --with-github` (`src/ci-template.mjs`):**
   - Añadir un paso ligero de escaneo de secretos en Pull Requests (sin dependencias externas) para cubrir commits hechos con `--no-verify`.
3. **Nuevo comando `swf status`:**
   - Vista ejecutiva de 1 pantalla combinando rama activa, `branch-sync`, archivos modificados/sensibles, versión del contrato y siguiente comando sugerido (`--color`, `--no-color`, `--json`).
4. **Plantilla inteligente de `.gitignore` en `swf init`:**
   - Si el proyecto no tiene `.gitignore` (o le faltan entradas de secretos), añadir un bloque seguro para `.env`, `.env.*`, `!.env.example`, `!.env.prod.example`, `*.pem`, `*.key`, `credentials.json`, `secrets.json` sin borrar reglas previas del usuario.

---

## Archivos previstos a tocar

- **Bloque A:**
  - Modificar: `templates/githooks/pre-commit`, `.githooks/pre-commit`, `src/git.mjs`, `src/commands/doctor.mjs`, `src/commands/release.mjs`, `scripts/check.mjs`, `README.md`, `docs/guia-comandos.md`, `CHANGELOG.md`.
  - Crear: `test/secrets-hook.test.mjs`.
- **Bloque B:**
  - Modificar: `src/ci-template.mjs`, `src/commands/init.mjs`, `src/commands/doctor.mjs`, `src/commands/release.mjs`, `src/cli-spec.mjs`, `bin/cli.mjs`, `docs/guia-comandos.md`, `README.md`, `CHANGELOG.md`.
  - Crear: `src/commands/status.mjs` y tests correspondientes.

## Riesgos y mitigaciones

- **Falsos positivos en ejemplos/tests:** usar prefijos/longitudes reales de tokens (no palabras genéricas como `API_KEY=`), escanear únicamente líneas añadidas en staging, construir tokens falsos por concatenación en tests y proveer `SKILL_WORKFLOW_ALLOW_SECRETS=1`.
- **Compatibilidad Windows / Linux:** hooks 100% POSIX `sh` con finales de línea LF validados por `npm run check`.
- **Compatibilidad hacia atrás:** N/A en BD; proyectos existentes reciben el hook endurecido al correr `swf update`.

## Comandos de verificación al implementar

```powershell
npm run check
npm test
node bin/cli.mjs doctor --no-color
node bin/cli.mjs release --check --no-color
```

## Cómo retomar

1. Revisar este archivo: `docs/plan-mejoras-v1.5.0.md`.
2. Confirmar el alcance exacto (solo Bloque A, solo Bloque B, o Bloque A + B completos).
3. Antes de editar código, confirmar que la rama activa sea `dev` y aprobar el plan definitivo según el contrato (`skill-workflow`).
