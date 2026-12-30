((swf) => {
  const { apiPost } = swf.api;
  const { $, clearChildren, copyText, el, openWorkspaceFile, showErrorToast, showToast } = swf.dom;
  const { state } = swf.stateMod;

  function buildLogToolbar(onSwitchLogMode) {
    const isSpecs = state.logMode === 'specs';
    return el('div', { className: 'header-row' }, [
      el('div', { className: 'segmented' }, [
        el('button', {
          type: 'button',
          className: !isSpecs ? 'active' : '',
          textContent: 'Micro-cambios',
          onclick: () => onSwitchLogMode('micro')
        }),
        el('button', {
          type: 'button',
          className: isSpecs ? 'active' : '',
          textContent: 'Specs / Planes',
          onclick: () => onSwitchLogMode('specs')
        })
      ])
    ]);
  }

  function buildMicroLogForm(data, { onRefresh, onPollState } = {}) {
    const blocked = Boolean(data?.writeBlocked);
    const prefillFiles = (state.snap?.files || [])
      .map((file) => file.path)
      .filter((filePath) => filePath !== 'docs/registro-cambios.md')
      .join(', ');

    const askedInput = el('textarea', {
      className: 'field-input',
      placeholder: 'Qué se pidió implementar',
      disabled: blocked
    });
    const doneInput = el('textarea', {
      className: 'field-input',
      placeholder: 'Qué se hizo y cómo se verificó',
      disabled: blocked
    });
    const filesInput = el('input', {
      type: 'text',
      className: 'field-input',
      value: prefillFiles,
      placeholder: 'archivo1, archivo2',
      disabled: blocked
    });

    return el('form', {
      className: 'panel-card',
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          await apiPost('/api/log', {
            cwd: state.cwd,
            asked: askedInput.value.trim(),
            done: doneInput.value.trim(),
            files: filesInput.value.trim()
          });
          showToast('Micro-cambio registrado');
          await onRefresh();
          if (typeof onPollState === 'function') await onPollState();
        } catch (err) {
          showErrorToast(err.message);
        }
      }
    }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Registrar micro-cambio' }),
        data?.fileUri
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Abrir archivo',
              onclick: () => openWorkspaceFile(data.fileUri)
            })
          : null
      ]),
      blocked
        ? el('div', {
            className: 'xs text-danger mb-sm',
            textContent: `Bloqueado en rama protegida "${data.currentBranch}".`
          })
        : null,
      el('div', { className: 'field mb-sm' }, [el('label', { textContent: 'Pedido' }), askedInput]),
      el('div', { className: 'field mb-sm' }, [el('label', { textContent: 'Hecho y verificación' }), doneInput]),
      el('div', { className: 'field mb-sm' }, [el('label', { textContent: 'Archivos' }), filesInput]),
      el('button', {
        type: 'submit',
        className: 'btn btn-primary btn-sm',
        textContent: 'Guardar',
        disabled: blocked
      })
    ]);
  }

  function buildMicroLogHistory(data) {
    const card = el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Historial (${data?.total || 0})` })
      ])
    ]);

    if (!data) {
      card.appendChild(el('div', { className: 'small muted', textContent: 'Cargando…' }));
      return card;
    }

    if (!data.entries?.length) {
      card.appendChild(el('div', {
        className: 'small muted',
        textContent: 'Sin micro-cambios registrados todavía.'
      }));
      return card;
    }

    card.appendChild(el('ul', { className: 'rows' }, data.entries.map((entry) => {
      const filesSuffix = entry.files?.length ? ` · ${entry.files.join(', ')}` : '';
      return el('li', { className: 'row-item' }, [
        el('div', { className: 'row-main' }, [
          el('div', { className: 'row-title', textContent: entry.asked }),
          el('div', { className: 'row-sub', textContent: entry.done }),
          el('div', {
            className: 'row-sub mono',
            textContent: `${entry.date} · ${entry.ref}${filesSuffix}`
          })
        ])
      ]);
    })));
    return card;
  }

  function buildSpecsListCard(specsData) {
    if (!specsData) {
      return el('div', { className: 'panel-card small muted', textContent: 'Cargando specs…' });
    }
    const specs = specsData.specs || [];
    const card = el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Specs / Planes (${specs.length})` }),
        el('span', { className: 'xs faint mono', textContent: specsData.mode === 'external' ? 'external' : 'docs/specs' })
      ])
    ]);
    if (specs.length === 0) {
      card.appendChild(el('div', {
        className: 'small muted',
        textContent: 'Sin specs registrados aún. Pide una funcionalidad mediana o grande para generar el primero.'
      }));
      return card;
    }

    card.appendChild(el('ul', { className: 'rows' }, specs.map((spec) => {
      const statusVariant = spec.status === 'done' ? ' ok' : spec.status === 'in-progress' ? ' warn' : '';
      const swarmPrompt = `/swarm implementa el spec ${spec.relPath} siguiendo sus slices y pasa clean-code-review + swf verify`;
      return el('li', { className: 'row-item' }, [
        el('div', { className: 'row-main' }, [
          el('div', { className: 'row-title', textContent: spec.title }),
          el('div', { className: 'btn-row mt-sm' }, [
            el('span', { className: `tag${statusVariant}`, textContent: spec.status }),
            el('span', { className: 'tag', textContent: `${spec.gates}P` }),
            el('span', { className: 'tag', textContent: `T${spec.tier}` }),
            el('span', { className: 'xs muted mono', textContent: `${spec.tasksDone}/${spec.tasksTotal} tareas` })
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
    })));
    return card;
  }

  function renderLogTab({ onRefresh, onPollState, onSwitchLogMode } = {}) {
    const root = $('tab-log');
    clearChildren(root);
    if (!state.cwd) return;

    root.appendChild(buildLogToolbar(onSwitchLogMode || (() => {})));
    if (state.logMode === 'specs') {
      root.appendChild(buildSpecsListCard(state.specsData));
      return;
    }

    root.appendChild(buildMicroLogForm(state.changelog, { onRefresh, onPollState }));
    root.appendChild(buildMicroLogHistory(state.changelog));
  }

  swf.views.log = { renderLogTab };
})(swf);
