# Guía Completa de Comandos (`skill-workflow` / `swf`)

Esta guía reúne todos los comandos del CLI, sus subcomandos y recetas prácticas para trabajar día a día con `skill-workflow`.

> Puedes usar `skill-workflow <comando>` o su alias corto `swf <comando>` (o `npx --yes github:ysrael-rojas/skill-workflow#main <comando>` si no lo instalaste de forma global).

---

## 1. Tabla general de comandos

| Comando | Descripción | Opciones principales |
|---|---|---|
| `swf install-global` | Instala Capa A global (`always_on`), la Skill global y el hook `SessionStart`. | `--repo <owner/repo>`, `--with-claude`, `--no-hook`, `--home <dir>`, `--dry-run` |
| `swf init` | Inicializa el contrato en el repo actual (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`). | `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--no-hooks`, `--repo <owner/repo>`, `--dry-run` |
| `swf update` | Actualiza Capa A local y hooks gestionados sin tocar `AGENTS.md`, `docs/registro-cambios.md`, `.env.prod.example`, `ci.yml` ni `gitGuide`. | `--repo <owner/repo>`, `--dry-run` |
| `swf doctor` | Audita Git, rama `dev`, remoto GitHub, Capa A/B, hooks, estado de `gitGuide` y versiones. | `--online`, `--json`, `--home <dir>` |
| `swf check-update` | Compara versión del CLI, instalación global, proyecto y GitHub. | `--force-refresh`, `--repo <owner/repo>`, `--json` |
| `swf guide [subcmd]` | Muestra guía interactiva en terminal con colores únicos para `commit`, `push` y `PR` (consola y web). | `--shell <ps\|bash>`, `--base <rama>`, `--type <tipo>`, `--scope <alcance>`, `--msg <mensaje>`, `--color`, `--no-color`, `--json` |
| `swf help` / `--help` | Muestra la ayuda rápida en terminal. | `-h` |
| `swf version` / `--version` | Imprime la versión instalada del CLI. | `-v` |

---

## 2. Guía detallada de `swf guide` (Ayuda de Commit, Push y PR)

Por defecto, el modo automático en el proyecto viene **apagado** (`"gitGuide": false` en `.agents/skill-workflow.json`).
- Activar o apagar `gitGuide` controla si el agente IA te entrega automáticamente esta guía al terminar cambios.
- **Ejecutar `swf guide` manualmente funciona siempre**, aunque el modo automático esté apagado.

### Subcomandos de `swf guide`

| Subcomando | Qué hace |
|---|---|
| `swf guide` | Vista completa contextual (`commit` + `push` + `pr`) adaptada al estado actual de tu repo. |
| `swf guide commit` | Recomienda un nombre de commit (Conventional Commits) según tus archivos y rama, y te da los comandos listos para copiar. Si detecta posibles secretos (`.env`, `*.key`, `*.pem`), los excluye automáticamente. |
| `swf guide push` | Te da el comando exacto de `git push` (o `git push -u origin <rama>` / `git pull --ff-only` si estás atrás). |
| `swf guide pr` | Genera **título + cuerpo Markdown** sugerido del PR, el comando listo para **`gh pr create`** (PowerShell o Bash) **y** el enlace directo + pasos para crearlo desde la **web de GitHub**. Si estás en `hotfix/*`, incluye además los comandos de back-merge obligatorio a `dev`. |
| `swf guide on` | Activa `"gitGuide": true` en `.agents/skill-workflow.json`. |
| `swf guide off` | Apaga `"gitGuide": false` en `.agents/skill-workflow.json`. |
| `swf guide status` | Muestra si el modo automático está activo o apagado en el proyecto. |

### Opciones específicas de `swf guide`

| Opción | Uso |
|---|---|
| `--shell ps` / `--shell bash` | Elige sintaxis PowerShell (`@' ... '@`) o Bash (`<<'EOF'`). Por defecto se autodetecta según tu sistema operativo. |
| `--base <rama>` | Fuerza la rama destino del PR (por defecto: `dev` para `feat/*` o `fix/*`; `main` para `dev` o `hotfix/*`). |
| `--type <tipo>` | Fuerza el tipo del commit recomendado (`feat`, `fix`, `docs`, `test`, `ci`, `chore`, `refactor`). |
| `--scope <alcance>` | Fuerza o agrega un alcance (`feat(<alcance>): ...`). |
| `--msg "<mensaje>"` | Usa tu propio mensaje exacto en los comandos generados. |
| `--color` / `--no-color` | Fuerza o desactiva la paleta ANSI exclusiva de la guía (respeta `NO_COLOR` y `FORCE_COLOR`). |
| `--json` | Devuelve toda la recomendación estructurada en JSON (sin colores). |

### Paleta visual en terminal
- **Magenta brillante:** encabezados y secciones (`[COMMIT]`, `[PUSH]`, `[PR CONSOLA (gh)]`, `[PR WEB (GitHub)]`).
- **Ámbar/Dorado negrita:** líneas limpias con comandos listos para copiar sin bordes ni prefijos.
- **Cian brillante:** nombre del commit sugerido, título y cuerpo Markdown del PR.
- **Rojo brillante:** alertas de seguridad (estar en `main`, posibles secretos `.env`, rama atrasada).

---

## 3. Recetas rápidas por escenario

### A. Empezar un proyecto nuevo desde cero
```bash
swf init --init-git --with-github
```
*(Añade `--with-guide` si quieres activar desde el primer día la ayuda automática del agente para commits y PRs.)*

### B. Activar o consultar la ayuda de commit/push en `dev`
```bash
# Activar en el proyecto (opcional, una sola vez)
swf guide on

# Consultar comandos recomendados para lo que acabas de editar
swf guide
```

### C. Personalizar el commit recomendado antes de copiarlo
```bash
swf guide commit --type feat --scope auth --msg "feat(auth): validar expiración de token"
```

### D. Preparar un Pull Request de `dev` hacia `main` (o de `feat/*` a `dev`)
```bash
# En Windows (PowerShell) o Linux/macOS (Bash) según tu terminal:
swf guide pr

# Forzar sintaxis Bash aunque estés en Windows:
swf guide pr --shell bash
```

### E. Auditar salud del repositorio y actualizar contrato local
```bash
swf doctor
swf update
```
