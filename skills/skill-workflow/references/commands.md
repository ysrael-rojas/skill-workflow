# Referencia de Comandos CLI (`skill-workflow` / `swf`)

Usa esta referencia para orientar al usuario con los comandos exactos del CLI desde cualquier proyecto.

## Comandos principales

| Comando | Qué hace | Opciones clave |
|---|---|---|
| `swf install-global` | Instala Capa A global (`always_on`), skill y hook `SessionStart` | `--repo <owner/repo>`, `--with-claude`, `--no-hook`, `--home <dir>`, `--dry-run` |
| `swf init` | Inicializa el proyecto (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`) | `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--no-hooks`, `--dry-run` |
| `swf update` | Actualiza Capa A local y hooks sin pisar `AGENTS.md`, changelog ni `gitGuide` | `--repo <owner/repo>`, `--dry-run` |
| `swf doctor` | Audita Git, rama `dev`, remoto `origin`, hooks, `gitGuide` y versiones | `--online`, `--json`, `--home <dir>` |
| `swf check-update` | Compara versiones local, global y de GitHub | `--force-refresh`, `--repo <owner/repo>`, `--json` |
| `swf guide [subcmd]` | Genera comandos de commit, push y PR (consola `gh` + web GitHub) con colores únicos | `--shell ps\|bash`, `--base <rama>`, `--type <tipo>`, `--scope <alcance>`, `--msg <texto>`, `--color`, `--no-color`, `--json` |

## Subcomandos de `swf guide`

| Subcomando | Efecto |
|---|---|
| `swf guide` | Muestra vista contextual (`commit` + `push` + `pr`) según el estado real del repo |
| `swf guide commit` | Recomienda mensaje Conventional Commit y comandos `git add` / `git commit` (excluye posibles secretos) |
| `swf guide push` | Genera comandos de sincronización/push y verifica `origin` y upstream |
| `swf guide pr` | Genera título, cuerpo Markdown, comando `gh pr create` y URL directa + pasos en GitHub Web |
| `swf guide on` | Activa `gitGuide: true` en `.agents/skill-workflow.json` (el agente muestra ayuda al cerrar cambios) |
| `swf guide off` | Desactiva `gitGuide: false` (valor por defecto) |
| `swf guide status` | Consulta si el modo automático `gitGuide` está activo o apagado |

## Regla de seguridad
- `swf guide` es **100% solo lectura** sobre el historial Git: nunca ejecuta `git commit`, `git push` ni `gh pr create` por su cuenta.
