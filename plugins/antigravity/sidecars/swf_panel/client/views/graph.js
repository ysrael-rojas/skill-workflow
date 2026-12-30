((swf) => {
  const { $, clearChildren, codeBlock, copyText, dotFor, el, openWorkspaceFile, svgEl } = swf.dom;
  const { state } = swf.stateMod;

  const MAX_VISIBLE_FILES = 20;
  const MAX_VISIBLE_COMMITS = 8;
  const MAX_VISIBLE_REFS = 2;

  const COMPACT_BREAKPOINT_PX = 520;
  const MIN_CANVAS_WIDTH_PX = 300;
  const COMPACT_COLS = 3;
  const WIDE_COLS = 6;
  const COMPACT_WIDTH_PAD = 28;
  const WIDE_WIDTH_PAD = 50;
  const COMPACT_MIN_NODE_W = 88;
  const WIDE_MIN_NODE_W = 92;
  const NODE_HEIGHT = 44;
  const ROW_GAP = 34;
  const TOP_PAD = 9;
  const BOTTOM_PAD = 18;
  const CANVAS_INSET_PX = 26;

  const NODE_RX = 8;
  const RING_PAD = 3;
  const RING_RX = 10;
  const DOT_OFFSET_X = 10;
  const DOT_OFFSET_Y = -6;
  const DOT_RADIUS = 3.2;
  const LABEL_OFFSET_X = 18;
  const LABEL_OFFSET_Y = -2.5;
  const META_OFFSET_X = 10;
  const META_OFFSET_Y = 13;
  const CHAR_WIDTH_PX = 6.1;
  const MIN_LABEL_CHARS = 7;

  function truncateText(text, maxChars) {
    const value = String(text || '');
    return value.length > maxChars ? `${value.slice(0, maxChars - 1)}…` : value;
  }

  function computeGraphLayout(nodes, width) {
    const safeWidth = Math.max(width, MIN_CANVAS_WIDTH_PX);
    const compact = safeWidth < COMPACT_BREAKPOINT_PX;
    const cols = compact ? COMPACT_COLS : WIDE_COLS;
    const rows = Math.ceil(nodes.length / cols);
    const widthPad = compact ? COMPACT_WIDTH_PAD : WIDE_WIDTH_PAD;
    const minNodeW = compact ? COMPACT_MIN_NODE_W : WIDE_MIN_NODE_W;
    const nodeW = Math.max(minNodeW, Math.floor((safeWidth - widthPad) / cols));
    const gapX = Math.floor((safeWidth - cols * nodeW) / (cols - 1 || 1));
    const height = rows * NODE_HEIGHT + (rows - 1) * ROW_GAP + BOTTOM_PAD;

    const positions = new Map();
    nodes.forEach((node, index) => {
      const row = Math.floor(index / cols);
      let col = index % cols;
      // Serpentine layout on compact screens keeps arrows flowing smoothly.
      if (compact && row % 2 === 1) col = cols - 1 - col;
      const x = col * (nodeW + gapX) + nodeW / 2;
      const y = TOP_PAD + row * (NODE_HEIGHT + ROW_GAP) + NODE_HEIGHT / 2;
      positions.set(node.id, { x, y, w: nodeW, h: NODE_HEIGHT });
    });

    return { width: safeWidth, height, positions };
  }

  function createArrowDefs() {
    return svgEl('defs', {}, [
      svgEl('marker', {
        id: 'swf-arr',
        viewBox: '0 0 8 8',
        refX: '7',
        refY: '4',
        markerWidth: '6',
        markerHeight: '6',
        orient: 'auto-start-reverse'
      }, [
        svgEl('path', {
          d: 'M1 1.5 6.5 4 1 6.5',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.3'
        })
      ])
    ]);
  }

  function buildEdgeElements(edges, positions) {
    const elements = [];
    for (const edge of edges || []) {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) continue;

      let pathD;
      let labelX = (from.x + to.x) / 2;
      const labelY = (from.y + to.y) / 2 - 5;

      if (Math.abs(from.y - to.y) < 4) {
        const dir = to.x > from.x ? 1 : -1;
        const startX = from.x + dir * (from.w / 2);
        const endX = to.x - dir * (to.w / 2 + 2);
        pathD = `M ${startX} ${from.y} L ${endX} ${to.y}`;
      } else {
        const startY = from.y + from.h / 2;
        const endY = to.y - to.h / 2 - 2;
        const midY = (startY + endY) / 2;
        pathD = `M ${from.x} ${startY} C ${from.x} ${midY}, ${to.x} ${midY}, ${to.x} ${endY}`;
        labelX += 8;
      }

      elements.push(svgEl('path', {
        class: `g-edge ${edge.state || ''}`.trim(),
        d: pathD,
        'marker-end': 'url(#swf-arr)'
      }));

      if (edge.label) {
        elements.push(svgEl('text', {
          class: 'g-edge-label',
          x: labelX,
          y: labelY,
          'text-anchor': 'middle',
          textContent: edge.label
        }));
      }
    }
    return elements;
  }

  function buildNodeElement({ node, box, activeNodeId, selectedId, onSelect }) {
    const isActiveStep = node.id === activeNodeId;
    const isSelected = node.id === selectedId;
    const maxChars = Math.max(MIN_LABEL_CHARS, Math.floor((box.w - 22) / CHAR_WIDTH_PX));
    const left = box.x - box.w / 2;
    const top = box.y - box.h / 2;
    const cls = ['g-node', isActiveStep ? 'active-step' : '', isSelected ? 'selected' : '']
      .filter(Boolean)
      .join(' ');

    return svgEl('g', {
      class: cls,
      'data-node': node.id,
      onclick: () => onSelect(node.id)
    }, [
      svgEl('title', {
        textContent: `${node.label} · ${node.meta || node.state}\n${node.detail || ''}`
      }),
      isActiveStep
        ? svgEl('rect', {
            class: 'g-node-ring',
            x: left - RING_PAD,
            y: top - RING_PAD,
            width: box.w + RING_PAD * 2,
            height: box.h + RING_PAD * 2,
            rx: RING_RX
          })
        : null,
      svgEl('rect', {
        class: 'g-node-box',
        x: left,
        y: top,
        width: box.w,
        height: box.h,
        rx: NODE_RX
      }),
      svgEl('circle', {
        class: `g-dot ${node.state || ''}`.trim(),
        cx: left + DOT_OFFSET_X,
        cy: box.y + DOT_OFFSET_Y,
        r: DOT_RADIUS
      }),
      svgEl('text', {
        class: 'g-node-label',
        x: left + LABEL_OFFSET_X,
        y: box.y + LABEL_OFFSET_Y,
        textContent: truncateText(node.label, maxChars)
      }),
      svgEl('text', {
        class: 'g-node-meta',
        x: left + META_OFFSET_X,
        y: box.y + META_OFFSET_Y,
        textContent: truncateText(node.meta || '', maxChars + 2)
      })
    ]);
  }

  function buildGraphSvg({ graph, width, selectedId, onSelect }) {
    const layout = computeGraphLayout(graph.nodes, width);
    const edgeElements = buildEdgeElements(graph.edges, layout.positions);
    const nodeElements = graph.nodes
      .map((node) => {
        const box = layout.positions.get(node.id);
        if (!box) return null;
        return buildNodeElement({
          node,
          box,
          activeNodeId: graph.activeNodeId,
          selectedId,
          onSelect
        });
      })
      .filter(Boolean);

    return svgEl('svg', {
      class: 'graph-svg',
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      style: `height:${layout.height}px`
    }, [
      createArrowDefs(),
      ...edgeElements,
      ...nodeElements
    ]);
  }

  function buildNodeDetail(selectedNode, onNavigateAction) {
    const hasAction = selectedNode.action && selectedNode.action.tab !== 'graph';
    return el('div', { className: 'node-detail' }, [
      el('div', { className: 'header-row' }, [
        el('span', { className: `dot ${dotFor(selectedNode.state)}` }),
        el('strong', { className: 'small', textContent: selectedNode.label }),
        el('span', { className: 'xs muted mono', textContent: selectedNode.meta || '' }),
        el('span', { className: 'spacer' }),
        hasAction
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm',
              textContent: selectedNode.action.label,
              onclick: () => onNavigateAction(selectedNode.action)
            })
          : null
      ]),
      el('div', { className: 'small muted', textContent: selectedNode.detail || '' }),
      selectedNode.command ? codeBlock('Comando rápido', selectedNode.command) : null
    ]);
  }

  function buildNextStepCard(snap) {
    const status = snap.status || {};
    const triage = snap.triage || status.triage || { level: 'none', label: 'Sin cambios', reasons: [] };
    const tagVariant = triage.level === 'significant' ? ' warn' : triage.level === 'micro' ? ' ok' : '';

    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Siguiente paso' }),
        el('span', { className: `tag${tagVariant}`, textContent: triage.label })
      ]),
      el('div', { className: 'small', textContent: status.nextStep.reason }),
      status.nextStep.command ? codeBlock('Ejecutar', status.nextStep.command) : null,
      (triage.reasons || []).length > 0
        ? el('ul', { className: 'rows mt-sm' }, triage.reasons.map((reason) =>
            el('li', { className: 'row-item' }, [el('span', { className: 'row-sub', textContent: reason })])
          ))
        : null
    ]);
  }

  function buildWorkingTreeCard(snap, onOpenCommitGuide) {
    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Cambios locales (${snap.totalFiles})` }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Abrir Guía Git',
          onclick: onOpenCommitGuide
        })
      ]),
      el('ul', { className: 'rows' }, snap.files.slice(0, MAX_VISIBLE_FILES).map((file) =>
        el('li', { className: 'row-item' }, [
          el('span', {
            className: `mono small row-main${file.sensitive ? ' text-danger' : ''}`,
            textContent: file.path
          }),
          el('div', { className: 'btn-row' }, [
            file.sensitive ? el('span', { className: 'tag danger', textContent: 'sensible' }) : null,
            file.staged ? el('span', { className: 'tag ok', textContent: 'S' }) : null,
            file.unstaged ? el('span', { className: 'tag warn', textContent: 'M' }) : null,
            file.untracked ? el('span', { className: 'tag', textContent: '?' }) : null
          ])
        ])
      ))
    ]);
  }

  function buildRecentCommitsCard(commits) {
    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Últimos commits' })
      ]),
      el('div', {}, commits.slice(0, MAX_VISIBLE_COMMITS).map((commit) =>
        el('div', { className: 'commit-row' }, [
          el('span', { className: 'commit-hash', textContent: commit.hash }),
          ...(commit.refs || []).slice(0, MAX_VISIBLE_REFS).map((ref) =>
            el('span', { className: 'commit-ref', textContent: ref })
          ),
          el('span', { className: 'commit-subject', title: commit.subject, textContent: commit.subject })
        ])
      ))
    ]);
  }

  function buildActiveSpecBanner(spec) {
    const swarmPrompt = `/swarm implementa el spec ${spec.relPath} siguiendo sus slices y pasa clean-code-review + swf verify`;
    return el('div', { className: 'spec-banner' }, [
      el('div', { className: 'row-main' }, [
        el('div', { className: 'small' }, [
          el('strong', { textContent: `Spec: ${spec.title}` }),
          el('span', {
            className: 'muted mono xs',
            textContent: ` · ${spec.gates}P · T${spec.tier} · ${spec.tasksDone}/${spec.tasksTotal}`
          })
        ])
      ]),
      el('div', { className: 'btn-row' }, [
        spec.uri
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Abrir',
              onclick: () => openWorkspaceFile(spec.uri)
            })
          : null,
        spec.swarmReady
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm',
              textContent: 'Copiar /swarm',
              onclick: () => copyText(swarmPrompt, 'Comando /swarm copiado')
            })
          : null
      ])
    ]);
  }

  function buildVerifyChip(verifyStatus, onNavigateAction) {
    const status = verifyStatus?.status || 'NOT_RUN';
    const label = status === 'OK' ? 'Verify OK' : status === 'FAIL' ? 'Verify FAIL' : 'Verify NOT RUN';
    const variant = status === 'OK' ? ' ok' : status === 'FAIL' ? ' danger' : '';
    return el('button', {
      type: 'button',
      className: `verify-chip${variant}`,
      title: 'Abrir Auditoría › Verify',
      textContent: label,
      onclick: () => onNavigateAction({ tab: 'doctor', mode: 'verify' })
    });
  }

  function renderGraphTab({ onNavigateAction, onOpenCommitGuide } = {}) {
    const root = $('tab-graph');
    clearChildren(root);
    const snap = state.snap;
    if (!snap || !snap.cwd) return;

    if (snap.activeSpec) {
      root.appendChild(buildActiveSpecBanner(snap.activeSpec));
    }

    const graph = snap.graph;
    if (graph && Array.isArray(graph.nodes) && graph.nodes.length > 0) {
      const selectedId = state.selectedNodeId || graph.activeNodeId || graph.nodes[0].id;
      const width = Math.max(root.clientWidth - CANVAS_INSET_PX, MIN_CANVAS_WIDTH_PX);
      const svgNode = buildGraphSvg({
        graph,
        width,
        selectedId,
        onSelect: (nodeId) => {
          state.selectedNodeId = nodeId;
          renderGraphTab({ onNavigateAction, onOpenCommitGuide });
        }
      });

      const card = el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: 'Flujo Git y gobernanza' }),
          el('div', { className: 'btn-row' }, [
            buildVerifyChip(snap.verifyStatus, onNavigateAction),
            el('span', { className: 'xs faint mono', textContent: graph.latestTag || 'sin tag' })
          ])
        ]),
        svgNode
      ]);

      const selectedNode = graph.nodes.find((node) => node.id === selectedId);
      if (selectedNode) {
        card.appendChild(buildNodeDetail(selectedNode, onNavigateAction));
      }
      root.appendChild(card);
    }

    if (snap.status?.nextStep) {
      root.appendChild(buildNextStepCard(snap));
    }

    if ((snap.files || []).length > 0) {
      root.appendChild(buildWorkingTreeCard(snap, onOpenCommitGuide));
    }

    if (graph && (graph.commits || []).length > 0) {
      root.appendChild(buildRecentCommitsCard(graph.commits));
    }

    if ((snap.quickFiles || []).length > 0) {
      root.appendChild(el('div', { className: 'btn-row' }, snap.quickFiles.map((quickFile) =>
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-ghost',
          textContent: quickFile.label,
          onclick: () => openWorkspaceFile(quickFile.uri)
        })
      )));
    }
  }

  swf.views.graph = { computeGraphLayout, renderGraphTab };
})(swf);
