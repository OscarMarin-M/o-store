---
name: session-close
description: Cierre de sesión de O-stores. Actualiza CLAUDE.md, docs/decisiones y la memoria del proyecto con lo que cambió. Usar cuando Oscar diga que termina la sesión o pida cerrar, y después de cada git push a main (un hook lo recuerda).
---

# Cierre de sesión

Objetivo: que la próxima sesión empiece sabiendo dónde quedó el proyecto sin releer la conversación.

## Pasos

1. Ver qué cambió: `git status --short` y `git log --oneline -10`. No releer archivos.
2. Anotar lo que cambió, cada cosa en su sitio:
   - **Decisiones** (qué se decidió, fecha y motivo): en el archivo de su tema de `docs/decisiones/`, sustituyendo la línea vieja si la contradice. Problemas del equipo resueltos: `docs/entorno.md`.
3. Actualizar `CLAUDE.md`, que se carga entero en cada sesión y debe quedar por debajo de unos 15 KB:
   - **Estado**: qué queda pendiente de Oscar y de Claude. Lo terminado se quita de la lista, no se acumula.
   - **Stack / Comandos / Arquitectura / Reglas de datos**: solo si en la sesión se decidió o cambió algo de eso.
   Una regla solo sube a `CLAUDE.md` si hace falta en cualquier tarea. El historial está en git.
4. Actualizar la memoria siguiendo la skill `project-memory`: preferencias o correcciones nuevas de Oscar, referencias externas nuevas, y limpieza de entradas obsoletas.
5. Si `CLAUDE.md` o `docs/` cambiaron, dejarlo en un commit propio (`docs: actualizar estado del proyecto`). No hacer push sin que Oscar lo pida.
6. Responder a Oscar en pocas líneas: qué quedó hecho, qué sigue y qué se guardó en memoria.

## Cuándo no hace falta

Si desde el último cierre no hubo cambios de código, decisiones ni preferencias nuevas, decirlo en una línea y no tocar nada.
