---
name: debug
description: "Trigger: debug, bug, error, fallo, crash, regresion, test roto, flaky, causa raiz. Diagnostica reproduciendo y aislando la causa raiz antes de parchear."
license: MIT
metadata:
  author: "ysrael-rojas"
  version: "1.8.0"
---

## Activation Contract

Activa esta skill cuando algo falle (test rojo o *flaky*, crash, excepción, resultado incorrecto o regresión) y debas encontrar y corregir la causa real sin parchear síntomas.

No la actives para features nuevas (`spec-and-slice`) ni para auditorías de seguridad preventivas (`security-audit`).

## Hard Rule

> **Prohibido editar código de producción antes de reproducir, aislar y confirmar la causa raíz.** Un síntoma que desaparece con un parche adivinado suele haberse movido, no resuelto.

## Ciclo obligatorio

1. **Reproducir:** ejecuta el comando mínimo o caso exacto que muestra el fallo y observa la salida real (stack trace, código de salida, input/output). Si es *flaky*, acota las condiciones (orden, tiempo, estado compartido).
2. **Aislar:** reduce el problema al archivo, función o frontera más pequeña; revisa `git diff` / `git log` reciente y `docs/wiki/gotchas.md` si la wiki está activa.
3. **Confirmar la causa raíz:** formula una hipótesis falsable y pruébala con evidencia (log puntual, inspección de datos o test aislado). Nombra en 1 frase exacta *por qué* ocurre el fallo.
4. **Test que falla (regresión):** escribe o ajusta un test mínimo que reproduzca la causa exacta y falle antes del arreglo (salvo si el entorno no admite test automatizado, indicando por qué).
5. **Fix mínimo:** aplica la corrección más pequeña y limpia en la causa raíz (sin refactors ajenos al fallo).
6. **Verificar en verde:** ejecuta el test de regresión y las verificaciones relevantes del proyecto.

## Cierre al *Compounding Loop*

Tras resolver un bug no trivial, promueve la lección al nivel más alto posible:
1. **Test de regresión** (prioridad máxima).
2. **Check estático / regla de linter** (si es un invariante estructural).
3. **Nota en `docs/wiki/gotchas.md`** (vía `swf wiki add --type gotcha ...`, solo si no es automatizable).

## Output Contract

Reporta de forma concisa:
- **Causa raíz confirmada** (1–2 líneas con `archivo:línea`).
- **Evidencia** de reproducción antes y después.
- **Test de regresión** añadido y comandos ejecutados con resultado real.
- **Wiki / Compounding:** `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`.
