export const POLL_MS = 2500;
export const HIDDEN_POLL_MS = 30000;

export const TAB_GROUPS = {
  flow: [
    { id: 'graph', label: 'Grafo' },
    { id: 'guide', label: 'Guía Git' },
    { id: 'log', label: 'Micro-log' }
  ],
  quality: [
    { id: 'doctor', label: 'Auditoría' },
    { id: 'wiki', label: 'Wiki' },
    { id: 'commands', label: 'Comandos' }
  ]
};

export const ALL_TABS = Object.values(TAB_GROUPS).flatMap((group) => group.map((item) => item.id));
export const GROUP_ORDER = Object.keys(TAB_GROUPS);

const rawSearch = (
  typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' &&
  window.__ANTIGRAVITY_SIDECAR_SEARCH__
) || location.search;

export const urlParams = new URLSearchParams(rawSearch);

export function currentConversationId() {
  return window.sidecar?.conversationId || urlParams.get('conversationId') || '';
}

export const state = {
  cwd: urlParams.get('cwd') || '',
  group: 'flow',
  tab: 'graph',
  lastTabByGroup: { flow: 'graph', quality: 'doctor' },
  etag: '',
  snap: null,
  selectedNodeId: null,
  guide: null,
  guideOpenStep: null,
  guideFiltersOpen: false,
  guideFilters: { shell: '', base: '', type: '', scope: '', msg: '' },
  doctorMode: 'doctor',
  doctorOnline: false,
  doctorData: null,
  releaseData: null,
  changelog: null,
  wiki: null,
  wikiQuery: '',
  commands: null,
  commandQuery: ''
};

export function groupOfTab(tabId) {
  for (const [groupName, items] of Object.entries(TAB_GROUPS)) {
    if (items.some((item) => item.id === tabId)) return groupName;
  }
  return 'flow';
}

const requestSequences = new Map();

export function nextRequestId(channel) {
  const nextId = (requestSequences.get(channel) || 0) + 1;
  requestSequences.set(channel, nextId);
  return nextId;
}

export function isLatestRequest(channel, requestId) {
  return requestSequences.get(channel) === requestId;
}
