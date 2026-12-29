# Guía Completa de Comandos (`skill-workflow` / `swf`)

Esta guía reúne todos los comandos del CLI, sus subcomandos y recetas prácticas para trabajar día a día con `skill-workflow`.

> Puedes usar `skill-workflow <comando>` o su alias corto `swf <comando>` (o `npx --yes github:ysrael-rojas/skill-workflow#main <comando>` si no lo instalaste de forma global).

---

## 1. Tabla general de comandos

| Comando | Descripción | Opciones principales |
|---|---|---|
| `swf install-global` | Instala Capa A global (`always_on`), la Skill global y el hook `SessionStart`. | `--repo <owner/repo>`, `--with-claude`, `--with-wiki`, `--no-wiki`, `--with-ui`, `--no-ui`, `--no-hook` / `--no-hooks`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf ui [subcmd]` | Gestiona el panel Sidecar UI interactivo **exclusivo para Antigravity** (grafo Git, Guía Git stepper, pill clicable `sidecar://skill-workflow/swf_panel/`). Subcomandos: `install`, `uninstall`, `status`. | `--home <dir>`, `--dry-run`, `--force`, `--color`, `--no-color`, `--json` |
| `swf uninstall-global` | Revierte de forma segura la instalación global preservando reglas, hooks propios del usuario y `~/.skill-workflow/wikis/`. | `--home <dir>`, `--dry-run`, `--json` |
| `swf init` | Inicializa el contrato en el repo actual (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`). En TTY ofrece wizard breve. | `--yes` (`-y`), `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--with-wiki`, `--no-wiki`, `--wiki-mode <repo\|external>`, `--no-hooks`, `--repo <owner/repo>`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf update` | Actualiza Capa A local y hooks gestionados (bloquea en `main`/`master` y protege JSON corrupto) sin tocar `AGENTS.md`, `docs/registro-cambios.md`, `docs/wiki/`, `.env.prod.example`, `ci.yml` ni `gitGuide`. | `--repo <owner/repo>`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf wiki [subcmd]` | Gestiona la memoria persistente opcional LLM Wiki (13 subcomandos: `init`, `status`, `context`, `lint`, `on`, `off`, `review`, `add`, `resolve`, `search`, `migrate`, `path`, `prune`). | Ver [Sección 3](#3-guía-de-swf-wiki-memoria-persistente-opcional-llm-wiki) |
| `swf commands` | Hoja de referencia rápida agrupada por escenario (alias: `list`, `cheat`). | `--color`, `--no-color`, `--json` |
| `swf status` | Resumen ejecutivo en 1 pantalla: rama, sync `dev`/`main`, cambios, seguridad, wiki y siguiente paso. | `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf log` | Registra un micro-cambio en `docs/registro-cambios.md` autodetectando fecha, rama y archivos (interactivo en TTY si faltan `--asked`/`--done`; bloquea en `main`/`master` sin `--ref`). | `--asked <texto>`, `--done <texto>`, `--files <a,b>`, `--ref <rama>`, `--date <YYYY-MM-DD HH:mm>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf doctor` | Audita Git, rama `dev`/`DETACHED HEAD`, `branch-sync`, `gitignore-secrets`, remoto GitHub (`branch-protection` con `--online`), Capa A/B, hooks, `gitGuide`, wiki y versiones, con comandos recomendados para corregir avisos. | `--online`, `--release`, `--run-tests`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf release` | Ejecuta el checklist pre-release de solo lectura antes de abrir PR hacia `main` (`--check` es alias compatible; atajo: `swf doctor --release`). | `--check`, `--run-tests`, `--online`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf check-update` | Compara versión del CLI, instalación global, proyecto y GitHub. | `--force-refresh`, `--online`, `--repo <owner/repo>`, `--home <dir>`, `--color`, `--no-color`, `--json` |
| `swf guide [subcmd]` | Muestra guía interactiva en terminal con colores únicos para `commit`, `push` y `PR` (consola y web). | `--shell <ps\|bash>`, `--base <rama>`, `--type <tipo>`, `--scope <alcance>`, `--msg <mensaje>`, `--color`, `--no-color`, `--json` |
| `swf help [cmd]` / `swf <cmd> --help` | Muestra la ayuda general o la ayuda contextual específica de un comando. | `-h` |
| `swf version` / `--version` | Imprime la versión instalada del CLI. | `-v` |

> **Validación de flags:** el CLI valida las opciones permitidas por cada comando; si escribes un flag inválido (ej. `swf init --with-githb`), muestra el error y sugiere el flag correcto.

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
| `swf guide pr` | Genera **título + cuerpo Markdown** sugerido del PR, el comando listo para **`gh pr create`** (PowerShell o Bash), el enlace directo + pasos para la **web de GitHub** y la fase **`[POST-MERGE]`** (tag `vX.Y.Z`, alineación `main → dev`, limpieza de ramas y avisos de BD / actualización global en `skill-workflow`). |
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

## 3. Guía de `swf wiki` (Memoria persistente opcional LLM Wiki)

La LLM Wiki es **opt-in**: no crea archivos ni inyecta tokens hasta que la activas. Soporta modo **`repo`** (`docs/wiki/`, versionado y con *trust* local estricto por clave exacta en `registry.json`) y modo **`external`** (`~/.skill-workflow/wikis/<slug>/`, privado sin tocar repos ajenos).

| Subcomando | Qué hace | Flags específicos |
|---|---|---|
| `swf wiki init` | Inicializa las 5 piezas (`index.md`, `architecture.md`, `decisions/README.md`, `gotchas.md`, `log.md`). En TTY pregunta directamente el modo (`repo` vs `external`) y al terminar guía el paso **Bootstrap**. Cambiar de `repo` a `external` limpia `manifest.wiki` y el bloque de `AGENTS.md`. | `--mode <repo\|external>`, `--force`, `--dry-run` |
| `swf wiki status` | Muestra estado, modo, ruta, cantidad de páginas, tamaño de `index.md`, si está sin poblar y si la skill global `llm-wiki` está instalada. | `--home`, `--color`, `--no-color`, `--json` |
| `swf wiki context` | Imprime el extracto compacto de `index.md` (`<= 40` líneas / `2.5 KB`, con escape XML y marcado como no confiable) para hosts sin hook `SessionStart`. | `--home`, `--json` |
| `swf wiki lint` | Audita links rotos, páginas huérfanas, exceso de líneas/bytes en `index.md`, `sources` contra `projectRoot` (también en subcarpetas `external`), esquema de `gotchas.md` y posibles secretos. | `--home`, `--color`, `--no-color`, `--json` |
| `swf wiki on` | Activa la wiki del proyecto (y registra *trust* local en modo `repo`; bloquea en `main`/`master`). | `--dry-run`, `--home`, `--color`, `--no-color`, `--json` |
| `swf wiki off` | Desactiva la wiki del proyecto sin borrar sus archivos (bloquea en `main`/`master` en modo `repo`). | `--dry-run`, `--home`, `--color`, `--no-color`, `--json` |
| `swf wiki review` | Lista entradas abiertas de `gotchas.md` (ignorando bloques fenced y comentarios HTML) y genera un prompt Nivel 1. | `--type <gotcha\|contradiction\|friction>`, `--all` |
| `swf wiki add` | Añade un ítem parseable (`[G-NNN]`) a `gotchas.md` con escaneo anti-secretos y entrada en `log.md` (interactivo en TTY si faltan `--title`/`--detail`). | `--title <texto>`, `--type <tipo>`, `--detail <texto>`, `--sources <a,b>`, `--dry-run` |
| `swf wiki resolve [G-NNN]` | Cierra o promueve una entrada (`resolved`/`promoted`) moviéndola a `## Resueltas / Promovidas` y anotando en `log.md`. | `--id <G-NNN>`, `--status <resolved\|promoted>`, `--note <texto>`, `--dry-run` |
| `swf wiki search [query]` | Búsqueda insensible a mayúsculas en todos los `.md` de la wiki (funciona en `repo` y `external`). | `--query <texto>`, `--home`, `--color`, `--no-color`, `--json` |
| `swf wiki migrate` | Migra la wiki entre `repo` y `external` copiando archivos, actualizando `registry.json` atómicamente, `.agents/skill-workflow.json` y `AGENTS.md`. | `--to <repo\|external>`, `--force`, `--dry-run` |
| `swf wiki path` | Imprime la ruta real del directorio de la wiki (clave en modo `external`). | `--home`, `--json` |
| `swf wiki prune` | Limpia entradas huérfanas de `registry.json` cuya carpeta de proyecto ya no existe (sin borrar wikis en disco). | `--dry-run`, `--home`, `--color`, `--no-color`, `--json` |

> **Ayuda por subcomando:** ejecuta `swf wiki <subcmd> --help` para ver solo las opciones válidas de ese subcomando.

### Receta diaria en chat con tu agente (LLM Wiki)
- **Bootstrap (al crear la wiki):** *"Inspecciona el código y tests en solo lectura y haz bootstrap de la LLM Wiki (`architecture.md`, `index.md`, ADRs clave y `log.md`)."*
- **Compilar al cerrar un cambio significativo:** *"Al terminar, actualiza las páginas relevantes de la wiki si cambió arquitectura, decisiones o gotchas, registra en `log.md` y declara `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`."*
- **Registrar ADR o gotcha:** *"Documenta esta decisión como nuevo ADR en `docs/wiki/decisions/`"* o captura rápido en CLI con `swf wiki add` (y ciérralo con `swf wiki resolve G-001 --status promoted --note "tests"`).
- **Revisión Nivel 1:** ejecuta `swf wiki review` y comparte el prompt en chat para resolver contradicciones o promover fricciones recurrentes.
- **Preferencias personales globales:** guárdalas en `~/.gemini/config/AGENTS.md` **fuera** del bloque `<!-- skill-workflow:start/end -->` (nunca dupliques arquitectura ni ADRs del proyecto ahí).

---

## 4. Recetas rápidas por escenario

### A. Empezar un proyecto nuevo desde cero
```bash
# En terminal interactiva abre el wizard (Git, GitHub, guide, CLAUDE.md, LLM Wiki)
swf init

# En CI o scripts sin preguntas (aplica defaults)
swf init --yes --init-git --with-github
```
*(Añade `--with-guide` si quieres activar desde el primer día la ayuda automática del agente para commits y PRs.)*

### B. Consultar rápidamente todos los comandos o la ayuda de uno puntual
```bash
swf commands
swf init --help
swf help guide
```

### C. Registrar un micro-cambio en `dev`
```bash
# Interactivo en TTY (pide qué se pidió, qué se hizo y confirma archivos)
swf log

# Directo con flags (autodetecta fecha, rama actual y archivos modificados)
swf log --asked "Corregir typo en título" --done "Actualizado README.md y verificado"

# Simular sin escribir el archivo
swf log --asked "Ajustar copy" --done "Editado src/app.mjs" --files "src/app.mjs" --dry-run
```

### D. Activar o consultar la ayuda de commit/push en `dev`
```bash
# Activar en el proyecto (opcional, una sola vez)
swf guide on

# Consultar comandos recomendados para lo que acabas de editar
swf guide
```

### E. Personalizar el commit recomendado antes de copiarlo
```bash
swf guide commit --type feat --scope auth --msg "feat(auth): validar expiración de token"
```

### F. Verificar antes de liberar a `main` y preparar el Pull Request
```bash
# Checklist pre-release rápido
swf release --check

# Incluye ejecución real de npm test
swf release --check --run-tests

# Atajo equivalente desde doctor
swf doctor --release

# Generar título, cuerpo, comando gh pr create, enlace web y pasos [POST-MERGE]
swf guide pr --base main
```

> **Consejo para mantener `main` y `dev` alineadas:** en GitHub, usa **"Create a merge commit"** (no *Squash and merge*) en PRs `dev → main`, y después ejecuta el bloque `[POST-MERGE]` (`git merge main` en `dev`). `swf doctor` y `swf release --check` te avisan automáticamente con `branch-sync` si `main` queda por delante de `dev`.

### G. Auditar salud del repositorio, actualizar o desinstalar globalmente
```bash
swf doctor
swf update
swf uninstall-global --dry-run
```
