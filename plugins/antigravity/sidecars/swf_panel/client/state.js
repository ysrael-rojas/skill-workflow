((swf) => {
  const POLL_MS = 2500;
  const HIDDEN_POLL_MS = 30000;

  const TAB_GROUPS = {
    flow: [
      { id: 'graph', label: 'Grafo' },
      { id: 'guide', label: 'Guía Git' },
      { id: 'log', label: 'Registro' }
    ],
    quality: [
      { id: 'doctor', label: 'Auditoría' },
      { id: 'wiki', label: 'Wiki' },
      { id: 'commands', label: 'Comandos' }
    ]
  };

  const ALL_TABS = Object.values(TAB_GROUPS).flatMap((group) => group.map((item) => item.id));
  const GROUP_ORDER = Object.keys(TAB_GROUPS);

  const rawSearch = (
    typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' &&
    window.__ANTIGRAVITY_SIDECAR_SEARCH__
  ) || location.search;

  const urlParams = new URLSearchParams(rawSearch);

  function currentConversationId() {
    return window.sidecar?.conversationId || urlParams.get('conversationId') || '';
  }

  const state = {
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
    verifyData: null,
    verifyRunning: false,
    releaseData: null,
    logMode: 'micro',
    specsData: null,
    changelog: null,
    wiki: null,
    wikiQuery: '',
    commands: null,
    commandQuery: ''
  };

  function groupOfTab(tabId) {
    for (const [groupName, items] of Object.entries(TAB_GROUPS)) {
      if (items.some((item) => item.id === tabId)) return groupName;
    }
    return 'flow';
  }

  const requestSequences = new Map();

  function nextRequestId(channel) {
    const nextId = (requestSequences.get(channel) || 0) + 1;
    requestSequences.set(channel, nextId);
    return nextId;
  }

  function isLatestRequest(channel, requestId) {
    return requestSequences.get(channel) === requestId;
  }

  swf.stateMod = {
    POLL_MS,
    HIDDEN_POLL_MS,
    TAB_GROUPS,
    ALL_TABS,
    GROUP_ORDER,
    urlParams,
    currentConversationId,
    state,
    groupOfTab,
    nextRequestId,
    isLatestRequest
  };
})(swf);
