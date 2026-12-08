# Checklist de Promoción y Emergencias (`dev` → `main` y `hotfix/*`)

Usa este runbook cuando el usuario solicite liberar cambios a producción (`main`) o resolver una emergencia en producción.

---

## 1. Promoción estándar (`dev` → `main`)

1. **Verificar estado de Git y remoto:**
   - Confirmar rama `dev` actualizada y árbol limpio (`git status --short`).
   - Confirmar que existe remoto `origin` apuntando a GitHub si se trabajará por Pull Request.
2. **Verificaciones completas en `dev`:**
   - Ejecutar `lint`, `typecheck`, `test` (unitarios/integración/E2E) y `build` declarados en `AGENTS.md`.
   - Todas las comprobaciones deben terminar en verde.
3. **Respaldo previo de producción (si aplica BD/migraciones):**
   - Exigir confirmación de backup/snapshot verificado antes de tocar esquema en `prod`.
   - Confirmar que no se incluyen scripts de seed ni credenciales reales en el diff.
4. **Confirmación explícita del responsable:**
   - Presentar resumen de cambios, riesgos y resultado de las verificaciones.
   - Esperar aprobación explícita para hacer el merge/PR hacia `main`.
5. **Merge o Pull Request controlado:**
   - Preferir Pull Request en GitHub de `dev` hacia `main` (sin `--force`).
   - Si se hace merge local: `git switch main && git merge --no-ff dev` (el hook `pre-commit` lo permite porque proviene de `dev`).
6. **Post-release:**
   - Aplicar únicamente migraciones versionadas en producción (nunca `db:seed` de prueba).

---

## 2. Flujo de emergencia (`hotfix/*` → `main` → `dev`)

Usar solo si `main` falla en producción y `dev` contiene trabajo incompleto que no debe liberarse todavía:

1. Partir desde `main` actualizado:
   ```bash
   git switch main
   git pull --ff-only origin main
   git switch -c hotfix/<nombre-corto>
   ```
2. Aplicar el cambio mínimo necesario y correr verificaciones completas.
3. Abrir PR / merge controlado de `hotfix/<nombre-corto>` hacia `main` previa confirmación explícita.
4. **Back-merge obligatorio hacia `dev`:**
   ```bash
   git switch dev
   git merge --no-ff main
   ```
   Resolver conflictos si existen, correr pruebas en `dev` y limpiar la rama `hotfix/<nombre-corto>`.
