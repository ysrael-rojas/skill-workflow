((swf) => {
  const { $, clearChildren, copyText, dotFor, el } = swf.dom;
  const { state } = swf.stateMod;

  function buildDoctorToolbar(mode, { onRefresh, onRunVerify }) {
    const isVerify = mode === 'verify';
    return el('div', { className: 'header-row' }, [
      el('div', { className: 'segmented' }, [
        el('button', {
          type: 'button',
          className: mode === 'doctor' ? 'active' : '',
          textContent: 'Doctor',
          onclick: () => {
            state.doctorMode = 'doctor';
            void onRefresh();
          }
        }),
        el('button', {
          type: 'button',
          className: isVerify ? 'active' : '',
          textContent: 'Verify',
          onclick: () => {
            state.doctorMode = 'verify';
            void onRefresh();
          }
        }),
        el('button', {
          type: 'button',
          className: mode === 'release' ? 'active' : '',
          textContent: 'Pre-Release',
          onclick: () => {
            state.doctorMode = 'release';
            void onRefresh();
          }
        })
      ]),
      el('span', { className: 'spacer' }),
      !isVerify
        ? el('label', { className: 'switch-row' }, [
            el('input', {
              type: 'checkbox',
              checked: state.doctorOnline,
              onchange: (event) => {
                state.doctorOnline = event.target.checked;
                void onRefresh();
              }
            }),
            el('span', { textContent: 'Online' })
          ])
        : null,
      el('button', {
        type: 'button',
        className: 'btn btn-sm',
        textContent: isVerify ? 'Analizar diff' : 'Re-evaluar',
        onclick: () => void onRefresh()
      }),
      isVerify
        ? el('button', {
            type: 'button',
            className: 'btn btn-sm btn-primary',
            textContent: state.verifyRunning ? 'Ejecutando…' : 'Ejecutar Verify',
            disabled: state.verifyRunning,
            onclick: () => void onRunVerify()
          })
        : null
    ]);
  }

  function renderVerifyView(data) {
    const cards = [];
    const budget = data.budget;
    const linePct = budget && budget.maxDiffLines > 0
      ? Math.min(100, Math.round((budget.totalLines / budget.maxDiffLines) * 100))
      : 0;
    const meterCls = linePct > 100 ? ' danger' : linePct > 75 ? ' warn' : '';

    cards.push(el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', {
          className: 'section-label',
          textContent: `Riesgo: Tier ${data.tier} (${data.risk?.label || 'low'})`
        }),
        el('span', { className: 'xs muted mono', textContent: data.risk?.policySource || 'builtin' })
      ]),
      budget
        ? el('div', { className: 'mb-sm' }, [
            el('div', {
              className: 'xs muted',
              textContent: `Diff Budget: ${budget.totalLines}/${budget.maxDiffLines} líneas · ${budget.filesChanged} archivo(s)`
            }),
            el('div', { className: `meter${meterCls}` }, [el('span', { style: `width:${linePct}%` })])
          ])
        : null,
      (data.risk?.reasons || []).length > 0
        ? el('ul', { className: 'rows' }, data.risk.reasons.map((reason) =>
            el('li', { className: 'row-item' }, [el('span', { className: 'row-sub', textContent: reason })])
          ))
        : null
    ]));

    cards.push(el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Comandos (${data.mode})` })
      ]),
      el('ul', { className: 'rows' }, (data.commands || []).map((check) => {
        const badge = check.status === 'NOT_RUN' ? 'NOT RUN' : check.status;
        return el('li', { className: 'row-item' }, [
          el('span', { className: `dot dot-aligned ${dotFor(check.status)}` }),
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title mono', textContent: check.command ? `${check.name} (${check.command})` : check.name }),
            el('div', { className: 'row-sub', textContent: check.summary })
          ]),
          el('span', { className: `tag${check.status === 'OK' ? ' ok' : check.status === 'FAIL' ? ' danger' : ''}`, textContent: badge })
        ]);
      }))
    ]));

    if ((data.findings || []).length > 0) {
      cards.push(el('div', { className: 'panel-card' }, [
        el('div', { className: 'card-head' }, [
          el('span', { className: 'section-label', textContent: `Hallazgos diff (${data.findings.length})` })
        ]),
        el('ul', { className: 'rows' }, data.findings.map((finding) =>
          el('li', { className: 'row-item' }, [
            el('span', { className: `dot dot-aligned ${dotFor(finding.level)}` }),
            el('div', { className: 'row-main' }, [
              el('div', { className: 'row-title mono', textContent: finding.id }),
              el('div', { className: 'row-sub', textContent: finding.message })
            ])
          ])
        ))
      ]));
    }
    return cards;
  }

  function buildChecksCard(data, isRelease) {
    const okCount = data.checks.filter((check) => check.status === 'OK').length;
    const warnCount = data.checks.filter((check) => check.status === 'WARN').length;
    const failCount = data.checks.filter((check) => check.status === 'FAIL').length;

    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', {
          className: 'section-label',
          textContent: `${okCount} OK · ${warnCount} WARN · ${failCount} FAIL`
        }),
        isRelease
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Copiar prompt tests',
              onclick: () => copyText(
                `Ejecuta las pruebas y verificación completa en "${state.cwd}" antes del release hacia main.`,
                'Prompt copiado'
              )
            })
          : null
      ]),
      el('ul', { className: 'rows' }, data.checks.map((check) =>
        el('li', { className: 'row-item' }, [
          el('span', { className: `dot dot-aligned ${dotFor(check.status)}` }),
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title mono', textContent: check.name }),
            el('div', { className: 'row-sub', textContent: check.detail })
          ])
        ])
      ))
    ]);
  }

  function buildRecommendationsCard(recommendations) {
    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: 'Remediaciones' })
      ]),
      el('ul', { className: 'rows' }, recommendations.map((recommendation) =>
        el('li', { className: 'row-item' }, [
          el('span', { className: 'mono small row-main', textContent: recommendation }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            textContent: 'Copiar',
            onclick: () => copyText(recommendation)
          })
        ])
      ))
    ]);
  }

  function renderDoctorTab({ onRefresh, onRunVerify } = {}) {
    const root = $('tab-doctor');
    clearChildren(root);
    if (!state.cwd) return;

    const mode = state.doctorMode;
    root.appendChild(buildDoctorToolbar(mode, { onRefresh, onRunVerify: onRunVerify || (() => {}) }));

    if (mode === 'verify') {
      if (!state.verifyData) {
        root.appendChild(el('div', {
          className: 'panel-card small muted',
          textContent: 'Analizando diff y estado de verificación…'
        }));
        return;
      }
      for (const card of renderVerifyView(state.verifyData)) {
        root.appendChild(card);
      }
      return;
    }

    const isRelease = mode === 'release';
    const data = isRelease ? state.releaseData : state.doctorData;
    if (!data) {
      root.appendChild(el('div', {
        className: 'panel-card small muted',
        textContent: 'Ejecutando checks…'
      }));
      return;
    }

    root.appendChild(buildChecksCard(data, isRelease));
    if ((data.recommendations || []).length > 0) {
      root.appendChild(buildRecommendationsCard(data.recommendations));
    }
  }

  swf.views.doctor = { renderDoctorTab, renderVerifyView };
})(swf);
