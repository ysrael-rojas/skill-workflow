# Referencia de Comandos CLI (`skill-workflow` / `swf`)

Usa esta referencia para orientar al usuario con los comandos exactos del CLI desde cualquier proyecto.

## Comandos principales

| Comando | Qué hace | Opciones clave |
|---|---|---|
| `swf commands` | Referencia rápida agrupada por escenario (alias: `list`, `cheat`) | `--color`, `--no-color`, `--json` |
| `swf status` | Resumen ejecutivo de rama, sync `dev`/`main`, cambios, seguridad y siguiente paso | `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf install-global` | Instala Capa A global (`always_on`), skill y hook `SessionStart` | `--repo <owner/repo>`, `--with-claude`, `--with-wiki`, `--no-wiki`, `--no-hook`, `--home <dir>`, `--dry-run` |
| `swf uninstall-global` | Revierte de forma segura la instalación global preservando reglas, hooks propios y `~/.skill-workflow/wikis/` | `--home <dir>`, `--dry-run`, `--json` |
| `swf init` | Inicializa el proyecto (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`) | `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--with-wiki`, `--no-wiki`, `--wiki-mode <repo\|external>`, `--no-hooks`, `--dry-run` |
| `swf update` | Actualiza Capa A local y hooks sin pisar `AGENTS.md`, changelog, `docs/wiki/` ni `gitGuide` | `--repo <owner/repo>`, `--dry-run` |
| `swf wiki [subcmd]` | Memoria persistente opcional LLM Wiki (`init`, `status`, `context`, `lint`, `on`, `off`, `review`) | `--mode <repo\|external>`, `--type <tipo>`, `--all`, `--force`, `--dry-run`, `--home <dir>`, `--color`, `--no-color`, `--json` |
| `swf log` | Registra un micro-cambio en `docs/registro-cambios.md` autodetectando rama, fecha y archivos | `--asked <texto>`, `--done <texto>`, `--files <a,b>`, `--ref <rama>`, `--date <fecha>`, `--dry-run`, `--json` |
| `swf doctor` | Audita Git, rama `dev`, alineación `branch-sync` (`main` vs `dev`), remoto `origin`, hooks, `gitGuide`, versiones y sugiere comandos de corrección | `--online`, `--release`, `--run-tests`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf release --check` | Ejecuta verificación pre-release antes de abrir PR hacia `main` (atajo: `swf doctor --release`) | `--check`, `--run-tests`, `--online`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `swf check-update` | Compara versiones local, global y de GitHub | `--force-refresh`, `--online`, `--repo <owner/repo>`, `--json` |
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

## Subcomandos de `swf wiki`

| Subcomando | Efecto |
|---|---|
| `swf wiki init` | Inicializa la LLM Wiki en modo `repo` (`docs/wiki/`) o `external` (`~/.skill-workflow/wikis/<slug>/`) |
| `swf wiki status` | Muestra estado, modo, ruta, páginas y métricas de `index.md` |
| `swf wiki context` | Imprime el extracto compacto de `index.md` (`<= 40` líneas / `2.5 KB`) para hosts sin hook |
| `swf wiki lint` | Audita links rotos, huérfanas, límites de `index.md`, `sources`, `gotchas.md` y posibles secretos |
| `swf wiki on` / `off` | Activa (con *trust* local en `repo`) o desactiva la wiki sin borrar archivos |
| `swf wiki review` | Lista entradas abiertas de `gotchas.md` (`--type`, `--all`) |

## Regla de seguridad
- `swf guide`, `swf wiki context`, `swf wiki lint`, `swf wiki review` y `swf release --check` son **solo lectura** sobre el historial Git: nunca ejecutan `git commit`, `git push` ni `gh pr create` por su cuenta.
- En agentes, al ejecutar `swf install-global` o `swf init`, pregunta al usuario en chat y pasa `--with-wiki` o `--no-wiki` explícitamente.
