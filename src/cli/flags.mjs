export const FLAG_DESCRIPTIONS = {
  repo: { value: '<owner/repo>', desc: 'Repositorio GitHub origen (ej. miusuario/skill-workflow).' },
  home: { value: '<dir>', desc: 'Directorio HOME alternativo (útil para pruebas).' },
  'dry-run': { value: null, desc: 'Simula los cambios sin escribir ni borrar archivos.' },
  force: { value: null, desc: 'Sobrescribe plantillas existentes en init.' },
  yes: { value: null, desc: 'Acepta opciones por defecto sin prompts interactivos (también -y).' },
  'init-git': { value: null, desc: 'Inicializa Git con rama "main" si la carpeta no es repo.' },
  'with-claude': { value: null, desc: 'Genera o actualiza también configuración para Claude Code.' },
  'with-github': { value: null, desc: 'Agrega plantilla de PR, protect-main-source y ci.yml por stack.' },
  'with-env': { value: null, desc: 'Genera .env.prod.example aunque no se detecte BD.' },
  'with-guide': { value: null, desc: 'Activa el modo guía Git/PR automático desde init (por defecto apagado).' },
  'with-wiki': { value: null, desc: 'Activa/instala el módulo opcional de memoria persistente (LLM Wiki).' },
  'no-wiki': { value: null, desc: 'Omite o desactiva la instalación del módulo opcional LLM Wiki.' },
  'with-ui': { value: null, desc: 'Instala el panel UI interactivo exclusivo para Antigravity.' },
  'no-ui': { value: null, desc: 'Omite o desinstala el panel UI interactivo de Antigravity.' },
  'wiki-mode': { value: '<repo|external>', desc: 'Modo de almacenamiento de la wiki en init (repo en docs/wiki/ o external).' },
  mode: { value: '<repo|external>', desc: 'Modo de almacenamiento de la wiki (repo en docs/wiki/ o external).' },
  to: { value: '<repo|external>', desc: 'Modo destino para migrar la wiki (repo o external).' },
  title: { value: '<texto>', desc: 'Título conciso del gotcha, contradicción o fricción.' },
  detail: { value: '<texto>', desc: 'Descripción detallada del hallazgo y su impacto.' },
  sources: { value: '<lista>', desc: 'Rutas de archivos fuente separadas por coma.' },
  id: { value: '<G-NNN>', desc: 'Identificador del gotcha (ej. G-001).' },
  note: { value: '<texto>', desc: 'Nota breve de resolución o promoción.' },
  status: { value: '<resolved|promoted>', desc: 'Estado final del gotcha (por defecto: resolved).' },
  query: { value: '<texto>', desc: 'Texto a buscar en los archivos Markdown de la wiki.' },
  all: { value: null, desc: 'Incluye ítems resueltos y promovidos en swf wiki review.' },
  'no-hooks': { value: null, desc: 'No crea ni configura .githooks/ en init (en install-global equivale a --no-hook).' },
  'no-hook': { value: null, desc: 'No registra el hook SessionStart en install-global.' },
  'force-refresh': { value: null, desc: 'Fuerza consulta en vivo a GitHub ignorando caché.' },
  online: { value: null, desc: 'Fuerza consulta en vivo a GitHub.' },
  release: { value: null, desc: 'Ejecuta el checklist pre-release (atajo de "swf release --check").' },
  check: { value: null, desc: 'Verifica el checklist pre-release sin modificar nada.' },
  'diff-only': { value: null, desc: 'Analiza solo el git diff y el tier de riesgo sin ejecutar comandos shell (reporta checks como NOT RUN).' },
  timeout: { value: '<ms>', desc: 'Tiempo máximo en milisegundos por comando de verificación (por defecto: 120000).' },
  'no-cache': { value: null, desc: 'No guarda evidencia local en .git/swf-verify-last.json.' },
  'run-tests': { value: null, desc: 'Ejecuta la suite de tests (npm test) durante el chequeo pre-release.' },
  shell: { value: '<ps|bash>', desc: 'Sintaxis de comandos generados (autodetección por SO).' },
  base: { value: '<rama>', desc: 'Rama destino del Pull Request (ej. main o dev).' },
  type: { value: '<tipo>', desc: 'Tipo Conventional Commit (feat, fix, docs, test, ci, chore, refactor).' },
  scope: { value: '<alcance>', desc: 'Alcance opcional del commit (ej. cli, auth).' },
  msg: { value: '<mensaje>', desc: 'Mensaje personalizado del commit.' },
  asked: { value: '<texto>', desc: 'Qué se pidió implementar (obligatorio en log).' },
  done: { value: '<texto>', desc: 'Qué se hizo realmente y verificación (obligatorio en log).' },
  files: { value: '<lista>', desc: 'Archivos modificados separados por coma (opcional; se autodetectan).' },
  ref: { value: '<rama>', desc: 'Rama o referencia legible para la fila (opcional; usa rama actual).' },
  date: { value: '<YYYY-MM-DD HH:mm>', desc: 'Fecha/hora personalizada para la fila (opcional).' },
  color: { value: null, desc: 'Fuerza colores ANSI en terminal.' },
  'no-color': { value: null, desc: 'Desactiva colores ANSI en terminal.' },
  json: { value: null, desc: 'Salida estructurada en JSON (sin colores).' },
  help: { value: null, desc: 'Muestra esta ayuda.' },
  version: { value: null, desc: 'Muestra la versión instalada.' }
};

export const VALUE_FLAGS = new Set(
  Object.entries(FLAG_DESCRIPTIONS)
    .filter(([, meta]) => meta.value !== null)
    .map(([name]) => name)
);

export const ALL_KNOWN_FLAGS = new Set(Object.keys(FLAG_DESCRIPTIONS));

export const GLOBAL_ALLOWED_FLAGS = new Set(['help', 'version', 'color', 'no-color']);
