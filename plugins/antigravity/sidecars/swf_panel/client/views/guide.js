((swf) => {
  const { apiPost } = swf.api;
  const {
    $,
    clearChildren,
    codeBlock,
    copyText,
    el,
    isSafeHttpUrl,
    showErrorToast,
    showToast
  } = swf.dom;
  const { state } = swf.stateMod;

  const COMMIT_TYPES = ['feat', 'fix', 'docs', 'test', 'ci', 'chore', 'refactor'];

  function defaultGuideStep(guideData) {
    if (!guideData) return 'commit';
    const workingTreeTotal = state.snap?.status?.workingTree?.total || 0;
    const ahead = state.snap?.graph?.upstream?.ahead || 0;
    if (workingTreeTotal > 0) return 'commit';
    if (ahead > 0 || !state.snap?.graph?.upstream) return 'push';
    if (guideData.pr?.postMerge?.commands?.length > 0 && state.snap?.status?.branchSync?.leftAhead > 0) {
      return 'pr';
    }
    return 'commit';
  }

  function renderNoticeList(container, items, className) {
    for (const item of items || []) {
      container.appendChild(el('div', { className, textContent: item }));
    }
  }

  function renderGuideFilters(guideData, onRefresh) {
    const filters = state.guideFilters;
    return el('form', {
      className: 'mt-md divider-top',
      onsubmit: (event) => {
        event.preventDefault();
        void onRefresh();
      }
    }, [
      el('div', { className: 'form-grid' }, [
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Shell' }),
          el('select', {
            className: 'field-input',
            value: filters.shell || guideData?.shell || 'ps',
            onchange: (event) => {
              filters.shell = event.target.value;
              void onRefresh();
            }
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
            placeholder: guideData?.pr?.baseBranch || 'main',
            value: filters.base,
            oninput: (event) => { filters.base = event.target.value; }
          })
        ]),
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Tipo' }),
          el('select', {
            className: 'field-input',
            value: filters.type,
            onchange: (event) => {
              filters.type = event.target.value;
              void onRefresh();
            }
          }, [
            el('option', { value: '', textContent: 'Auto' }),
            ...COMMIT_TYPES.map((type) => el('option', { value: type, textContent: type }))
          ])
        ]),
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Alcance' }),
          el('input', {
            type: 'text',
            className: 'field-input',
            placeholder: 'ui, cli',
            value: filters.scope,
            oninput: (event) => { filters.scope = event.target.value; }
          })
        ]),
        el('div', { className: 'field' }, [
          el('label', { textContent: 'Mensaje' }),
          el('input', {
            type: 'text',
            className: 'field-input',
            placeholder: 'opcional',
            value: filters.msg,
            oninput: (event) => { filters.msg = event.target.value; }
          })
        ])
      ]),
      el('div', { className: 'btn-row mt-sm' }, [
        el('button', { type: 'submit', className: 'btn btn-primary btn-sm', textContent: 'Aplicar' }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Limpiar',
          onclick: () => {
            state.guideFilters = { shell: '', base: '', type: '', scope: '', msg: '' };
            void onRefresh();
          }
        })
      ])
    ]);
  }

  function renderGuideToolbar(guideData, { onRefresh, onPollState }) {
    const autoToggle = el('input', {
      type: 'checkbox',
      checked: Boolean(guideData?.gitGuideEnabled ?? state.snap?.gitGuideEnabled),
      onchange: async (event) => {
        const enabled = event.target.checked;
        try {
          await apiPost('/api/git-guide', { cwd: state.cwd, enabled });
          showToast(`Modo guía automático ${enabled ? 'ON' : 'OFF'}`);
          await onPollState();
          await onRefresh();
        } catch (err) {
          event.target.checked = !enabled;
          showErrorToast(err.message);
        }
      }
    });

    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'header-row' }, [
        el('label', { className: 'switch-row' }, [
          autoToggle,
          el('span', { textContent: 'Auto en chat (gitGuide)' })
        ]),
        el('span', { className: 'spacer' }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: state.guideFiltersOpen ? 'Ocultar filtros' : 'Filtros',
          onclick: () => {
            state.guideFiltersOpen = !state.guideFiltersOpen;
            renderGuideTab({ onRefresh, onPollState });
          }
        })
      ]),
      state.guideFiltersOpen ? renderGuideFilters(guideData, onRefresh) : null
    ]);
  }

  function buildCommitStepBody(commit) {
    const box = el('div', {});
    renderNoticeList(box, commit?.warnings, 'xs text-danger mt-xs');
    renderNoticeList(box, commit?.notes, 'xs muted mt-xs');
    if (commit?.recommendedMessage) {
      box.appendChild(codeBlock('Mensaje sugerido', commit.recommendedMessage, 'Mensaje copiado'));
    }
    if ((commit?.commands || []).length > 0) {
      box.appendChild(codeBlock('Comandos', commit.commands.join('\n')));
    }
    return box;
  }

  function buildPushStepBody(push) {
    const box = el('div', {});
    renderNoticeList(box, push?.warnings, 'xs text-danger mt-xs');
    renderNoticeList(box, push?.notes, 'xs muted mt-xs');
    if ((push?.commands || []).length > 0) {
      box.appendChild(codeBlock('Comandos', push.commands.join('\n')));
    }
    return box;
  }

  function buildPrStepBody(pr) {
    const box = el('div', {});
    renderNoticeList(box, pr?.notes, 'xs muted mt-xs');
    if (pr?.title) box.appendChild(codeBlock('Título', pr.title, 'Título copiado'));
    if (pr?.body) box.appendChild(codeBlock('Cuerpo Markdown', pr.body, 'Cuerpo copiado'));
    if ((pr?.consoleCommands || []).length > 0) {
      box.appendChild(codeBlock('Consola (gh)', pr.consoleCommands.join('\n')));
    }
    if (isSafeHttpUrl(pr?.webUrl)) {
      box.appendChild(el('div', { className: 'btn-row mt-sm' }, [
        el('a', {
          href: pr.webUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'btn btn-sm',
          textContent: 'Abrir compare en GitHub'
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm btn-ghost',
          textContent: 'Copiar URL',
          onclick: () => copyText(pr.webUrl, 'URL copiada')
        })
      ]));
    }
    return box;
  }

  function buildPostMergeStepBody(postMerge) {
    const box = el('div', {});
    if (!postMerge || !postMerge.commands?.length) {
      box.appendChild(el('div', {
        className: 'xs muted mt-sm',
        textContent: 'Sin pasos post-merge pendientes para esta rama.'
      }));
      return box;
    }
    renderNoticeList(box, postMerge.notes, 'xs muted mt-xs');
    box.appendChild(codeBlock('Comandos post-merge', postMerge.commands.join('\n')));
    return box;
  }

  function buildGuideSteps(guideData) {
    return [
      {
        id: 'commit',
        num: '1',
        title: 'Commit',
        summary: guideData.commit?.recommendedMessage ? 'sugerencia lista' : 'limpio',
        build: () => buildCommitStepBody(guideData.commit)
      },
      {
        id: 'push',
        num: '2',
        title: 'Push',
        summary: guideData.push?.commands?.length ? 'listo' : '—',
        build: () => buildPushStepBody(guideData.push)
      },
      {
        id: 'pr',
        num: '3',
        title: `PR (${guideData.pr?.headBranch || '?'} → ${guideData.pr?.baseBranch || 'main'})`,
        summary: guideData.pr?.baseBranch || 'main',
        build: () => buildPrStepBody(guideData.pr)
      },
      {
        id: 'post',
        num: '4',
        title: 'Post-Merge',
        summary: guideData.pr?.postMerge?.mode || 'sync',
        build: () => buildPostMergeStepBody(guideData.pr?.postMerge)
      }
    ];
  }

  function renderGuideTab(actions = {}) {
    const root = $('tab-guide');
    clearChildren(root);
    if (!state.cwd) return;

    const guideData = state.guide;
    const activeStep = state.guideOpenStep || defaultGuideStep(guideData);
    root.appendChild(renderGuideToolbar(guideData, actions));

    if (!guideData) {
      root.appendChild(el('div', {
        className: 'panel-card small muted',
        textContent: 'Cargando guía Git & PR…'
      }));
      return;
    }

    const stepper = el('div', { className: 'stepper' });
    for (const step of buildGuideSteps(guideData)) {
      const isOpen = step.id === activeStep;
      stepper.appendChild(el('div', { className: `step${isOpen ? ' is-current' : ''}` }, [
        el('button', {
          type: 'button',
          className: 'step-head',
          'aria-expanded': String(isOpen),
          onclick: () => {
            state.guideOpenStep = isOpen ? '' : step.id;
            renderGuideTab(actions);
          }
        }, [
          el('span', { className: 'step-num', textContent: step.num }),
          el('span', { className: 'step-title', textContent: step.title }),
          el('span', { className: 'step-summary mono', textContent: step.summary })
        ]),
        isOpen ? el('div', { className: 'step-body' }, step.build()) : null
      ]));
    }
    root.appendChild(stepper);
  }

  swf.views.guide = { renderGuideTab };
})(swf);
