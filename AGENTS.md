# Reglas de trabajo del proyecto (`skill-workflow`)

Este repositorio sigue el **Contrato Universal de Desarrollo de Software (`skill-workflow`)**.

## Perfil del Proyecto (Capa B)
- **Versión del contrato inicializada:** `1.0.0`
- **Rama de producción:** `main` (prohibido desarrollar o commitear directo aquí).
- **Rama de desarrollo:** `dev` (todo cambio parte y vive aquí; emergencias vía `hotfix/*`).
- **Registro de micro-cambios:** `docs/registro-cambios.md` (y Engram si aplica).
- **Entorno y BD `dev`:** N/A (este proyecto no gestiona base de datos).
- **Entorno y BD `prod`:** N/A (sin base de datos de producción).
- **Salvaguarda de seed:** N/A (sin scripts de seed).

## Comandos de verificación obligatorios
- Lint: `N/A (configurar si se agrega linter)`
- Typecheck: `N/A`
- Tests: `npm test`
- Build: `N/A`

## Reglas operativas resumidas
1. Comprobar Git, remoto en GitHub y rama activa (`dev`, nunca `main`) antes de editar.
2. **Micro-cambio** (1–2 archivos, copy/estilo/typo/docs o test aislado sin tocar BD, contratos, dependencias, CI/CD, permisos ni lógica crítica): implementar en `dev`, verificar y anotar en `docs/registro-cambios.md`.
3. **Cambio significativo** (cualquier otro caso o duda): investigar en solo lectura, hacer todas las preguntas necesarias, presentar plan y **esperar confirmación explícita** antes de tocar código.
4. Si aplica persistencia: nunca correr seeds ni resets destructivos contra `prod`, ni versionar secretos.

## Referencia local del contrato
- Reglas completas (Capa A): `.agents/rules/contract.md`
