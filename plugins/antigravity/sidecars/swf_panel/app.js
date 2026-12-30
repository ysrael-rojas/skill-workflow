((swf) => {
  const { apiGet, apiGetLatest, apiPost, withQuery } = swf.api;
  const { $, isTypingInForm, showErrorToast, showToast, syncScheme } = swf.dom;
  const {
    ALL_TABS,
    HIDDEN_POLL_MS,
    POLL_MS,
    TAB_GROUPS,
    groupOfTab,
    state,
    urlParams
  } = swf.stateMod;
  const { renderCommandsTab } = swf.views.commands;
  const { renderDoctorTab } = swf.views.doctor;
  const { renderGraphTab } = swf.views.graph;
  const { renderGuideTab } = swf.views.guide;
  const { bindGroupTabs, renderHeader, renderSubtabs } = swf.views.header;
  const { renderLogTab } = swf.views.log;
  const { renderWikiTab } = swf.views.wiki;

  syncScheme();
  new MutationObserver(syncScheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style']
  });

  function setLiveStatus(isOnline) {
    $('live').classList.toggle('stale', !isOnline);
    $('live-label').textContent = isOnline ? 'Live' : 'Offline';
  }

  function renderCurrentGraph() {
    renderGraphTab({
      onOpenCommitGuide: () => openGuideStep('commit'),
      onNavigateAction: (action) => {
        if (action.step) openGuideStep(action.step);
        else if (action.mode) openDoctorMode(action.mode);
        else setActiveTab(action.tab);
      }
    });
  }

  async function pollState({ force = false, backgroundPoll = false } = {}) {
    try {
      const extra = !force && state.etag ? { etag: state.etag } : {};
      const { stale, data } = await apiGetLatest('state', withQuery('/api/state', extra), { backgroundPoll });
      if (stale) return;
      setLiveStatus(true);

      if (data.unchanged) return;
      state.etag = data.etag || '';
      if (data.needsProject) {
        state.snap = data;
        state.cwd = '';
        renderHeader({ onSwitchProject: handleSwitchProject });
        return;
      }
      state.cwd = data.cwd || state.cwd;
      state.snap = data;
      renderHeader({ onSwitchProject: handleSwitchProject });
      renderSubtabs((id) => setActiveTab(id));
      if (state.tab === 'graph' && !isTypingInForm()) renderCurrentGraph();
    } catch {
      setLiveStatus(false);
    }
  }

  async function refreshGuide() {
    if (!state.cwd) return;
    try {
      const { stale, data } = await apiGetLatest('guide', withQuery('/api/guide', state.guideFilters));
      if (stale) return;
      state.guide = data.guide || null;
      renderGuideTab({ onRefresh: refreshGuide, onPollState: () => pollState({ force: true }) });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function refreshVerify() {
    if (!state.cwd) return;
    try {
      const { stale, data } = await apiGetLatest('doctor', withQuery('/api/verify'));
      if (stale) return;
      state.verifyData = data;
      renderDoctorTab({ onRefresh: refreshDoctor, onRunVerify: runVerifyFull });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function runVerifyFull() {
    if (!state.cwd || state.verifyRunning) return;
    state.verifyRunning = true;
    renderDoctorTab({ onRefresh: refreshDoctor, onRunVerify: runVerifyFull });
    try {
      const data = await apiPost('/api/verify/run', { cwd: state.cwd, confirm: true });
      state.verifyData = data;
      showToast(data.ok ? 'Verify en verde' : 'Verify falló');
      await pollState({ force: true });
    } catch (err) {
      showErrorToast(err.message);
    } finally {
      state.verifyRunning = false;
      renderDoctorTab({ onRefresh: refreshDoctor, onRunVerify: runVerifyFull });
    }
  }

  async function refreshDoctor() {
    if (!state.cwd) return;
    const mode = state.doctorMode;
    if (mode === 'verify') {
      await refreshVerify();
      return;
    }
    try {
      const endpoint = mode === 'release' ? '/api/release' : '/api/doctor';
      const { stale, data } = await apiGetLatest(
        'doctor',
        withQuery(endpoint, { online: state.doctorOnline ? '1' : '0' })
      );
      if (stale) return;
      if (mode === 'release') state.releaseData = data;
      else state.doctorData = data;
      renderDoctorTab({ onRefresh: refreshDoctor, onRunVerify: runVerifyFull });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function refreshSpecs() {
    if (!state.cwd) return;
    try {
      const { stale, data } = await apiGetLatest('specs', withQuery('/api/specs'));
      if (stale) return;
      state.specsData = data;
      renderLogTab({
        onRefresh: refreshChangelog,
        onPollState: () => pollState({ force: true }),
        onSwitchLogMode: switchLogMode
      });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  function switchLogMode(mode) {
    state.logMode = mode === 'specs' ? 'specs' : 'micro';
    if (state.logMode === 'specs') void refreshSpecs();
    else void refreshChangelog();
  }

  async function refreshChangelog() {
    if (!state.cwd) return;
    if (state.logMode === 'specs') {
      await refreshSpecs();
      return;
    }
    try {
      const { stale, data } = await apiGetLatest('changelog', withQuery('/api/changelog'));
      if (stale) return;
      state.changelog = data;
      renderLogTab({
        onRefresh: refreshChangelog,
        onPollState: () => pollState({ force: true }),
        onSwitchLogMode: switchLogMode
      });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function refreshWiki() {
    if (!state.cwd) return;
    try {
      const { stale, data } = await apiGetLatest('wiki', withQuery('/api/wiki', { query: state.wikiQuery }));
      if (stale) return;
      state.wiki = data;
      renderWikiTab({ onRefresh: refreshWiki, onPollState: () => pollState({ force: true }) });
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function refreshCommands() {
    try {
      const { stale, data } = await apiGetLatest('commands', '/api/commands');
      if (stale) return;
      state.commands = data;
      renderCommandsTab();
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  async function loadTab(tabId) {
    switch (tabId) {
      case 'graph': renderCurrentGraph(); break;
      case 'guide': await refreshGuide(); break;
      case 'log': await refreshChangelog(); break;
      case 'doctor': await refreshDoctor(); break;
      case 'wiki': await refreshWiki(); break;
      case 'commands':
        if (!state.commands) await refreshCommands();
        else renderCommandsTab();
        break;
    }
  }

  function setActiveTab(tabId, { load = true } = {}) {
    const nextTab = ALL_TABS.includes(tabId) ? tabId : 'graph';
    const nextGroup = groupOfTab(nextTab);
    state.tab = nextTab;
    state.group = nextGroup;
    state.lastTabByGroup[nextGroup] = nextTab;

    document.querySelectorAll('.tab[data-group]').forEach((button) => {
      const active = button.dataset.group === nextGroup;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    renderSubtabs((id) => setActiveTab(id));
    for (const name of ALL_TABS) {
      $(`tab-${name}`)?.classList.toggle('active', name === nextTab);
    }
    $('empty-project').classList.toggle('hidden', Boolean(state.cwd) || nextTab === 'commands');
    if (load) void loadTab(nextTab);
  }

  function openGuideStep(step) {
    state.guideOpenStep = step;
    setActiveTab('guide');
  }

  function openDoctorMode(mode) {
    state.doctorMode = mode;
    setActiveTab('doctor');
  }

  async function switchProject(newCwd) {
    if (!newCwd) return;
    const previousCwd = state.cwd;
    const previousEtag = state.etag;
    const data = await apiGet(`/api/state?cwd=${encodeURIComponent(newCwd)}`);
    setLiveStatus(true);

    if (data.needsProject) {
      throw new Error(data.error || 'No se pudo abrir el proyecto especificado.');
    }

    state.cwd = data.cwd || newCwd;
    state.etag = data.etag || '';
    state.snap = data;
    state.selectedNodeId = null;
    state.guide = null;
    state.doctorData = null;
    state.verifyData = null;
    state.releaseData = null;
    state.specsData = null;
    state.changelog = null;
    state.wiki = null;

    $('project-popover').classList.add('hidden');
    $('project-btn').setAttribute('aria-expanded', 'false');
    renderHeader({ onSwitchProject: handleSwitchProject });
    renderSubtabs((id) => setActiveTab(id));
    if (state.tab === 'graph') renderCurrentGraph();
    else if (previousCwd !== state.cwd || previousEtag !== state.etag) await loadTab(state.tab);
  }

  function handleSwitchProject(projectPath) {
    void switchProject(projectPath).catch((err) => showErrorToast(err.message));
  }

  let pollTimer = null;
  function schedulePoll() {
    clearTimeout(pollTimer);
    const delay = document.visibilityState === 'hidden' ? HIDDEN_POLL_MS : POLL_MS;
    pollTimer = setTimeout(async () => {
      await pollState({ backgroundPoll: true });
      schedulePoll();
    }, delay);
  }

  bindGroupTabs((group) => setActiveTab(state.lastTabByGroup[group] || TAB_GROUPS[group][0].id));

  $('project-btn').addEventListener('click', () => {
    const isClosed = $('project-popover').classList.toggle('hidden');
    $('project-btn').setAttribute('aria-expanded', String(!isClosed));
  });

  $('custom-path-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const rawPath = $('custom-path-input').value.trim();
    if (!rawPath) return;
    try {
      await switchProject(rawPath);
      showToast('Proyecto abierto');
    } catch (err) {
      showErrorToast(err.message);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void pollState({ backgroundPoll: true });
    schedulePoll();
  });

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (state.tab !== 'graph' || !state.snap || resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (state.tab === 'graph' && state.snap) renderCurrentGraph();
    });
  });

  renderSubtabs((id) => setActiveTab(id));
  void pollState({ force: true }).then(() => {
    const initialTab = urlParams.get('tab');
    if (initialTab && ALL_TABS.includes(initialTab)) setActiveTab(initialTab);
    schedulePoll();
  });
})(swf);
