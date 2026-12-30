((swf) => {
  const { $, bindArrowTabNavigation, clearChildren, el } = swf.dom;
  const { GROUP_ORDER, TAB_GROUPS, state } = swf.stateMod;

  function buildMetaLine(snap) {
    if (!snap || !snap.cwd) return 'Selecciona un repositorio';
    const parts = [];
    if (!snap.isGitRepo) {
      parts.push('sin Git');
    } else {
      const status = snap.status || {};
      parts.push(status.branch || 'DETACHED HEAD');
      if (status.branchSync?.comparable) {
        if (status.branchSync.rightAhead > 0) {
          parts.push(`${status.branchSync.rightRef} +${status.branchSync.rightAhead}`);
        }
        if (status.branchSync.leftAhead > 0) {
          parts.push(`+${status.branchSync.leftAhead} sobre ${status.branchSync.rightRef}`);
        }
      }
      const total = status.workingTree?.total || 0;
      parts.push(total === 0 ? 'limpio' : `${total} cambio${total === 1 ? '' : 's'}`);
      parts.push(status.hooksActive ? 'hooks ON' : 'hooks OFF');
    }
    if (snap.version) parts.push(`v${snap.version}`);
    return parts.join(' · ');
  }

  function renderProjectList(projects, onSwitchProject) {
    const list = $('project-list');
    clearChildren(list);
    if (projects.length === 0) {
      list.appendChild(el('div', {
        className: 'xs muted popover-empty',
        textContent: 'Sin proyectos recientes.'
      }));
      return;
    }

    for (const project of projects) {
      list.appendChild(el('button', {
        type: 'button',
        className: `popover-item${project.path === state.cwd ? ' active' : ''}`,
        onclick: () => onSwitchProject(project.path)
      }, [
        el('span', { textContent: project.name }),
        el('span', { className: 'popover-item-path', textContent: project.path })
      ]));
    }
  }

  function renderHeader({ onSwitchProject } = {}) {
    const snap = state.snap;
    $('repo-title').textContent = snap?.name || 'Skill Workflow';
    $('meta-line').textContent = buildMetaLine(snap);
    renderProjectList(snap?.projects || [], onSwitchProject);
    $('empty-project').classList.toggle('hidden', Boolean(state.cwd) || state.tab === 'commands');
  }

  function renderSubtabs(onSelectTab) {
    const host = $('subtabs');
    clearChildren(host);
    const items = TAB_GROUPS[state.group] || TAB_GROUPS.flow;
    const badges = state.snap?.badges || {};

    items.forEach((item, index) => {
      const active = item.id === state.tab;
      const badgeChildren = [el('span', { textContent: item.label })];
      if (item.id === 'doctor' && badges.doctorAlert) {
        badgeChildren.push(el('span', { className: 'dot warn subtab-dot', title: 'Requiere atención' }));
      }
      if (item.id === 'wiki' && badges.wikiAlerts > 0) {
        badgeChildren.push(el('span', { className: 'subtab-badge', textContent: String(badges.wikiAlerts) }));
      }
      if (item.id === 'log' && badges.activeSpecsCount > 0) {
        badgeChildren.push(el('span', { className: 'subtab-badge', textContent: String(badges.activeSpecsCount) }));
      }

      host.appendChild(el('button', {
        id: `subtab-${item.id}`,
        type: 'button',
        role: 'tab',
        className: `subtab${active ? ' active' : ''}`,
        'data-tab': item.id,
        'aria-controls': `tab-${item.id}`,
        'aria-selected': String(active),
        tabindex: active ? 0 : -1,
        onclick: () => onSelectTab(item.id),
        onkeydown: (event) => bindArrowTabNavigation(event, {
          items,
          currentIndex: index,
          onSelect: (nextItem) => {
            onSelectTab(nextItem.id);
            host.querySelector(`.subtab[data-tab="${nextItem.id}"]`)?.focus();
          }
        })
      }, badgeChildren));
    });
  }

  function bindGroupTabs(onSelectGroup) {
    document.querySelectorAll('.tab[data-group]').forEach((button) => {
      button.addEventListener('click', () => onSelectGroup(button.dataset.group));
      button.addEventListener('keydown', (event) => {
        const currentIndex = GROUP_ORDER.indexOf(button.dataset.group);
        bindArrowTabNavigation(event, {
          items: GROUP_ORDER,
          currentIndex,
          onSelect: (nextGroup) => {
            document.querySelector(`.tab[data-group="${nextGroup}"]`)?.focus();
            onSelectGroup(nextGroup);
          }
        });
      });
    });
  }

  swf.views.header = { renderHeader, renderSubtabs, bindGroupTabs };
})(swf);
