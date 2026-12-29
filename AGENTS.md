# Reglas de trabajo del proyecto (`skill-workflow`)

Este repositorio sigue el **Contrato Universal de Desarrollo de Software (`skill-workflow`)**.

## Perfil del Proyecto (Capa B)
- **Versión del contrato inicializada:** `1.0.0`
- **Rama de producción:** `main` (prohibido desarrollar o commitear directo aquí).
- **Rama de desarrollo:** `dev` (todo cambio parte y vive aquí; emergencias vía `hotfix/*`).
- **Registro de micro-cambios:** `docs/registro-cambios.md` (solo micro-cambios; arquitectura, ADRs y gotchas viven en la LLM Wiki).
- **Memoria persistente:** LLM Wiki (`docs/wiki/`, modo `repo`).
- **Entorno y BD `dev`:** N/A (este proyecto no gestiona base de datos).
- **Entorno y BD `prod`:** N/A (sin base de datos de producción).
- **Salvaguarda de seed:** N/A (sin scripts de seed).

## Comandos de verificación obligatorios
- Lint: `npm run check`
- Typecheck: `N/A`
- Tests: `npm test`
- Build: `N/A`

## Comandos frecuentes (`swf`)
- `swf status` — Resumen ejecutivo de rama, sync, cambios, seguridad y siguiente paso.
- `swf commands` — Referencia rápida agrupada por escenario.
- `swf guide` — Comandos recomendados de commit, push y PR (consola y web).
- `swf log --asked "..." --done "..."` — Registra un micro-cambio en `docs/registro-cambios.md`.
- `swf doctor` — Audita estado de Git, hooks, Capa A/B y versiones con sugerencias.
- `swf release --check` — Checklist pre-release antes de abrir PR hacia `main`.
- `swf wiki status` / `swf wiki lint` / `swf wiki search` — Estado, auditoría y búsqueda en la LLM Wiki del proyecto.
- `swf update` — Actualiza Capa A local y hooks gestionados sin tocar este archivo.

## Reglas operativas resumidas
1. Comprobar Git, remoto en GitHub y rama activa (`dev`, nunca `main`) antes de editar.
2. **Micro-cambio** (1–2 archivos, copy/estilo/typo/docs o test aislado sin tocar BD, contratos, dependencias, CI/CD, permisos ni lógica crítica): implementar en `dev`, verificar y anotar en `docs/registro-cambios.md`.
3. **Cambio significativo** (cualquier otro caso o duda): investigar en solo lectura, hacer todas las preguntas necesarias, presentar plan y **esperar confirmación explícita** antes de tocar código.
4. Si aplica persistencia: nunca correr seeds ni resets destructivos contra `prod`, ni versionar secretos.

<!-- skill-workflow:wiki:start -->
## Memoria del proyecto (LLM Wiki)
- **Índice:** `docs/wiki/index.md` (fuente de verdad estructural; micro-cambios siguen yendo solo a `docs/registro-cambios.md`).
- **Lectura:** antes de cambios significativos o bugs complejos, revisa `index.md` y sus páginas relevantes.
- **Compilación:** al cerrar cambios significativos o bugs no triviales, actualiza la wiki si cambió arquitectura, decisiones o gotchas, registra en `docs/wiki/log.md` y declara `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`.
- **Precedencia e higiene:** el código fuente e historial Git prevalecen sobre notas antiguas; nunca guardar secretos ni PII en la wiki.
<!-- skill-workflow:wiki:end -->

## Referencia local del contrato
- Reglas completas (Capa A): `.agents/rules/contract.md`

