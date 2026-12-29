((swf) => {
  const { $, clearChildren, copyText, el } = swf.dom;
  const { state } = swf.stateMod;

  function renderCommandsList(host) {
    clearChildren(host);
    const needle = state.commandQuery.trim().toLowerCase();
    let matchCount = 0;

    for (const group of state.commands?.groups || []) {
      const filtered = (group.commands || []).filter((command) => {
        if (!needle) return true;
        return `${command.name} ${command.usage} ${command.description}`.toLowerCase().includes(needle);
      });
      if (!filtered.length) continue;
      matchCount += filtered.length;

      host.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: group.title })
        ]),
        el('ul', { className: 'rows' }, filtered.map((command) =>
          el('li', { className: 'row-item' }, [
            el('div', { className: 'row-main' }, [
              el('div', { className: 'mono small', textContent: command.usage }),
              el('div', { className: 'row-sub', textContent: command.description })
            ]),
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              textContent: 'Copiar',
              onclick: () => copyText(`swf ${command.name}`)
            })
          ])
        ))
      ]));
    }

    if (matchCount === 0) {
      host.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Sin coincidencias.' }));
    }
  }

  function renderCommandsTab() {
    const root = $('tab-commands');
    clearChildren(root);

    const listHost = el('div', { className: 'stack-sm' });
    const searchInput = el('input', {
      type: 'search',
      className: 'field-input',
      placeholder: 'Filtrar comandos (guide, wiki, release, ui)…',
      value: state.commandQuery,
      oninput: (event) => {
        state.commandQuery = event.target.value;
        renderCommandsList(listHost);
      }
    });

    root.appendChild(searchInput);
    root.appendChild(listHost);

    if (!state.commands) {
      listHost.appendChild(el('div', { className: 'panel-card small muted', textContent: 'Cargando comandos…' }));
      return;
    }
    renderCommandsList(listHost);
  }

  swf.views.commands = { renderCommandsList, renderCommandsTab };
})(swf);
