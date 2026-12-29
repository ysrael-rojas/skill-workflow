((swf) => {
  const { apiPost } = swf.api;
  const { $, clearChildren, el, openWorkspaceFile, showErrorToast, showToast } = swf.dom;
  const { state } = swf.stateMod;

  function buildMicroLogForm(data, onRefresh) {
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

  function renderLogTab({ onRefresh } = {}) {
    const root = $('tab-log');
    clearChildren(root);
    if (!state.cwd) return;

    root.appendChild(buildMicroLogForm(state.changelog, onRefresh));
    root.appendChild(buildMicroLogHistory(state.changelog));
  }

  swf.views.log = { renderLogTab };
})(swf);
