((swf) => {
  const { $, clearChildren, copyText, dotFor, el } = swf.dom;
  const { state } = swf.stateMod;

  function buildDoctorToolbar(isRelease, onRefresh) {
    return el('div', { className: 'header-row' }, [
      el('div', { className: 'segmented' }, [
        el('button', {
          type: 'button',
          className: !isRelease ? 'active' : '',
          textContent: 'Doctor',
          onclick: () => {
            state.doctorMode = 'doctor';
            void onRefresh();
          }
        }),
        el('button', {
          type: 'button',
          className: isRelease ? 'active' : '',
          textContent: 'Pre-Release',
          onclick: () => {
            state.doctorMode = 'release';
            void onRefresh();
          }
        })
      ]),
      el('span', { className: 'spacer' }),
      el('label', { className: 'switch-row' }, [
        el('input', {
          type: 'checkbox',
          checked: state.doctorOnline,
          onchange: (event) => {
            state.doctorOnline = event.target.checked;
            void onRefresh();
          }
        }),
        el('span', { textContent: 'Online' })
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-sm',
        textContent: 'Re-evaluar',
        onclick: () => void onRefresh()
      })
    ]);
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

  function renderDoctorTab({ onRefresh } = {}) {
    const root = $('tab-doctor');
    clearChildren(root);
    if (!state.cwd) return;

    const isRelease = state.doctorMode === 'release';
    const data = isRelease ? state.releaseData : state.doctorData;
    root.appendChild(buildDoctorToolbar(isRelease, onRefresh));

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

  swf.views.doctor = { renderDoctorTab };
})(swf);
