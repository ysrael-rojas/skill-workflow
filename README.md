# `skill-workflow` — Contrato Universal de Desarrollo de Software

[![CI](https://github.com/ysrael-rojas/skill-workflow/actions/workflows/ci.yml/badge.svg)](https://github.com/ysrael-rojas/skill-workflow/actions/workflows/ci.yml)
![Versión](https://img.shields.io/badge/version-v1.7.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Zero deps](https://img.shields.io/badge/dependencies-0-success)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

Sistema de gobernanza **instalable desde GitHub en un comando** para trabajar con agentes de IA (Antigravity, Claude Code, OpenCode, Cursor, etc.) y Git de forma segura, trazable y sin repetir configuraciones en cada proyecto.

> **En resumen:** instalas `skill-workflow` **una sola vez en tu computadora** y, desde ese momento, cualquier proyecto nuevo o existente aplica automáticamente las reglas de ramas (`dev` vs `main`), triage, planificación previa, verificación de Git/GitHub, aislamiento de base de datos y aviso automático de actualizaciones.

---

## Comandos rápidos

> Guía detallada con subcomandos, flags y recetas: [docs/guia-comandos.md](docs/guia-comandos.md) · Historial de cambios: [CHANGELOG.md](CHANGELOG.md)

```bash
swf commands                                 # Referencia rápida en terminal (alias: list, cheat)
swf status                                   # Resumen ejecutivo en 1 pantalla y siguiente paso
swf install-global                           # Instalación global única (Capa A + Skill + hook)
swf ui install                               # Panel UI interactivo (exclusivo de Antigravity)
swf init                                     # Inicializa dev, AGENTS.md, changelog y .githooks/
swf wiki status                              # Estado de la memoria persistente opcional (LLM Wiki)
swf wiki search "<texto>"                    # Busca en la wiki (modo repo o external)
swf guide                                    # Comandos sugeridos de commit, push y PR
swf log --asked "..." --done "..."           # Registra un micro-cambio (interactivo en TTY sin flags)
swf doctor                                   # Audita el repo y sugiere comandos para corregir avisos
swf release --check                          # Checklist pre-release antes de PR a main (default solo lectura)
swf update                                   # Actualiza Capa A local y hooks sin tocar tu perfil
swf check-update                             # Compara versiones local, global y GitHub
swf uninstall-global                         # Revierte limpiamente la instalación global
```

Para ver opciones y ejemplos de un comando puntual: `swf <comando> --help` o `swf help <comando>`.

---

## Tabla de contenidos

1. [¿Qué hace `skill-workflow` y qué problema resuelve?](#1-qué-hace-skill-workflow-y-qué-problema-resuelve)
2. [Requisitos previos](#2-requisitos-previos)
3. [Instalación rápida (paso a paso)](#3-instalación-rápida-paso-a-paso)
4. [Cómo funciona en el día a día (actúa solo)](#4-cómo-funciona-en-el-día-a-día-actúa-solo)
5. [Arquitectura en 2 capas (`Capa A` vs `Capa B`)](#5-arquitectura-en-2-capas-capa-a-vs-capa-b)
6. [Reglas del contrato (resumen práctico)](#6-reglas-del-contrato-resumen-práctico)
7. [Verificación de Git y GitHub](#7-verificación-de-git-y-github)
8. [Actualizaciones automáticas y manuales](#8-actualizaciones-automáticas-y-manuales)
9. [Referencia completa de comandos CLI](#9-referencia-completa-de-comandos-cli)
10. [Compatibilidad multi-agente (`npx skills add` y `CLAUDE.md`)](#10-compatibilidad-multi-agente-npx-skills-add-y-claudemd)
11. [Cómo publicar este repositorio en tu cuenta de GitHub](#11-cómo-publicar-este-repositorio-en-tu-cuenta-de-github)
12. [Preguntas frecuentes y solución de problemas](#12-preguntas-frecuentes-y-solución-de-problemas)

---

## 1. ¿Qué hace `skill-workflow` y qué problema resuelve?

Cuando trabajas con agentes de IA en varios repositorios a la vez, suelen repetirse los mismos accidentes:
- Editar o hacer commits directos sobre `main` (producción).
- Lanzarse a cambiar múltiples archivos o esquemas de BD sin un plan confirmado.
- Ejecutar scripts de `seed` de prueba contra una base de datos productiva.
- Copiar y pegar manualmente reglas (`AGENTS.md`, hooks, checklists) cada vez que empiezas un proyecto.

`skill-workflow` resuelve esto combinando **3 piezas** en un solo paquete instalable desde GitHub:

| Pieza | Qué hace | ¿Es automática? |
|---|---|---|
| **1. Regla global `always_on` + Skill** | Carga la Capa A en cada sesión de tus agentes y aporta la skill `skill-workflow` para inicializar o liberar a `main`. | **Sí**, actúa desde el primer turno. |
| **2. Hook `SessionStart`** | Al abrir o continuar un proyecto, revisa en segundo plano si hay una versión nueva en tu PC o en GitHub y **te avisa preguntando si deseas actualizar**. | **Sí**, se ejecuta 1 vez al iniciar sesión. |
| **3. CLI `init` / `status` / `log` / `guide` / `release` / `wiki` / `update` / `doctor`** | Blinda el repo por proyecto: autodetecta tu stack (`Node`, `Python`, `Go`, `Rust`), ofrece wizard en `init` (`--yes`/`-y` para omitirlo), crea `dev`, `AGENTS.md`, `docs/registro-cambios.md` (`swf log`), `.githooks/`, vista rápida (`swf status`), pre-release (`swf release`), ayuda Git/PR (`swf guide`) y memoria persistente opcional (`swf wiki`). | Se ejecuta cuando quieres blindar, consultar o liberar un repo. |

---

## 2. Requisitos previos

- **Node.js `>= 18.0.0`** (incluye `npx`; `skill-workflow` no usa dependencias externas de `npm`).
- **Git** instalado y accesible en terminal (`git --version`).
- *(Opcional)* **GitHub CLI (`gh`)** si deseas crear repositorios remotos desde la terminal con un comando.

---

## 3. Instalación rápida (paso a paso)

### Paso 1 — Instalación global única en tu computadora (obligatorio, 1 sola vez)

Ejecuta este comando en tu terminal:

```bash
npx --yes github:ysrael-rojas/skill-workflow#main install-global
```

> *(Opcional)* Si quieres tener los comandos cortos `skill-workflow` o `swf` disponibles en cualquier carpeta sin escribir `npx github:...` cada vez:
> ```bash
> npm install -g github:ysrael-rojas/skill-workflow#main
> skill-workflow install-global   # o: swf install-global
> ```

**¿Qué instala exactamente este paso en tu usuario (`~`)?**
- `~/.gemini/config/AGENTS.md` → inserta/actualiza la **Capa A** dentro de marcadores seguros (`<!-- skill-workflow:start -->`), sin borrar tus reglas personales previas.
- `~/.claude/CLAUDE.md` → se actualiza automáticamente si usas Claude Code (o si pasas `--with-claude`).
- `~/.gemini/config/skills/skill-workflow/` y `~/.agents/skills/skill-workflow/` → instala la **Agent Skill** completa con sus guías en `references/` para descubrimiento nativo en Antigravity (App, IDE, CLI) y compatibilidad multi-agente.
- `~/.skill-workflow/session-start-hook.mjs` y `meta.json` → script autocontenido de detección de versiones.
- `~/.gemini/config/hooks.json` → registra el hook `SessionStart` preservando cualquier otro hook que ya tuvieras.

**Con solo este Paso 1, el contrato ya funciona en cualquier carpeta o proyecto nuevo que abras.**

---

### Paso 2 — Inicializar un proyecto específico (opcional, recomendado para repos serios)

Cuando quieras que un repositorio concreto tenga **candados reales en Git**, perfil autodetectado y registro auditable compartido con tu equipo, entra a la carpeta del proyecto y corre:

```bash
npx --yes github:ysrael-rojas/skill-workflow#main init
```

En terminal interactiva (TTY), `swf init` lanza un **wizard breve** (Git si falta, CI/PR de GitHub, `gitGuide`, `CLAUDE.md` y LLM Wiki `repo`/`external`). Usa `--yes` (`-y`) para aplicar defaults sin preguntas, o `--init-git` si la carpeta aún no tiene Git.

**¿Qué crea en el repositorio?**
- `.agents/rules/contract.md` → copia local de la Capa A (para que cualquier compañero o clon tenga las reglas).
- `.agents/skill-workflow.json` → manifiesto con versión, repo origen y stack detectado.
- `AGENTS.md` → **Capa B** rellenada automáticamente con tus comandos de `lint`, `typecheck`, `test`, `build` y estado de BD (`N/A` si el proyecto no usa persistencia).
- `docs/registro-cambios.md` → tabla auditable para micro-cambios.
- `.githooks/pre-commit` y `.githooks/pre-push` → bloquean commits directos y `force-push` sobre `main` (si ya usas Husky, avisa sin romperlo).
- `.env.prod.example` → generado **solo** si el proyecto usa base de datos/persistencia (o si pasas `--with-env`).
- *(Opcionales con flags)* `CLAUDE.md` (`--with-claude`), plantilla de PR, GitHub Action protector de `main` y `.github/workflows/ci.yml` adaptado al stack (`--with-github`), y memoria persistente LLM Wiki (`--with-wiki --wiki-mode repo|external`).

---

## 4. Cómo funciona en el día a día (actúa solo)

**No necesitas recordar ni ejecutar ningún comando para trabajar cada día.** El flujo ocurre solo:

```text
Abres / continúas un proyecto con tu agente de IA
   │
   ├─► 1. Hook SessionStart (automático, 1 vez al inicio)
   │      ├─ Compara versión local vs global vs GitHub (caché 24h)
   │      └─ Si hay versión nueva: AVISA y PREGUNTA si deseas actualizar
   │
   ├─► 2. Regla global always_on (automática en cada sesión)
   │      ├─ Verifica si Git está iniciado, rama activa (dev, nunca main) y remoto GitHub
   │      └─ Clasifica tu petición (Triage):
   │           ├─ Micro-cambio (1-2 archivos simples) ──► Aplica en dev + verifica + registra en docs/registro-cambios.md
   │           └─ Cambio significativo (o duda)      ──► Investiga -> Pregunta -> Plan -> Espera TU confirmación -> Implementa en dev
   │
   └─► 3. Git Hooks locales y CLI diario (si corriste `init`)
          ├─ `pre-commit`: bloquea commits directos en main/master y secretos/archivos sensibles (incl. rutas UTF-8)
          ├─ `pre-push`: bloquea borrado o force-push sobre main/master
          ├─ `swf status`: resumen ejecutivo y siguiente paso recomendado
          ├─ `swf log`: registra micro-cambios en `docs/registro-cambios.md` (interactivo en TTY sin flags)
          ├─ `swf guide`: comandos listos para commit, push y PR (`[POST-MERGE]` incluido)
          ├─ `swf release`: checklist pre-release antes de promover `dev -> main`
          └─ `swf wiki`: memoria persistente opcional (13 subcomandos, modo `repo` o `external`)
```

---

## 5. Arquitectura en 2 capas (`Capa A` vs `Capa B`)

| Capa | Ubicación | Qué contiene | ¿Se sobrescribe al actualizar? |
|---|---|---|---|
| **Capa A (Núcleo Universal)** | `~/.gemini/config/AGENTS.md` y `.agents/rules/contract.md` | Reglas invariantes: ramas, triage, planificación previa, aislamiento de BD, secretos y chequeo Git/GitHub. | **Sí**, `install-global` / `update` la mantienen al día. |
| **Capa B (Perfil del Proyecto)** | `AGENTS.md` en la raíz de cada repo | Nombre del proyecto, comandos concretos (`lint`, `typecheck`, `test`, `build`) y BD `dev`/`prod` (o `N/A`). | **Nunca**, `update` jamás pisa tu configuración ni tu `docs/registro-cambios.md`. |

> **Excepciones en repositorios ajenos:** si colaboras en un proyecto externo que explícitamente trabaja directo en `main` y lo declara en su `AGENTS.md` local, el perfil local prevalece sobre la regla global.

---

## 6. Reglas del contrato (resumen práctico)

La especificación normativa completa vive en [CONTRACT.md](CONTRACT.md). En resumen:

1. **Ramas (`main` vs `dev` vs `hotfix/*`):**
   - `main` es producción: prohibido desarrollar o hacer commits directos aquí.
   - `dev` es desarrollo: todo cambio habitual parte y vive en `dev` (o sub-ramas `feat/*`, `fix/*` desde `dev`).
   - `hotfix/*` es solo para emergencias en producción cuando `dev` tiene trabajo incompleto: sale de `main`, entra por PR a `main` y requiere **back-merge obligatorio a `dev`**.
2. **Triage obligatorio antes de editar:**
   - **Micro-cambio:** typos, copy/textos, ajustes visuales menores, documentación (`README`, comentarios) o fix trivial de un test aislado en **1–2 archivos**, sin impacto en BD, APIs, auth, dependencias, `Dockerfile`, CI/CD ni `.env`. Se ejecuta en `dev`, se verifica lo mínimo aplicable y se anota en `docs/registro-cambios.md` (indicando rama/referencia, **nunca** el hash del propio commit para evitar bucles).
   - **Cambio significativo:** todo lo demás (**y cualquier caso donde haya duda**). Prohibido editar archivos antes de: (1) investigar en solo lectura, (2) resolver dudas con preguntas, (3) entregar plan escrito, y (4) recibir confirmación explícita.
3. **Aislamiento de BD, entornos y secretos (si el proyecto usa persistencia):**
   - `dev` y `prod` nunca comparten base de datos ni credenciales.
   - Todo script de seed debe abortar en `production`/`prod` y exigir una bandera explícita para operaciones destructivas.
   - Nunca versionar `.env` reales ni imprimir secretos/PII en logs.

---

## 7. Verificación de Git y GitHub

Tanto los comandos `init` / `doctor` como la skill del agente revisan automáticamente:

1. **¿Git está iniciado?** (`git rev-parse --is-inside-work-tree`)
   - Si no lo está, te avisa y ofrece inicializar con `git init -b main` (o seguir en local sin Git por ahora).
   - Si Git existe pero aún no tiene primer commit, lo detecta sin fallar y te indica crear `dev` tras el primer commit.
2. **¿Está conectado a GitHub?** (`git remote get-url origin`)
   - Si falta el remoto `origin`, muestra un aviso **no bloqueante** con los comandos sugeridos:
     ```bash
     gh repo create <nombre-repo> --private --source=. --remote=origin
     # o manualmente:
     git remote add origin https://github.com/<tu-usuario>/<nombre-repo>.git
     ```
   - **Seguridad:** ni el CLI ni el agente crearán repositorios ni ejecutarán `git push` sin tu confirmación explícita.

---

## 8. Actualizaciones automáticas y manuales

### ¿Cómo funciona la verificación automática al continuar un proyecto?
1. Cada vez que abres o continúas una sesión en tu agente, el hook **`SessionStart`** se ejecuta automáticamente (1 sola vez por sesión).
2. Compara 3 versiones:
   - Versión local del proyecto (`.agents/skill-workflow.json`), si el repo fue inicializado con `init`.
   - Versión global de tu PC (`~/.skill-workflow/meta.json`).
   - Versión publicada en GitHub (`package.json` en `main` de tu repo), usando un **caché local de 24 horas** (`~/.skill-workflow/update-check.json`) y un timeout corto de **2 segundos**.
3. **Offline-safe:** si estás sin internet o GitHub tarda, el hook falla en silencio (`{}`) sin frenar ni romper tu sesión.
4. **Control total:** si detecta una versión nueva, el agente **te avisa al inicio y te pregunta si deseas actualizar** (nunca modifica archivos del contrato sin tu visto bueno).

### ¿Qué comando ejecutar cuando quieras actualizar?

| Qué quieres actualizar | Comando | Qué toca / qué protege |
|---|---|---|
| **Tu instalación global** (reglas, skill y hook para todos tus proyectos) | `npx --yes github:ysrael-rojas/skill-workflow#main install-global` | Actualiza Capa A global, skill y hook `SessionStart`. Respeta el resto de tus archivos en `~/.gemini/` y `~/.claude/`. |
| **Un proyecto ya inicializado** (su copia local para equipo y hooks) | `npx --yes github:ysrael-rojas/skill-workflow#main update` | Actualiza `.agents/rules/contract.md`, `.githooks/*`, plantilla de PR y `protect-main-source.yml` si existen. **Jamás toca `AGENTS.md`, `docs/registro-cambios.md`, `.env.prod.example` ni `.github/workflows/ci.yml`.** |
| **Comprobar manualmente si hay nueva versión** | `npx --yes github:ysrael-rojas/skill-workflow#main check-update --force-refresh` | Solo lectura: muestra versión de CLI, global, proyecto y GitHub. |

---

## 9. Referencia completa de comandos CLI

```text
skill-workflow <comando> [opciones]   # o su alias corto: swf
```

> Consulta la guía práctica completa con subcomandos, flags y recetas paso a paso en [docs/guia-comandos.md](docs/guia-comandos.md).

| Comando | Descripción | Opciones principales |
|---|---|---|
| `install-global` | Instala Capa A global (`always_on`), Skill global y hook `SessionStart`. | `--repo <owner/repo>`, `--with-claude`, `--with-wiki`, `--no-wiki`, `--with-ui`, `--no-ui`, `--no-hook` / `--no-hooks`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `ui [subcmd]` | Gestiona el panel Sidecar UI interactivo **exclusivo para Antigravity** (grafo Git, Guía Git stepper, pill clicable `sidecar://skill-workflow/swf_panel/`). Subcomandos: `install`, `uninstall`, `status`. | `--home <dir>`, `--dry-run`, `--force`, `--color`, `--no-color`, `--json` |
| `uninstall-global` | Revierte limpiamente el bloque marcado en `AGENTS.md`/`CLAUDE.md`, `hooks.json`, skills y runtime de `~/.skill-workflow/` (preserva `wikis/`). | `--home <dir>`, `--dry-run`, `--json` |
| `init` | Inicializa el proyecto actual (`dev`, `AGENTS.md`, `docs/registro-cambios.md`, `.githooks/`, wizard en TTY). | `--yes` (`-y`), `--init-git`, `--force`, `--with-claude`, `--with-github`, `--with-env`, `--with-guide`, `--with-wiki`, `--no-wiki`, `--wiki-mode <repo\|external>`, `--no-hooks`, `--repo <owner/repo>`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `update` | Actualiza Capa A local y hooks gestionados (bloquea en `main`/`master` y protege JSON corrupto) sin pisar tu perfil, tu changelog, `docs/wiki/` ni `gitGuide`. | `--repo <owner/repo>`, `--home <dir>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `wiki [subcmd]` | Gestiona la memoria persistente opcional LLM Wiki (13 subcomandos: `init`, `status`, `context`, `lint`, `on`, `off`, `review`, `add`, `resolve`, `search`, `migrate`, `path`, `prune`). | `--mode`/`--to <repo\|external>`, `--title`, `--detail`, `--sources`, `--id`, `--note`, `--status`, `--query`, `--type <tipo>`, `--all`, `--force`, `--dry-run`, `--home <dir>`, `--color`, `--no-color`, `--json` |
| `status` | Resumen ejecutivo de 1 pantalla: rama, sync `dev`/`main`, cambios, seguridad, wiki y siguiente paso. | `--color`, `--no-color`, `--json`, `--home <dir>` |
| `guide [subcmd]` | Muestra ayuda guiada con colores únicos para commit, push y PR (consola `gh` + web GitHub). Subcomandos: `on`, `off`, `status`, `commit`, `push`, `pr`. | `--shell <ps\|bash>`, `--base <rama>`, `--type <tipo>`, `--scope <alcance>`, `--msg <texto>`, `--color`, `--no-color`, `--json` |
| `log` | Registra un micro-cambio en `docs/registro-cambios.md` (interactivo en TTY si faltan `--asked`/`--done`; bloquea en `main`/`master` sin `--ref`). | `--asked <texto>`, `--done <texto>`, `--files <a,b>`, `--ref <rama>`, `--date <fecha>`, `--dry-run`, `--color`, `--no-color`, `--json` |
| `commands` | Hoja de referencia rápida agrupada por escenario (alias: `list`, `cheat`). | `--color`, `--no-color`, `--json` |
| `doctor` | Audita Git, rama `dev`/`DETACHED HEAD`, remoto GitHub, `AGENTS.md`, hooks, `gitGuide`, wiki y versiones con sugerencias accionables. | `--online`, `--release`, `--run-tests`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `release` | Ejecuta el checklist pre-release de solo lectura antes de abrir PR hacia `main` (`--check` es alias compatible). | `--check`, `--run-tests`, `--online`, `--color`, `--no-color`, `--json`, `--home <dir>` |
| `check-update` | Compara versiones local, global y de GitHub. | `--force-refresh`, `--online`, `--repo <owner/repo>`, `--home <dir>`, `--color`, `--no-color`, `--json` |
| `help [cmd]` / `--help` | Muestra ayuda general o específica de un comando (`swf <cmd> --help`). | `-h` |
| `version` / `--version` | Muestra la versión instalada del CLI. | `-v` |

---

### Memoria persistente opcional — LLM Wiki (`swf wiki`)

Basada en el patrón **LLM Wiki**, permite mantener conocimiento estructural del proyecto (`index.md`, `architecture.md`, `decisions/README.md`, `gotchas.md`, `log.md`) sin mezclar micro-cambios (`docs/registro-cambios.md`).

- **Opt-in y cero overhead:** viene **desactivada por defecto** (0 archivos y 0 tokens extra). En terminal interactiva, `swf install-global` y `swf init` preguntan si deseas activarla; en CI o scripts usa `--with-wiki` / `--no-wiki` (y la skill opcional `llm-wiki` se instala solo si aceptas).
- **Dos modos:**
  - **`repo` (`docs/wiki/`):** se versiona en Git y se comparte con el equipo en PRs. Para prevenir *prompt injection* en repos clonados, `SessionStart` solo inyecta su `index.md` tras aprobar localmente el proyecto (`swf wiki init` / `swf wiki on`).
  - **`external` (`~/.skill-workflow/wikis/<slug>/`):** memoria privada registrada en `~/.skill-workflow/wikis/registry.json` sin crear ningún archivo dentro de repos de terceros o clientes.
- **Seguridad y preservación:** `swf wiki lint` y `.githooks/pre-commit` escanean posibles secretos; `SessionStart` acota el extracto (`<= 40` líneas / `2.5 KB`), escapa XML y lo marca como referencia no confiable; `swf uninstall-global` **preserva siempre** `~/.skill-workflow/wikis/`.
- **13 subcomandos:** `init`, `status`, `context`, `lint`, `on`, `off`, `review`, `add`, `resolve`, `search`, `migrate`, `path` y `prune`.

#### Receta diaria en chat con tu agente (LLM Wiki)
1. **Bootstrap (1ª vez):** *"Revisa el repo y haz bootstrap de la LLM Wiki (`architecture.md`, `index.md`, ADRs clave y `log.md`)."*
2. **Compilar al cerrar un cambio significativo:** *"Antes de cerrar, compila los cambios de arquitectura/decisiones/gotchas en la wiki y dime `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`."*
3. **Registrar ADR o gotcha puntual:** *"Crea el próximo ADR en `docs/wiki/decisions/` sobre `<decisión>`"* o ejecuta `swf wiki add` (interactivo en TTY) / `swf wiki resolve G-001`.
4. **Revisión Nivel 1 (periódica):** corre `swf wiki review` y pega el prompt en el chat (o pide: *"Revisa los ítems abiertos de `gotchas.md` y propón cuáles resolver o promover"*).
5. **Preferencias personales globales:** guárdalas en `~/.gemini/config/AGENTS.md` **fuera** del bloque `<!-- skill-workflow:start/end -->` (las notas del proyecto viven en la wiki, nunca duplicadas en preferencias globales).

---

## 10. Compatibilidad multi-agente (`npx skills add` y `CLAUDE.md`)

- **Antigravity (App / IDE / CLI):** usa `~/.gemini/config/AGENTS.md` (regla `always_on`), `~/.gemini/config/hooks.json` (`SessionStart`), `~/.gemini/config/skills/skill-workflow/` (skill global) y `.agents/rules/contract.md` + `~/.agents/skills/skill-workflow/`.
- **Claude Code:** pasa `--with-claude` en `install-global` (escribe `~/.claude/CLAUDE.md`) o en `init` (crea `CLAUDE.md` con `@AGENTS.md` para no duplicar reglas).
- **Instalación estándar de Skill vía Skills CLI (`skills.sh`):**
  ```bash
  npx skills add ysrael-rojas/skill-workflow -g -y
  ```
  Esto instala la skill `skills/skill-workflow/` en cualquier agente compatible con el estándar abierto de Agent Skills (Antigravity, Claude Code, OpenCode, Cursor, etc.).

---

## 11. Cómo publicar este repositorio en tu cuenta de GitHub (si haces un fork)

1. **Reemplaza `ysrael-rojas`** por tu usuario u organización real de GitHub en:
   - [package.json](package.json) (`repository.url`)
   - [src/constants.mjs](src/constants.mjs) (`DEFAULT_REPO`, o pasa `--repo <tu-usuario>/skill-workflow` al instalar)
   - [src/hooks/session-start-hook.mjs](src/hooks/session-start-hook.mjs) (fallback de `repo`)
   - [skills/skill-workflow/SKILL.md](skills/skill-workflow/SKILL.md) (`metadata.author`)
   - Este [README.md](README.md)
2. **Verifica que todas las pruebas pasan:**
   ```bash
   npm test
   ```
3. **Crea el repo y súbelo a GitHub** (respetando la rama `main` y creando `dev` para tus futuras mejoras):
   ```bash
   git init -b main
   git add .
   git commit -m "feat: initial release of skill-workflow v1.0.0"
   gh repo create skill-workflow --public --source=. --remote=origin --push
   git switch -c dev
   ```
4. **Cada vez que publiques una mejora nueva** en `skill-workflow`:
   - Trabaja en `dev`, incrementa `"version"` en `package.json` (ej. `1.0.0` → `1.1.0`), actualiza `skills/skill-workflow/SKILL.md` si aplica, mergea a `main` y haz `git push origin main` (conviene además crear un tag `git tag v1.1.0 && git push origin v1.1.0`).
   - Al día siguiente (o en la siguiente sesión tras vencer caché / al correr `check-update --force-refresh`), todos tus proyectos te avisarán automáticamente de la nueva versión.

---

## 12. Preguntas frecuentes y solución de problemas

- **¿Tengo que correr `skill-workflow init` en cada proyecto para que el flujo funcione?**
  No. Una vez que ejecutas `install-global`, tus agentes de IA aplican el flujo automáticamente en cualquier proyecto. `init` es opcional cuando quieres además los Git hooks locales (`.githooks/`), `AGENTS.md` autodetectado y `.agents/rules/contract.md` dentro del repo.

- **¿Qué pasa si mi proyecto no usa base de datos (es una librería, CLI o landing estática)?**
  `init` autodetecta si hay dependencias o archivos de persistencia. Si no los hay, rellena las líneas de BD en `AGENTS.md` con `N/A` y **no** genera `.env.prod.example`. La Sección 7 del contrato aplica solo cuando el proyecto gestiona persistencia o entornos.

- **¿Qué pasa si mi proyecto ya usa Husky (`.husky/`) o `core.hooksPath`?**
  `init` lo detecta automáticamente y **no sobrescribe** `core.hooksPath` para no romper tus hooks actuales; te muestra una advertencia para que decidas si integras las reglas manualmente.

- **¿El hook `SessionStart` requiere internet para funcionar?**
  No. Si estás offline, usa la caché local de 24 horas o la comparación entre versión del proyecto y versión global; si la red falla, termina silenciosamente con `{}` en menos de 2 segundos.

- **¿Cómo protejo `main` también en el servidor de GitHub (y no solo en local)?**
  En GitHub: **Settings → Branches → Add branch protection rule** para `main`: activa *Require a pull request before merging*, *Do not allow bypassing the above settings* y bloquea *force pushes*. Opcionalmente usa `init --with-github` para añadir un GitHub Action que rechace PRs hacia `main` que no vengan de `dev` o `hotfix/*` y un `.github/workflows/ci.yml` adaptado a tu stack.
