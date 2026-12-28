# Referencia de Comandos CLI (`skill-workflow` / `swf`)

Usa esta referencia para orientar al usuario con los comandos exactos del CLI desde cualquier proyecto.

## Comandos principales

| Comando | Qué hace | Opciones clave |
|---|---|---|
| `swf commands` | Referencia rápida agrupada por escenario (alias: `list`, `cheat`) | `--color`, `--no-color`, `--json` |
| `swf status` | Resumen ejecutivo de rama, sync `dev`/`main`, cambios, seguridad y siguiente paso | `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf install-global` | Instala Capa A global (`always_on`), skill y hook `SessionStart` | `--repo <owner/repo>`, `--with-claude`, `--with-wiki`, `--no-wiki`, `--no-hook` / `--no-hooks`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf uninstall-global` | Revierte de forma segura la instalación global preservando reglas, hooks propios y `~/.skill-workflow/wikis/` | `--home <dir>`, `--dry-run`, `--json` |
| `swf init` | Inicializa el proyecto (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`; wizard en TTY) | `--yes` (`-y`), `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--with-wiki`, `--no-wiki`, `--wiki-mode <repo\|external>`, `--no-hooks`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf update` | Actualiza Capa A local y hooks (bloquea en `main`/`master`) sin pisar `AGENTS.md`, changelog, `docs/wiki/` ni `gitGuide` | `--repo <owner/repo>`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf wiki [subcmd]` | Memoria persistente opcional LLM Wiki (13 subcomandos) | Ver tabla de subcomandos `swf wiki` |
| `swf log` | Registra un micro-cambio en `docs/registro-cambios.md` (interactivo en TTY si faltan `--asked`/`--done`) | `--asked <texto>`, `--done <texto>`, `--files <a,b>`, `--ref <rama>`, `--date <fecha>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `swf doctor` | Audita Git, rama `dev`/`DETACHED HEAD`, alineación `branch-sync` (`main` vs `dev`), remoto `origin`, hooks, `gitGuide`, wiki, versiones y sugiere comandos de corrección | `--online`, `--release`, `--run-tests`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf release` | Ejecuta verificación pre-release de solo lectura antes de abrir PR hacia `main` (`--check` es alias compatible) | `--check`, `--run-tests`, `--online`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf check-update` | Compara versiones local, global y de GitHub | `--force-refresh`, `--online`, `--repo <owner/repo>`, `--home <dir>`, `--color`, `--no-color`, `--json` |
| `swf guide [subcmd]` | Genera comandos de commit, push y PR (consola `gh` + web GitHub) con colores únicos | `--shell ps\|bash`, `--base <rama>`, `--type <tipo>`, `--scope <alcance>`, `--msg <texto>`, `--color`, `--no-color`, `--json` |
| `swf <cmd> --help` / `swf help <cmd>` | Muestra ayuda contextual específica de un comando | `-h` |

## Subcomandos de `swf guide`

| Subcomando | Efecto |
|---|---|
| `swf guide` | Muestra vista contextual (`commit` + `push` + `pr`) según el estado real del repo |
| `swf guide commit` | Recomienda mensaje Conventional Commit y comandos `git add` / `git commit` (excluye posibles secretos) |
| `swf guide push` | Genera comandos de sincronización/push y verifica `origin` y upstream |
| `swf guide pr` | Genera título, cuerpo Markdown, comando `gh pr create`, URL Web y bloque `[POST-MERGE]` (tag, alineación `main → dev` o limpieza de rama temporal) |
| `swf guide on` | Activa `gitGuide: true` en `.agents/skill-workflow.json` (el agente muestra ayuda al cerrar cambios) |
| `swf guide off` | Desactiva `gitGuide: false` (valor por defecto) |
| `swf guide status` | Consulta si el modo automático `gitGuide` está activo o apagado |

## Subcomandos de `swf wiki` (13)

| Subcomando | Efecto |
|---|---|
| `swf wiki init` | Inicializa la LLM Wiki en modo `repo` (`docs/wiki/`) o `external` (`~/.skill-workflow/wikis/<slug>/`) y guía el paso **Bootstrap** |
| `swf wiki status` | Muestra estado, modo, ruta, páginas y métricas de `index.md` |
| `swf wiki context` | Imprime el extracto compacto de `index.md` (`<= 40` líneas / `2.5 KB`, escape XML) para hosts sin hook |
| `swf wiki lint` | Audita links rotos, huérfanas, límites de `index.md`, `sources` (`projectRoot`), `gotchas.md` y posibles secretos |
| `swf wiki on` / `off` | Activa (con *trust* local exacto en `repo`) o desactiva la wiki sin borrar archivos (bloquea en `main`/`master` en `repo`) |
| `swf wiki review` | Lista entradas abiertas de `gotchas.md` (`--type`, `--all`) |
| `swf wiki add` | Registra un `[G-NNN]` parseable con escaneo anti-secretos (`--title`, `--type`, `--detail`, `--sources`, interactivo en TTY) |
| `swf wiki resolve [G-NNN]` | Marca una entrada como `resolved` o `promoted` y actualiza `log.md` (`--id`, `--status`, `--note`) |
| `swf wiki search [query]` | Busca texto insensible a mayúsculas en todos los `.md` de la wiki (`--query`) |
| `swf wiki migrate` | Migra entre modos `repo` y `external` actualizando `registry.json`, `.agents/skill-workflow.json` y `AGENTS.md` (`--to repo\|external`) |
| `swf wiki path` | Imprime la ruta real del directorio de la wiki |
| `swf wiki prune` | Limpia entradas huérfanas en `registry.json` sin borrar carpetas de wiki en disco (`--dry-run`) |

## Receta diaria en chat con tu agente (LLM Wiki)

- **Bootstrap:** *"Haz bootstrap de la LLM Wiki (`architecture.md`, `index.md`, ADRs clave y `log.md`)."*
- **Compilar al cerrar:** *"Actualiza la wiki si cambió arquitectura, decisiones o gotchas y cierra con `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`."*
- **Registrar ADR / gotcha:** *"Crea un ADR en `docs/wiki/decisions/`"* o usa `swf wiki add` / `swf wiki resolve`.
- **Revisión Nivel 1:** corre `swf wiki review` y comparte el prompt en el chat.
- **Preferencias personales globales:** guárdalas en `~/.gemini/config/AGENTS.md` **fuera** del bloque `<!-- skill-workflow:start/end -->`.

## Regla de seguridad
- `swf guide`, `swf wiki context`, `swf wiki lint`, `swf wiki review`, `swf wiki search`, `swf wiki path` y `swf release` son **solo lectura** sobre el historial Git: nunca ejecutan `git commit`, `git push` ni `gh pr create` por su cuenta.
- En agentes, al ejecutar `swf install-global` o `swf init`, pregunta al usuario en chat y pasa `--with-wiki` o `--no-wiki` explícitamente (y `--yes` si quieres evitar prompts del wizard).
