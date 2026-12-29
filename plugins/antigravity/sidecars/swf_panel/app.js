(() => {
  const POLL_MS = 2500;
  const HIDDEN_POLL_MS = 30000;

  const TAB_GROUPS = {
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
  const ALL_TABS = ['graph', 'guide', 'log', 'doctor', 'wiki', 'commands'];
  const GROUP_ORDER = Object.keys(TAB_GROUPS);

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

  const rawSearch = (typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' && window.__ANTIGRAVITY_SIDECAR_SEARCH__) || location.search;
  const params = new URLSearchParams(rawSearch);
  const currentConv = () => window.sidecar?.conversationId || params.get('conversationId') || '';

  const state = {
    cwd: params.get('cwd') || '',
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

  function groupOfTab(tabId) {
    for (const [g, list] of Object.entries(TAB_GROUPS)) {
      if (list.some((item) => item.id === tabId)) return g;
    }
    return 'flow';
  }

  // ---------- Theme sync (matches Swarm) ----------
  function syncScheme() {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background, #f7f7f8)';
    document.documentElement.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    const nums = (c.match(/[\d.]+/g) || []).map(Number);
    if (nums.length < 3) return;
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const theme = lum < 0.5 ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
  }
  syncScheme();
  new MutationObserver(syncScheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style']
  });

  // ---------- Networking ----------
  function withQuery(path, extra = {}) {
    const qs = new URLSearchParams();
    if (state.cwd) qs.set('cwd', state.cwd);
    const conv = currentConv();
    if (conv) qs.set('conversationId', conv);
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== null && String(v) !== '') qs.set(k, String(v));
    }
    const q = qs.toString();
    return q ? `${path}?${q}` : path;
  }

  async function apiGet(path, { backgroundPoll = false } = {}) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const init = backgroundPoll
      ? { method: 'GET', headers: { 'X-Sidecar-Background-Poll': '1' } }
      : { method: 'GET' };
    const res = await f(path, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error || `${path}: ${res.status}`);
    return body;
  }

  async function apiPost(path, data = {}) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok === false) {
      throw new Error(body?.error || `${path}: ${res.status}`);
    }
    return body;
  }

  // ---------- UI helpers ----------
  let toastTimer = null;
  function toast(msg, isErr = false) {
    const node = $('toast');
    if (!node) return;
    node.textContent = msg;
    node.classList.toggle('err', Boolean(isErr));
    node.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.add('hidden'), 2200);
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    let pendingValue;
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false) continue;
      if (key === 'className') node.className = String(val);
      else if (key === 'textContent') node.textContent = String(val);
      else if (key === 'checked') node.checked = Boolean(val);
      else if (key === 'value') pendingValue = String(val);
      else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(val));
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' || typeof child === 'number'
        ? document.createTextNode(String(child))
        : child);
    }
    if (pendingValue !== undefined) node.value = pendingValue;
    return node;
  }

  async function copyText(text, label = 'Copiado') {
    const value = String(text ?? '');
    if (!value) {
      toast('Nada que copiar', true);
      return false;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        toast(label);
        return true;
      }
    } catch { /* fallback */ }

    try {
      const ta = el('textarea', { value, readonly: true });
      ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
      document.body.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        toast(label);
        return true;
      }
    } catch { /* fallback */ }

    try {
      await apiPost('/api/clipboard', { text: value });
      toast(label);
      return true;
    } catch {
      toast('No se pudo copiar automáticamente', true);
      return false;
    }
  }

  function openWorkspaceFile(uri) {
    if (!uri) return;
    if (window.sidecar?.ui?.toggleAuxPane) {
      window.sidecar.ui.toggleAuxPane({ tabType: 'fileView', uri });
    } else {
      void copyText(uri, 'URI copiada (abrir archivos requiere Antigravity)');
    }
  }

  function isTypingInForm() {
    const a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
  }

  function codeBlock(label, text, copyLabel = 'Copiado') {
    const safeText = String(text || '').trim();
    return el('div', { className: 'code-wrap' }, [
      el('div', { className: 'code-head' }, [
        el('span', { className: 'xs muted', textContent: label }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Copiar',
          onclick: () => copyText(safeText, copyLabel)
        })
      ]),
      el('pre', { className: 'code-block', textContent: safeText })
    ]);
  }

  function dotFor(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'ok' || s === 'resolved' || s === 'promoted') return 'ok';
    if (s === 'fail' || s === 'danger') return 'danger';
    if (s === 'warn' || s === 'warning') return 'warn';
    if (s === 'active') return 'active';
    return '';
  }

  // ---------- Header & tabs ----------
  function renderHeader() {
    const snap = state.snap;
    $('repo-title').textContent = snap?.name || 'Skill Workflow';

    const metaParts = [];
    if (snap && snap.cwd) {
      if (!snap.isGitRepo) {
        metaParts.push('sin Git');
      } else {
        const st = snap.status || {};
        metaParts.push(st.branch || 'DETACHED HEAD');
        if (st.branchSync?.comparable) {
          if (st.branchSync.rightAhead > 0) metaParts.push(`${st.branchSync.rightRef} +${st.branchSync.rightAhead}`);
          if (st.branchSync.leftAhead > 0) metaParts.push(`+${st.branchSync.leftAhead} sobre ${st.branchSync.rightRef}`);
        }
        const total = st.workingTree?.total || 0;
        metaParts.push(total === 0 ? 'limpio' : `${total} cambio${total === 1 ? '' : 's'}`);
        metaParts.push(st.hooksActive ? 'hooks ON' : 'hooks OFF');
      }
      if (snap.version) metaParts.push(`v${snap.version}`);
    } else {
      metaParts.push('Selecciona un repositorio');
    }
    $('meta-line').textContent = metaParts.join(' · ');

    const list = $('project-list');
    list.innerHTML = '';
    for (const p of snap?.projects || []) {
      const btn = el('button', {
        type: 'button',
        className: `popover-item${p.path === state.cwd ? ' active' : ''}`,
        onclick: () => switchProject(p.path)
      }, [
        el('span', { textContent: p.name }),
        el('span', { className: 'popover-item-path', textContent: p.path })
      ]);
      list.appendChild(btn);
    }
    if ((snap?.projects || []).length === 0) {
      list.appendChild(el('div', { className: 'xs muted', style: 'padding:4px 8px;', textContent: 'Sin proyectos recientes.' }));
    }

    $('empty-project').classList.toggle('hidden', Boolean(state.cwd) || state.tab === 'commands');
  }

  function renderSubtabs() {
    const host = $('subtabs');
    host.innerHTML = '';
    const items = TAB_GROUPS[state.group] || TAB_GROUPS.flow;
    items.forEach((item, idx) => {
      const active = item.id === state.tab;
      host.appendChild(el('button', {
        type: 'button',
        role: 'tab',
        className: `subtab${active ? ' active' : ''}`,
        'data-tab': item.id,
        'aria-selected': String(active),
        tabindex: active ? 0 : -1,
        textContent: item.label,
        onclick: () => setActiveTab(item.id),
        onkeydown: (e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const delta = e.key === 'ArrowRight' ? 1 : -1;
            const next = items[(idx + delta + items.length) % items.length].id;
            setActiveTab(next);
            host.querySelector(`.subtab[data-tab="${next}"]`)?.focus();
          }
        }
      }));
    });
  }

  function setActiveTab(tabId, { load = true, step = null, doctorMode = null } = {}) {
    const next = ALL_TABS.includes(tabId) ? tabId : 'graph';
    const nextGroup = groupOfTab(next);
    state.tab = next;
    state.group = nextGroup;
    state.lastTabByGroup[nextGroup] = next;
    if (step) state.guideOpenStep = step;
    if (doctorMode) state.doctorMode = doctorMode;

    for (const btn of document.querySelectorAll('.tab[data-group]')) {
      const active = btn.dataset.group === nextGroup;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    renderSubtabs();
    for (const name of ALL_TABS) {
      $(`tab-${name}`)?.classList.toggle('active', name === next);
    }
    $('empty-project').classList.toggle('hidden', Boolean(state.cwd) || next === 'commands');
    if (load) void loadTab(next);
  }

  async function switchProject(newCwd) {
    if (!newCwd) return;
    state.cwd = newCwd;
    state.etag = '';
    state.selectedNodeId = null;
    state.guide = null;
    state.doctorData = null;
    state.releaseData = null;
    state.changelog = null;
    state.wiki = null;
    $('project-popover').classList.add('hidden');
    $('project-btn').setAttribute('aria-expanded', 'false');
    await pollState({ force: true });
    if (state.tab !== 'graph') await loadTab(state.tab);
  }

  // ---------- Graph SVG (Swarm-inspired) ----------
  function renderGraphTab() {
    const root = $('tab-graph');
    root.innerHTML = '';
    const snap = state.snap;
    if (!snap || !snap.cwd) return;

    const graph = snap.graph;
    if (graph && Array.isArray(graph.nodes) && graph.nodes.length > 0) {
      const selectedId = state.selectedNodeId || graph.activeNodeId || graph.nodes[0].id;
      const card = el('div', { className: 'panel-card' });
      card.appendChild(el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Flujo Git y gobernanza' }),
        el('span', { className: 'xs faint mono', textContent: graph.latestTag || 'sin tag' })
      ]));

      const svgHost = document.createElement('div');
      card.appendChild(svgHost);
      const width = Math.max(root.clientWidth - 26, 300);
      const compact = width < 520;
      const cols = compact ? 3 : 6;
      const rows = Math.ceil(graph.nodes.length / cols);
      const nodeW = compact ? Math.max(88, Math.floor((width - 28) / 3)) : Math.max(92, Math.floor((width - 50) / 6));
      const nodeH = 44;
      const gapX = compact ? Math.floor((width - cols * nodeW) / (cols - 1 || 1)) : Math.floor((width - cols * nodeW) / (cols - 1 || 1));
      const gapY = 34;
      const height = rows * nodeH + (rows - 1) * gapY + 18;

      const pos = new Map();
      graph.nodes.forEach((node, idx) => {
        const r = Math.floor(idx / cols);
        let c = idx % cols;
        // Serpentine on compact 2x3 layout so arrow flows smoothly right -> down -> left
        if (compact && r % 2 === 1) c = cols - 1 - c;
        const x = c * (nodeW + gapX) + nodeW / 2;
        const y = 9 + r * (nodeH + gapY) + nodeH / 2;
        pos.set(node.id, { x, y, w: nodeW, h: nodeH });
      });

      const defs = '<marker id="swf-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1.5 6.5 4 1 6.5" fill="none" stroke="currentColor" stroke-width="1.3"/></marker>';
      let edgesSvg = '';
      for (const edge of graph.edges || []) {
        const a = pos.get(edge.from);
        const b = pos.get(edge.to);
        if (!a || !b) continue;
        let pathD = '';
        let lx = (a.x + b.x) / 2;
        let ly = (a.y + b.y) / 2 - 5;
        if (Math.abs(a.y - b.y) < 4) {
          const dir = b.x > a.x ? 1 : -1;
          const x1 = a.x + dir * (a.w / 2);
          const x2 = b.x - dir * (b.w / 2 + 2);
          pathD = `M ${x1} ${a.y} L ${x2} ${b.y}`;
        } else {
          const y1 = a.y + a.h / 2;
          const y2 = b.y - b.h / 2 - 2;
          pathD = `M ${a.x} ${y1} C ${a.x} ${(y1 + y2) / 2}, ${b.x} ${(y1 + y2) / 2}, ${b.x} ${y2}`;
          lx = (a.x + b.x) / 2 + 8;
        }
        edgesSvg += `<path class="g-edge ${esc(edge.state)}" d="${pathD}" marker-end="url(#swf-arr)"/>`;
        if (edge.label) {
          edgesSvg += `<text class="g-edge-label" x="${lx}" y="${ly}" text-anchor="middle">${esc(edge.label)}</text>`;
        }
      }

      let nodesSvg = '';
      for (const node of graph.nodes) {
        const p = pos.get(node.id);
        if (!p) continue;
        const isActiveStep = node.id === graph.activeNodeId;
        const isSelected = node.id === selectedId;
        const maxChars = Math.max(7, Math.floor((p.w - 22) / 6.1));
        const label = node.label.length > maxChars ? `${node.label.slice(0, maxChars - 1)}…` : node.label;
        const meta = (node.meta || '').length > maxChars + 2 ? `${node.meta.slice(0, maxChars + 1)}…` : (node.meta || '');
        const cls = ['g-node', isActiveStep ? 'active-step' : '', isSelected ? 'selected' : ''].filter(Boolean).join(' ');
        nodesSvg += `<g class="${cls}" data-node="${esc(node.id)}">` +
          `<title>${esc(`${node.label} · ${node.meta || node.state}\n${node.detail || ''}`)}</title>` +
          (isActiveStep ? `<rect class="g-node-ring" x="${p.x - p.w / 2 - 3}" y="${p.y - p.h / 2 - 3}" width="${p.w + 6}" height="${p.h + 6}" rx="10"/>` : '') +
          `<rect class="g-node-box" x="${p.x - p.w / 2}" y="${p.y - p.h / 2}" width="${p.w}" height="${p.h}" rx="8"/>` +
          `<circle class="g-dot ${esc(node.state)}" cx="${p.x - p.w / 2 + 10}" cy="${p.y - 6}" r="3.2"/>` +
          `<text class="g-node-label" x="${p.x - p.w / 2 + 18}" y="${p.y - 2.5}">${esc(label)}</text>` +
          `<text class="g-node-meta" x="${p.x - p.w / 2 + 10}" y="${p.y + 13}">${esc(meta)}</text>` +
          `</g>`;
      }

      svgHost.innerHTML = `<svg class="graph-svg" viewBox="0 0 ${width} ${height}" style="height:${height}px; color: var(--sw-fg-faint)"><defs>${defs}</defs>${edgesSvg}${nodesSvg}</svg>`;
      svgHost.querySelectorAll('.g-node').forEach((g) => {
        g.addEventListener('click', () => {
          state.selectedNodeId = g.getAttribute('data-node');
          renderGraphTab();
        });
      });

      const selectedNode = graph.nodes.find((n) => n.id === selectedId);
      if (selectedNode) {
        const detail = el('div', { className: 'node-detail' }, [
          el('div', { className: 'header-row' }, [
            el('span', { className: `dot ${dotFor(selectedNode.state)}` }),
            el('strong', { className: 'small', textContent: selectedNode.label }),
            el('span', { className: 'xs muted mono', textContent: selectedNode.meta || '' }),
            el('span', { className: 'spacer' }),
            selectedNode.action && selectedNode.action.tab !== 'graph'
              ? el('button', {
                  type: 'button',
                  className: 'btn btn-sm',
                  textContent: selectedNode.action.label,
                  onclick: () => setActiveTab(selectedNode.action.tab, {
                    step: selectedNode.action.step || null,
                    doctorMode: selectedNode.action.mode || null
                  })
                })
              : null
          ]),
          el('div', { className: 'small muted', textContent: selectedNode.detail || '' }),
          selectedNode.command ? codeBlock('Comando rápido', selectedNode.command) : null
        ]);
        card.appendChild(detail);
      }

      root.appendChild(card);
    }

    // Siguiente paso + Triage compactos
    const st = snap.status || {};
    const triage = snap.triage || st.triage || { level: 'none', label: 'Sin cambios', reasons: [] };
    if (st.nextStep) {
      const nextCard = el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: 'Siguiente paso' }),
          el('span', {
            className: `tag${triage.level === 'significant' ? ' warn' : triage.level === 'micro' ? ' ok' : ''}`,
            textContent: triage.label
          })
        ]),
        el('div', { className: 'small', textContent: st.nextStep.reason }),
        st.nextStep.command ? codeBlock('Ejecutar', st.nextStep.command) : null,
        (triage.reasons || []).length > 0
          ? el('ul', { className: 'rows', style: 'margin-top:8px;' }, triage.reasons.map((r) =>
              el('li', { className: 'row-item' }, [el('span', { className: 'row-sub', textContent: r })])
            ))
          : null
      ]);
      root.appendChild(nextCard);
    }

    // Working tree compacto
    if ((snap.files || []).length > 0) {
      root.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: `Cambios locales (${snap.totalFiles})` }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            textContent: 'Abrir Guía Git',
            onclick: () => setActiveTab('guide', { step: 'commit' })
          })
        ]),
        el('ul', { className: 'rows' }, snap.files.slice(0, 20).map((f) =>
          el('li', { className: 'row-item' }, [
            el('span', { className: `mono small row-main`, style: f.sensitive ? 'color:var(--sw-error);' : '', textContent: f.path }),
            el('div', { className: 'btn-row' }, [
              f.sensitive ? el('span', { className: 'tag danger', textContent: 'sensible' }) : null,
              f.staged ? el('span', { className: 'tag ok', textContent: 'S' }) : null,
              f.unstaged ? el('span', { className: 'tag warn', textContent: 'M' }) : null,
              f.untracked ? el('span', { className: 'tag', textContent: '?' }) : null
            ])
          ])
        ))
      ]));
    }

    // Últimos commits reales
    if (graph && (graph.commits || []).length > 0) {
      root.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: 'Últimos commits' })
        ]),
        el('div', {}, graph.commits.slice(0, 8).map((c) =>
          el('div', { className: 'commit-row' }, [
            el('span', { className: 'commit-hash', textContent: c.hash }),
            ...(c.refs || []).slice(0, 2).map((ref) => el('span', { className: 'commit-ref', textContent: ref })),
            el('span', { className: 'commit-subject', title: c.subject, textContent: c.subject })
          ])
        ))
      ]));
    }

    // Accesos rápidos a archivos
    if ((snap.quickFiles || []).length > 0) {
      root.appendChild(el('div', { className: 'btn-row' }, snap.quickFiles.map((qf) =>
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-ghost',
          textContent: qf.label,
          onclick: () => openWorkspaceFile(qf.uri)
        })
      )));
    }
  }

  // ---------- Guía Git (Stepper) ----------
  function defaultGuideStep(data) {
    if (!data) return 'commit';
    const wt = state.snap?.status?.workingTree?.total || 0;
    const ahead = state.snap?.graph?.upstream?.ahead || 0;
    if (wt > 0) return 'commit';
    if (ahead > 0 || !state.snap?.graph?.upstream) return 'push';
    if (data.pr?.postMerge?.commands?.length > 0 && state.snap?.status?.branchSync?.leftAhead > 0) return 'pr';
    return 'commit';
  }

  function renderGuideTab() {
    const root = $('tab-guide');
    root.innerHTML = '';
    if (!state.cwd) return;

    const data = state.guide;
    const f = state.guideFilters;
    const activeStep = state.guideOpenStep || defaultGuideStep(data);

    const autoCheck = el('input', {
      type: 'checkbox',
      checked: Boolean(data?.gitGuideEnabled ?? state.snap?.gitGuideEnabled),
      onchange: async (e) => {
        const next = e.target.checked;
        try {
          await apiPost('/api/git-guide', { cwd: state.cwd, enabled: next });
          toast(`Modo guía automático ${next ? 'ON' : 'OFF'}`);
          await pollState({ force: true });
          await refreshGuide();
        } catch (err) {
          e.target.checked = !next;
          toast(err.message, true);
        }
      }
    });

    const toolbar = el('div', { className: 'panel-card' }, [
      el('div', { className: 'header-row' }, [
        el('label', { className: 'switch-row' }, [autoCheck, el('span', { textContent: 'Auto en chat (gitGuide)' })]),
        el('span', { className: 'spacer' }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: state.guideFiltersOpen ? 'Ocultar filtros' : 'Filtros',
          onclick: () => {
            state.guideFiltersOpen = !state.guideFiltersOpen;
            renderGuideTab();
          }
        })
      ]),
      state.guideFiltersOpen
        ? el('form', {
            style: 'margin-top:10px; border-top:1px solid var(--sw-line); padding-top:10px;',
            onsubmit: (e) => { e.preventDefault(); void refreshGuide(); }
          }, [
            el('div', { className: 'form-grid' }, [
              el('div', { className: 'field' }, [
                el('label', { textContent: 'Shell' }),
                el('select', {
                  className: 'field-input',
                  value: f.shell || data?.shell || 'ps',
                  onchange: (e) => { f.shell = e.target.value; void refreshGuide(); }
                }, [
                  el('option', { value: 'ps', textContent: 'PowerShell' }),
                  el('option', { value: 'bash', textContent: 'Bash' })
                ])
              ]),
              el('div', { className: 'field' }, [
                el('label', { textContent: 'Base PR' }),
                el('input', {
                  type: 'text',
                  className: 'field-input',
                  placeholder: data?.pr?.baseBranch || 'main',
                  value: f.base,
                  oninput: (e) => { f.base = e.target.value; }
                })
              ]),
              el('div', { className: 'field' }, [
                el('label', { textContent: 'Tipo' }),
                el('select', {
                  className: 'field-input',
                  value: f.type,
                  onchange: (e) => { f.type = e.target.value; void refreshGuide(); }
                }, [
                  el('option', { value: '', textContent: 'Auto' }),
                  ...['feat', 'fix', 'docs', 'test', 'ci', 'chore', 'refactor'].map((t) =>
                    el('option', { value: t, textContent: t })
                  )
                ])
              ]),
              el('div', { className: 'field' }, [
                el('label', { textContent: 'Alcance' }),
                el('input', {
                  type: 'text',
                  className: 'field-input',
                  placeholder: 'ui, cli',
                  value: f.scope,
                  oninput: (e) => { f.scope = e.target.value; }
                })
              ]),
              el('div', { className: 'field' }, [
                el('label', { textContent: 'Mensaje' }),
                el('input', {
                  type: 'text',
                  className: 'field-input',
                  placeholder: 'opcional',
                  value: f.msg,
                  oninput: (e) => { f.msg = e.target.value; }
                })
              ])
            ]),
            el('div', { className: 'btn-row', style: 'margin-top:8px;' }, [
              el('button', { type: 'submit', className: 'btn btn-primary btn-sm', textContent: 'Aplicar' }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm',
                textContent: 'Limpiar',
                onclick: () => {
                  state.guideFilters = { shell: '', base: '', type: '', scope: '', msg: '' };
                  void refreshGuide();
                }
              })
            ])
          ])
        : null
    ]);
    root.appendChild(toolbar);

    if (!data) {
      root.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Cargando guía Git & PR…' }));
      return;
    }

    const steps = [
      {
        id: 'commit',
        num: '1',
        title: 'Commit',
        summary: data.commit?.recommendedMessage ? 'sugerencia lista' : 'limpio',
        build: () => {
          const box = el('div', {});
          for (const w of data.commit?.warnings || []) {
            box.appendChild(el('div', { className: 'xs', style: 'color:var(--sw-error);margin-top:6px;', textContent: w }));
          }
          for (const n of data.commit?.notes || []) {
            box.appendChild(el('div', { className: 'xs muted', style: 'margin-top:6px;', textContent: n }));
          }
          if (data.commit?.recommendedMessage) {
            box.appendChild(codeBlock('Mensaje sugerido', data.commit.recommendedMessage, 'Mensaje copiado'));
          }
          if ((data.commit?.commands || []).length > 0) {
            box.appendChild(codeBlock('Comandos', data.commit.commands.join('\n')));
          }
          return box;
        }
      },
      {
        id: 'push',
        num: '2',
        title: 'Push',
        summary: data.push?.commands?.length ? 'listo' : '—',
        build: () => {
          const box = el('div', {});
          for (const w of data.push?.warnings || []) {
            box.appendChild(el('div', { className: 'xs', style: 'color:var(--sw-error);margin-top:6px;', textContent: w }));
          }
          for (const n of data.push?.notes || []) {
            box.appendChild(el('div', { className: 'xs muted', style: 'margin-top:6px;', textContent: n }));
          }
          if ((data.push?.commands || []).length > 0) {
            box.appendChild(codeBlock('Comandos', data.push.commands.join('\n')));
          }
          return box;
        }
      },
      {
        id: 'pr',
        num: '3',
        title: `PR (${data.pr?.headBranch || '?'} → ${data.pr?.baseBranch || 'main'})`,
        summary: data.pr?.baseBranch || 'main',
        build: () => {
          const box = el('div', {});
          for (const n of data.pr?.notes || []) {
            box.appendChild(el('div', { className: 'xs muted', style: 'margin-top:6px;', textContent: n }));
          }
          if (data.pr?.title) box.appendChild(codeBlock('Título', data.pr.title, 'Título copiado'));
          if (data.pr?.body) box.appendChild(codeBlock('Cuerpo Markdown', data.pr.body, 'Cuerpo copiado'));
          if ((data.pr?.consoleCommands || []).length > 0) {
            box.appendChild(codeBlock('Consola (gh)', data.pr.consoleCommands.join('\n')));
          }
          if (data.pr?.webUrl) {
            box.appendChild(el('div', { className: 'btn-row', style: 'margin-top:8px;' }, [
              el('a', {
                href: data.pr.webUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'btn btn-sm',
                textContent: 'Abrir compare en GitHub'
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm btn-ghost',
                textContent: 'Copiar URL',
                onclick: () => copyText(data.pr.webUrl, 'URL copiada')
              })
            ]));
          }
          return box;
        }
      },
      {
        id: 'post',
        num: '4',
        title: 'Post-Merge',
        summary: data.pr?.postMerge?.mode || 'sync',
        build: () => {
          const box = el('div', {});
          const pm = data.pr?.postMerge;
          if (!pm || !pm.commands?.length) {
            box.appendChild(el('div', { className: 'xs muted', style: 'margin-top:8px;', textContent: 'Sin pasos post-merge pendientes para esta rama.' }));
            return box;
          }
          for (const n of pm.notes || []) {
            box.appendChild(el('div', { className: 'xs muted', style: 'margin-top:6px;', textContent: n }));
          }
          box.appendChild(codeBlock('Comandos post-merge', pm.commands.join('\n')));
          return box;
        }
      }
    ];

    const stepper = el('div', { className: 'stepper' });
    for (const s of steps) {
      const open = s.id === activeStep;
      const stepEl = el('div', { className: `step${open ? ' is-current' : ''}` }, [
        el('button', {
          type: 'button',
          className: 'step-head',
          'aria-expanded': String(open),
          onclick: () => {
            state.guideOpenStep = open ? '' : s.id;
            renderGuideTab();
          }
        }, [
          el('span', { className: 'step-num', textContent: s.num }),
          el('span', { className: 'step-title', textContent: s.title }),
          el('span', { className: 'step-summary mono', textContent: s.summary })
        ]),
        open ? el('div', { className: 'step-body' }, s.build()) : null
      ]);
      stepper.appendChild(stepEl);
    }
    root.appendChild(stepper);
  }

  // ---------- Micro-log ----------
  function renderLogTab() {
    const root = $('tab-log');
    root.innerHTML = '';
    if (!state.cwd) return;

    const data = state.changelog;
    const blocked = Boolean(data?.writeBlocked);
    const prefillFiles = (state.snap?.files || [])
      .map((f) => f.path)
      .filter((p) => p !== 'docs/registro-cambios.md')
      .join(', ');

    const asked = el('textarea', { className: 'field-input', placeholder: 'Qué se pidió implementar', disabled: blocked });
    const done = el('textarea', { className: 'field-input', placeholder: 'Qué se hizo y cómo se verificó', disabled: blocked });
    const files = el('input', { type: 'text', className: 'field-input', value: prefillFiles, placeholder: 'archivo1, archivo2', disabled: blocked });

    root.appendChild(el('form', {
      className: 'panel-card',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await apiPost('/api/log', {
            cwd: state.cwd,
            asked: asked.value.trim(),
            done: done.value.trim(),
            files: files.value.trim()
          });
          toast('Micro-cambio registrado');
          await refreshChangelog();
        } catch (err) {
          toast(err.message, true);
        }
      }
    }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Registrar micro-cambio' }),
        data?.fileUri
          ? el('button', { type: 'button', className: 'btn btn-sm btn-ghost', textContent: 'Abrir archivo', onclick: () => openWorkspaceFile(data.fileUri) })
          : null
      ]),
      blocked ? el('div', { className: 'xs', style: 'color:var(--sw-error);margin-bottom:8px;', textContent: `Bloqueado en rama protegida "${data.currentBranch}".` }) : null,
      el('div', { className: 'field', style: 'margin-bottom:8px;' }, [el('label', { textContent: 'Pedido' }), asked]),
      el('div', { className: 'field', style: 'margin-bottom:8px;' }, [el('label', { textContent: 'Hecho y verificación' }), done]),
      el('div', { className: 'field', style: 'margin-bottom:8px;' }, [el('label', { textContent: 'Archivos' }), files]),
      el('button', { type: 'submit', className: 'btn btn-primary btn-sm', textContent: 'Guardar', disabled: blocked })
    ]));

    const hist = el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Historial (${data?.total || 0})` })
      ])
    ]);
    if (!data) {
      hist.appendChild(el('div', { className: 'small muted', textContent: 'Cargando…' }));
    } else if (!data.entries?.length) {
      hist.appendChild(el('div', { className: 'small muted', textContent: 'Sin micro-cambios registrados todavía.' }));
    } else {
      hist.appendChild(el('ul', { className: 'rows' }, data.entries.map((entry) =>
        el('li', { className: 'row-item' }, [
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title', textContent: entry.asked }),
            el('div', { className: 'row-sub', textContent: entry.done }),
            el('div', { className: 'row-sub mono', textContent: `${entry.date} · ${entry.ref}${entry.files?.length ? ` · ${entry.files.join(', ')}` : ''}` })
          ])
        ])
      )));
    }
    root.appendChild(hist);
  }

  // ---------- Auditoría ----------
  function renderDoctorTab() {
    const root = $('tab-doctor');
    root.innerHTML = '';
    if (!state.cwd) return;

    const isRelease = state.doctorMode === 'release';
    const data = isRelease ? state.releaseData : state.doctorData;

    root.appendChild(el('div', { className: 'header-row' }, [
      el('div', { className: 'segmented' }, [
        el('button', {
          type: 'button',
          className: !isRelease ? 'active' : '',
          textContent: 'Doctor',
          onclick: () => { state.doctorMode = 'doctor'; void refreshDoctor(); }
        }),
        el('button', {
          type: 'button',
          className: isRelease ? 'active' : '',
          textContent: 'Pre-Release',
          onclick: () => { state.doctorMode = 'release'; void refreshDoctor(); }
        })
      ]),
      el('span', { className: 'spacer' }),
      el('label', { className: 'switch-row' }, [
        el('input', {
          type: 'checkbox',
          checked: state.doctorOnline,
          onchange: (e) => { state.doctorOnline = e.target.checked; void refreshDoctor(); }
        }),
        el('span', { textContent: 'Online' })
      ]),
      el('button', { type: 'button', className: 'btn btn-sm', textContent: 'Re-evaluar', onclick: () => void refreshDoctor() })
    ]));

    if (!data) {
      root.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Ejecutando checks…' }));
      return;
    }

    const okCount = data.checks.filter((c) => c.status === 'OK').length;
    const warnCount = data.checks.filter((c) => c.status === 'WARN').length;
    const failCount = data.checks.filter((c) => c.status === 'FAIL').length;

    root.appendChild(el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `${okCount} OK · ${warnCount} WARN · ${failCount} FAIL` }),
        isRelease
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Copiar prompt tests',
              onclick: () => copyText(`Ejecuta las pruebas y verificación completa en "${state.cwd}" antes del release hacia main.`, 'Prompt copiado')
            })
          : null
      ]),
      el('ul', { className: 'rows' }, data.checks.map((c) =>
        el('li', { className: 'row-item' }, [
          el('span', { className: `dot ${dotFor(c.status)}`, style: 'margin-top:5px;' }),
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title mono', textContent: c.name }),
            el('div', { className: 'row-sub', textContent: c.detail })
          ])
        ])
      ))
    ]));

    if ((data.recommendations || []).length > 0) {
      root.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: 'Remediaciones' })
        ]),
        el('ul', { className: 'rows' }, data.recommendations.map((rec) =>
          el('li', { className: 'row-item' }, [
            el('span', { className: 'mono small row-main', textContent: rec }),
            el('button', { type: 'button', className: 'btn btn-sm', textContent: 'Copiar', onclick: () => copyText(rec) })
          ])
        ))
      ]));
    }
  }

  // ---------- Wiki ----------
  function renderWikiTab() {
    const root = $('tab-wiki');
    root.innerHTML = '';
    if (!state.cwd) return;

    const data = state.wiki;
    if (!data) {
      root.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Cargando wiki…' }));
      return;
    }

    const st = data.status || {};
    if (!st.mode) {
      root.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'section-label', textContent: 'LLM Wiki (opcional)' }),
        el('p', { className: 'small muted', textContent: 'Este proyecto no tiene wiki inicializada.' }),
        codeBlock('Inicializar', 'swf wiki init')
      ]));
      return;
    }

    const idx = st.indexStats;
    const linePct = idx ? Math.min(100, Math.round((idx.indexLines / idx.maxLines) * 100)) : 0;
    const bytePct = idx ? Math.min(100, Math.round((idx.indexBytes / idx.maxBytes) * 100)) : 0;

    root.appendChild(el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Wiki (${st.mode}) · ${st.trusted ? 'aprobada' : 'sin aprobar'}` }),
        el('label', { className: 'switch-row' }, [
          el('input', {
            type: 'checkbox',
            checked: Boolean(st.enabled),
            onchange: async (e) => {
              const next = e.target.checked;
              try {
                await apiPost('/api/wiki/toggle', { cwd: state.cwd, enabled: next });
                toast(`Wiki ${next ? 'activada' : 'desactivada'}`);
                await pollState({ force: true });
                await refreshWiki();
              } catch (err) {
                e.target.checked = !next;
                toast(err.message, true);
              }
            }
          }),
          el('span', { textContent: st.enabled ? 'Activa' : 'Off' })
        ])
      ]),
      idx
        ? el('div', { className: 'meter-row' }, [
            el('div', {}, [
              el('div', { className: 'xs muted', textContent: `index.md líneas: ${idx.indexLines}/${idx.maxLines}` }),
              el('div', { className: `meter${linePct > 90 ? ' danger' : linePct > 75 ? ' warn' : ''}` }, [el('span', { style: `width:${linePct}%` })])
            ]),
            el('div', {}, [
              el('div', { className: 'xs muted', textContent: `index.md bytes: ${idx.indexBytes}/${idx.maxBytes}` }),
              el('div', { className: `meter${bytePct > 90 ? ' danger' : bytePct > 75 ? ' warn' : ''}` }, [el('span', { style: `width:${bytePct}%` })])
            ])
          ])
        : null,
      el('div', { className: 'btn-row', style: 'margin-top:10px;' }, [
        st.indexUri ? el('button', { type: 'button', className: 'btn btn-sm btn-ghost', textContent: 'Abrir index.md', onclick: () => openWorkspaceFile(st.indexUri) }) : null,
        st.gotchasUri ? el('button', { type: 'button', className: 'btn btn-sm btn-ghost', textContent: 'Abrir gotchas.md', onclick: () => openWorkspaceFile(st.gotchasUri) }) : null,
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Copiar prompt Bootstrap',
          onclick: () => copyText(`Inspecciona "${state.cwd}" en solo lectura y haz bootstrap de la LLM Wiki.`, 'Prompt copiado')
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Copiar Revisión N1',
          onclick: () => copyText(data.review?.prompt || `Revisa gotchas.md en "${state.cwd}".`, 'Prompt copiado')
        })
      ])
    ]));

    // Search
    const searchInput = el('input', { type: 'search', className: 'field-input', placeholder: 'Buscar en wiki…', value: state.wikiQuery });
    const searchCard = el('form', {
      className: 'panel-card',
      onsubmit: (e) => { e.preventDefault(); state.wikiQuery = searchInput.value.trim(); void refreshWiki(); }
    }, [
      el('div', { className: 'header-row' }, [
        searchInput,
        el('button', { type: 'submit', className: 'btn btn-sm', textContent: 'Buscar' })
      ])
    ]);
    if (data.search?.results?.length) {
      searchCard.appendChild(el('ul', { className: 'rows', style: 'margin-top:8px;' }, data.search.results.map((hit) =>
        el('li', { className: 'row-item' }, [
          el('div', { className: 'row-main' }, [
            el('div', { className: 'mono xs', textContent: `${hit.file}:${hit.line}` }),
            el('div', { className: 'row-sub', textContent: hit.snippet })
          ])
        ])
      )));
    }
    root.appendChild(searchCard);

    // Gotchas
    const gTitle = el('input', { type: 'text', className: 'field-input', placeholder: 'Título' });
    const gType = el('select', { className: 'field-input' }, [
      el('option', { value: 'gotcha', textContent: 'gotcha' }),
      el('option', { value: 'contradiction', textContent: 'contradiction' }),
      el('option', { value: 'friction', textContent: 'friction' })
    ]);
    const gSources = el('input', { type: 'text', className: 'field-input', placeholder: 'src/a.mjs' });
    const gDetail = el('textarea', { className: 'field-input', placeholder: 'Detalle e impacto (sin secretos)' });

    const items = data.review?.items || [];
    root.appendChild(el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Gotchas (${data.review?.openCount || 0} abiertos)` }),
        el('span', { className: 'xs muted', textContent: `${data.lint?.checks?.length || 0} lint` })
      ]),
      items.length
        ? el('ul', { className: 'rows', style: 'margin-bottom:10px;' }, items.map((item) =>
            el('li', { className: 'row-item' }, [
              el('span', { className: `dot ${item.status === 'open' ? 'warn' : 'ok'}`, style: 'margin-top:5px;' }),
              el('div', { className: 'row-main' }, [
                el('div', { className: 'row-title', textContent: `[${item.id}] ${item.title}` }),
                el('div', { className: 'row-sub', textContent: `${item.type} · ${item.status}${item.detail ? ` — ${item.detail}` : ''}` })
              ]),
              item.status === 'open'
                ? el('div', { className: 'btn-row' }, [
                    el('button', {
                      type: 'button',
                      className: 'btn btn-sm',
                      textContent: 'Resolver',
                      onclick: async () => {
                        try {
                          await apiPost('/api/wiki/gotcha/resolve', { cwd: state.cwd, id: item.id, status: 'resolved' });
                          toast(`[${item.id}] resuelto`);
                          await refreshWiki();
                        } catch (err) { toast(err.message, true); }
                      }
                    }),
                    el('button', {
                      type: 'button',
                      className: 'btn btn-sm',
                      textContent: 'Promover',
                      onclick: async () => {
                        try {
                          await apiPost('/api/wiki/gotcha/resolve', { cwd: state.cwd, id: item.id, status: 'promoted' });
                          toast(`[${item.id}] promovido`);
                          await refreshWiki();
                        } catch (err) { toast(err.message, true); }
                      }
                    })
                  ])
                : null
            ])
          ))
        : el('div', { className: 'small muted', style: 'margin-bottom:10px;', textContent: 'Sin gotchas.' }),
      el('form', {
        style: 'border-top:1px solid var(--sw-line); padding-top:10px;',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const res = await apiPost('/api/wiki/gotcha', {
              cwd: state.cwd,
              title: gTitle.value.trim(),
              type: gType.value,
              sources: gSources.value.trim(),
              detail: gDetail.value.trim()
            });
            toast(`Gotcha [${res.id}] agregado`);
            await refreshWiki();
          } catch (err) { toast(err.message, true); }
        }
      }, [
        el('div', { className: 'form-grid', style: 'margin-bottom:6px;' }, [gTitle, gType, gSources]),
        el('div', { style: 'margin-bottom:6px;' }, [gDetail]),
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm', textContent: 'Agregar gotcha' })
      ])
    ]));
  }

  // ---------- Comandos ----------
  function renderCommandsTab() {
    const root = $('tab-commands');
    root.innerHTML = '';

    const search = el('input', {
      type: 'search',
      className: 'field-input',
      placeholder: 'Filtrar comandos (guide, wiki, release, ui)…',
      value: state.commandQuery,
      oninput: (e) => {
        state.commandQuery = e.target.value;
        renderCommandsList(host);
      }
    });
    const host = el('div', { style: 'display:flex; flex-direction:column; gap:10px;' });
    root.appendChild(search);
    root.appendChild(host);
    if (!state.commands) {
      host.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Cargando comandos…' }));
      return;
    }
    renderCommandsList(host);
  }

  function renderCommandsList(host) {
    host.innerHTML = '';
    const needle = state.commandQuery.trim().toLowerCase();
    let count = 0;
    for (const group of state.commands?.groups || []) {
      const filtered = (group.commands || []).filter((cmd) => {
        if (!needle) return true;
        return `${cmd.name} ${cmd.usage} ${cmd.description}`.toLowerCase().includes(needle);
      });
      if (!filtered.length) continue;
      count += filtered.length;
      host.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [el('span', { className: 'section-label', textContent: group.title })]),
        el('ul', { className: 'rows' }, filtered.map((cmd) =>
          el('li', { className: 'row-item' }, [
            el('div', { className: 'row-main' }, [
              el('div', { className: 'mono small', textContent: cmd.usage }),
              el('div', { className: 'row-sub', textContent: cmd.description })
            ]),
            el('button', { type: 'button', className: 'btn btn-sm', textContent: 'Copiar', onclick: () => copyText(`swf ${cmd.name}`) })
          ])
        ))
      ]));
    }
    if (count === 0) {
      host.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Sin coincidencias.' }));
    }
  }

  // ---------- Loaders & Live polling ----------
  async function pollState({ force = false, backgroundPoll = false } = {}) {
    try {
      const extra = !force && state.etag ? { etag: state.etag } : {};
      const data = await apiGet(withQuery('/api/state', extra), { backgroundPoll });
      $('live').classList.remove('stale');
      $('live-label').textContent = 'Live';

      if (data.unchanged) return;
      state.etag = data.etag || '';
      if (data.needsProject) {
        state.snap = data;
        state.cwd = '';
        renderHeader();
        return;
      }
      state.cwd = data.cwd || state.cwd;
      state.snap = data;
      renderHeader();
      if (state.tab === 'graph' && !isTypingInForm()) {
        renderGraphTab();
      }
    } catch {
      $('live').classList.add('stale');
      $('live-label').textContent = 'Offline';
    }
  }

  async function refreshGuide() {
    if (!state.cwd) return;
    try {
      const data = await apiGet(withQuery('/api/guide', state.guideFilters));
      state.guide = data.guide || null;
      renderGuideTab();
    } catch (err) { toast(err.message, true); }
  }

  async function refreshDoctor() {
    if (!state.cwd) return;
    try {
      const endpoint = state.doctorMode === 'release' ? '/api/release' : '/api/doctor';
      const data = await apiGet(withQuery(endpoint, { online: state.doctorOnline ? '1' : '0' }));
      if (state.doctorMode === 'release') state.releaseData = data;
      else state.doctorData = data;
      renderDoctorTab();
    } catch (err) { toast(err.message, true); }
  }

  async function refreshChangelog() {
    if (!state.cwd) return;
    try {
      state.changelog = await apiGet(withQuery('/api/changelog'));
      renderLogTab();
    } catch (err) { toast(err.message, true); }
  }

  async function refreshWiki() {
    if (!state.cwd) return;
    try {
      state.wiki = await apiGet(withQuery('/api/wiki', { query: state.wikiQuery }));
      renderWikiTab();
    } catch (err) { toast(err.message, true); }
  }

  async function refreshCommands() {
    try {
      state.commands = await apiGet('/api/commands');
      renderCommandsTab();
    } catch (err) { toast(err.message, true); }
  }

  async function loadTab(tab) {
    switch (tab) {
      case 'graph': renderGraphTab(); break;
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

  let pollTimer = null;
  function schedulePoll() {
    clearTimeout(pollTimer);
    const delay = document.visibilityState === 'hidden' ? HIDDEN_POLL_MS : POLL_MS;
    pollTimer = setTimeout(async () => {
      await pollState({ backgroundPoll: true });
      schedulePoll();
    }, delay);
  }

  // ---------- Wire static events ----------
  document.querySelectorAll('.tab[data-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const g = btn.dataset.group;
      setActiveTab(state.lastTabByGroup[g] || TAB_GROUPS[g][0].id);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = GROUP_ORDER.indexOf(btn.dataset.group);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextGroup = GROUP_ORDER[(idx + delta + GROUP_ORDER.length) % GROUP_ORDER.length];
        document.querySelector(`.tab[data-group="${nextGroup}"]`)?.focus();
        setActiveTab(state.lastTabByGroup[nextGroup] || TAB_GROUPS[nextGroup][0].id);
      }
    });
  });

  $('project-btn').addEventListener('click', () => {
    const pop = $('project-popover');
    const open = pop.classList.toggle('hidden');
    $('project-btn').setAttribute('aria-expanded', String(!open));
  });

  $('custom-path-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = $('custom-path-input').value.trim();
    if (!raw) return;
    try {
      await switchProject(raw);
      toast('Proyecto abierto');
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void pollState({ backgroundPoll: true });
    }
    schedulePoll();
  });

  window.addEventListener('resize', () => {
    if (state.tab === 'graph' && state.snap) renderGraphTab();
  });

  renderSubtabs();
  void pollState({ force: true }).then(() => {
    const initTab = params.get('tab');
    if (initTab && ALL_TABS.includes(initTab)) setActiveTab(initTab);
    schedulePoll();
  });
})();
