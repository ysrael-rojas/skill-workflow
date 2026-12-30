---
name: spec-and-slice
description: "Trigger: spec-and-slice, nueva funcionalidad, nuevo modulo, software nuevo, spec, vertical slice, SDD ligero. Diseña specs verificables con 1 o 2 puertas y slices ejecutables."
license: MIT
metadata:
  author: "ysrael-rojas"
  version: "1.8.0"
---

## Activation Contract

Activa esta skill cuando el usuario pida:
- Crear un software nuevo, módulo nuevo o funcionalidad significativa (**3+ archivos**, lógica de negocio, BD, auth, contratos o decisiones acopladas).
- Definir el alcance (**WHAT/WHY**) antes de planear archivos y tareas técnicas.
- Dividir un spec aprobado en *vertical slices* ejecutables con **Orchestrator** o **`/swarm`**.

No la actives para preguntas de solo lectura ni para micro-cambios de 1–2 archivos sin riesgo.

## Hard Rules

- **Prohibido editar código operativo** antes de recibir confirmación explícita en las puertas requeridas.
- **Anti-validación en la primera frase:** no abras con elogios vacíos (*"buena idea"*, *"me encanta"*). Abre con **(1)** un resumen en 1 oración de lo entendido y **(2)** la objeción, riesgo o vacío más fuerte que detectes en la premisa.
- **Verifica versiones reales:** lee `package.json`, lockfiles o manifiestos locales antes de consultar documentación externa o proponer APIs.
- **Consulta memoria previa:** si existe `docs/wiki/` (o wiki externa), lee `index.md`, `decisions/` y `gotchas.md` relevantes antes de redactar el spec.
- **Persistencia fuera de `docs/wiki/`:** guarda cada spec en `docs/specs/YYYY-MM-DD-<slug>.md` (modo `repo`) o en `~/.skill-workflow/wikis/<slug>/specs/` (modo `external`), usando `references/spec-template.md`.
- **Autoría Git humana:** nunca incluyas `Co-Authored-By` de IA ni pies de herramienta en commits o PRs.

## Flujo de 1 puerta vs. 2 puertas

| Carril | Cuándo aplica | Secuencia |
|---|---|---|
| **Mediano (`gates: 1`)** | 3+ archivos o lógica acotada sin decisiones irreversibles ni cambios críticos de BD/auth. | Investigar → preguntas → guardar Spec compacto + tareas/*slices* juntos (`status: draft`) → **1 confirmación** → implementar (`status: in-progress`) → verificar → `status: done`. |
| **Grande (`gates: 2`)** | Software nuevo, módulo nuevo, BD/auth/contratos o decisiones acopladas/irreversibles. | **Puerta 1:** investigar → preguntas → guardar Spec WHAT/WHY (`status: draft`, sin detalle técnico) → aprobar (`status: approved`). **Puerta 2:** desdoblar en tareas/*slices* y plan de archivos → aprobar → implementar (`status: in-progress`) → verificar → `status: done` + compilar lo duradero en `docs/wiki/`. |

## Las 4 preguntas verificables y `decision-challenge`

Antes de cerrar el spec, responde con claridad:
1. **¿Qué puede hacer el usuario/cliente?**
2. **¿Qué resultado verificable obtiene?**
3. **¿Qué invariantes, permisos o compatibilidad debe respetar?**
4. **¿Cómo se prueba cada criterio?**

Para cambios irreversibles (migraciones destructivas, auth/seguridad, arquitectura costosa), añade un micro-check explícito **`decision-challenge`**: lista los supuestos críticos, qué evidencia los respalda y emite un veredicto **`proceed | hold | stop`**.

## Oráculo verificable por capa

- **Fronteras y datos:** tipos estrictos y validación en runtime (schemas) + migraciones versionadas aisladas de `prod`.
- **Lógica de negocio, CLI y APIs:** *vertical slices* con TDD (`Red → Green → Refactor`) sobre la interfaz pública.
- **UI web:** verificación visual real en navegador; en **mobile**, tests CLI de lógica/widgets + validación manual en emulador/dispositivo.

## Ejecución post-aprobación (Orchestrator vs. `/swarm`)

Al recibir la aprobación final, ofrece explícitamente cómo ejecutar:
- **Orchestrator (default):** slices secuenciales en `dev` dentro del mismo chat.
- **`/swarm` (paralelo bajo demanda):** solo si existen `>= 2` slices independientes sin solapamiento de archivos. Entrega el comando listo para copiar apuntando al spec guardado:
  ```text
  /swarm implementa el spec docs/specs/YYYY-MM-DD-<slug>.md siguiendo sus slices y pasa clean-code-review + verificación completa
  ```

### Plantilla de brief para cada worker de `/swarm`
- **Propiedad exclusiva:** rutas exactas que puede crear/editar (cero solapamiento).
- **Criterios del Spec:** IDs o ítems exactos que debe cumplir.
- **Gotchas y Clean Code:** invariantes aplicables de `docs/wiki/gotchas.md` y cumplimiento de la regla global Clean Code.
- **Revisión:** asignar un worker revisor independiente (`clean-code-review`) que apruebe solo con **`0 Blockers`**.

## References

- `references/spec-template.md` — plantilla de 1 página con frontmatter `status`, `gates`, `tier` y los 5 bloques estándar.
