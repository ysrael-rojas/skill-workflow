---
title: "<Título corto>"
status: draft        # draft | approved | in-progress | done
gates: 1             # 1 (mediano) | 2 (grande/arquitectónico)
tier: 1              # 0 (bajo) | 1 (estándar) | 2 (alto: BD/auth/CI/contratos)
updated: YYYY-MM-DD
---
# Spec — <Título corto>

## 1. Objetivo
Qué problema resuelve, para quién y por qué ahora (1–3 líneas).

## 2. Contratos I/O y supuestos
- Entradas, salidas, esquemas o interfaces públicas afectadas.
- Versiones reales verificadas en manifiestos/lockfiles.
- Impacto en BD / migraciones / compatibilidad hacia atrás (`N/A` si no aplica).

## 3. Casos borde e invariantes
- Errores esperados, permisos, concurrencia, estados vacíos y límites.
- Reglas de `docs/wiki/gotchas.md` o ADRs que aplican.

## 4. No-objetivos
Qué queda explícitamente fuera de esta entrega para evitar *scope creep*.

## 5. Criterios de aceptación testeables
- [ ] CA-1: <condición observable y cómo se prueba>
- [ ] CA-2: <condición observable y cómo se prueba>

## Decision challenge (solo si Tier 2 / irreversible)
- **Supuesto crítico:** ...
- **Veredicto:** `proceed | hold | stop`

## Plan de slices / tareas (Puerta 2 si `gates: 2`)
- [ ] Slice 1 — `<archivos exclusivos>` · verificación: `<comando o prueba>`
- [ ] Slice 2 — `<archivos exclusivos>` · verificación: `<comando o prueba>`
- [ ] Cierre — verificación completa (`lint`, `typecheck`, `test`, `build`), `status: done` y compilación a `docs/wiki/` si aplica.
