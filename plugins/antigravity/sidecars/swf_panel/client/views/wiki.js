((swf) => {
  const { apiPost } = swf.api;
  const {
    $,
    clearChildren,
    codeBlock,
    copyText,
    el,
    openWorkspaceFile,
    showErrorToast,
    showToast
  } = swf.dom;
  const { state } = swf.stateMod;

  const METER_DANGER_THRESHOLD = 90;
  const METER_WARN_THRESHOLD = 75;
  const GOTCHA_TYPES = ['gotcha', 'contradiction', 'friction'];

  function meterVariantClass(percent) {
    if (percent > METER_DANGER_THRESHOLD) return ' danger';
    if (percent > METER_WARN_THRESHOLD) return ' warn';
    return '';
  }

  function buildMeterItem(label, value, max) {
    const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
    return el('div', {}, [
      el('div', { className: 'xs muted', textContent: `${label}: ${value}/${max}` }),
      el('div', { className: `meter${meterVariantClass(percent)}` }, [
        el('span', { style: `width:${percent}%` })
      ])
    ]);
  }

  async function transitionGotchaStatus({ itemId, status, label, onRefresh }) {
    try {
      await apiPost('/api/wiki/gotcha/resolve', { cwd: state.cwd, id: itemId, status });
      showToast(`[${itemId}] ${label}`);
      await onRefresh();
    } catch (err) {
      showErrorToast(err.message);
    }
  }

  function buildWikiStatusCard(wikiData, { onRefresh, onPollState }) {
    const status = wikiData.status || {};
    const toggleInput = el('input', {
      type: 'checkbox',
      checked: Boolean(status.enabled),
      onchange: async (event) => {
        const enabled = event.target.checked;
        try {
          await apiPost('/api/wiki/toggle', { cwd: state.cwd, enabled });
          showToast(`Wiki ${enabled ? 'activada' : 'desactivada'}`);
          await onPollState();
          await onRefresh();
        } catch (err) {
          event.target.checked = !enabled;
          showErrorToast(err.message);
        }
      }
    });

    const stats = status.indexStats;
    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', {
          className: 'section-label',
          textContent: `Wiki (${status.mode}) · ${status.trusted ? 'aprobada' : 'sin aprobar'}`
        }),
        el('label', { className: 'switch-row' }, [
          toggleInput,
          el('span', { textContent: status.enabled ? 'Activa' : 'Off' })
        ])
      ]),
      stats
        ? el('div', { className: 'meter-row' }, [
            buildMeterItem('index.md líneas', stats.indexLines, stats.maxLines),
            buildMeterItem('index.md bytes', stats.indexBytes, stats.maxBytes)
          ])
        : null,
      el('div', { className: 'btn-row mt-md' }, [
        status.indexUri
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Abrir index.md',
              onclick: () => openWorkspaceFile(status.indexUri)
            })
          : null,
        status.gotchasUri
          ? el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              textContent: 'Abrir gotchas.md',
              onclick: () => openWorkspaceFile(status.gotchasUri)
            })
          : null,
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Copiar prompt Bootstrap',
          onclick: () => copyText(
            `Inspecciona "${state.cwd}" en solo lectura y haz bootstrap de la LLM Wiki.`,
            'Prompt copiado'
          )
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          textContent: 'Copiar Revisión N1',
          onclick: () => copyText(
            wikiData.review?.prompt || `Revisa gotchas.md en "${state.cwd}".`,
            'Prompt copiado'
          )
        })
      ])
    ]);
  }

  function buildWikiSearchCard(searchData, onRefresh) {
    const searchInput = el('input', {
      type: 'search',
      className: 'field-input',
      placeholder: 'Buscar en wiki…',
      value: state.wikiQuery
    });

    const card = el('form', {
      className: 'panel-card',
      onsubmit: (event) => {
        event.preventDefault();
        state.wikiQuery = searchInput.value.trim();
        void onRefresh();
      }
    }, [
      el('div', { className: 'header-row' }, [
        searchInput,
        el('button', { type: 'submit', className: 'btn btn-sm', textContent: 'Buscar' })
      ])
    ]);

    if (searchData?.results?.length) {
      card.appendChild(el('ul', { className: 'rows mt-sm' }, searchData.results.map((hit) =>
        el('li', { className: 'row-item' }, [
          el('div', { className: 'row-main' }, [
            el('div', { className: 'mono xs', textContent: `${hit.file}:${hit.line}` }),
            el('div', { className: 'row-sub', textContent: hit.snippet })
          ])
        ])
      )));
    }
    return card;
  }

  function buildGotchaForm(onRefresh) {
    const titleInput = el('input', { type: 'text', className: 'field-input', placeholder: 'Título' });
    const typeSelect = el('select', { className: 'field-input' },
      GOTCHA_TYPES.map((type) => el('option', { value: type, textContent: type }))
    );
    const sourcesInput = el('input', { type: 'text', className: 'field-input', placeholder: 'src/a.mjs' });
    const detailInput = el('textarea', {
      className: 'field-input',
      placeholder: 'Detalle e impacto (sin secretos)'
    });

    return el('form', {
      className: 'divider-top',
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const res = await apiPost('/api/wiki/gotcha', {
            cwd: state.cwd,
            title: titleInput.value.trim(),
            type: typeSelect.value,
            sources: sourcesInput.value.trim(),
            detail: detailInput.value.trim()
          });
          showToast(`Gotcha [${res.id}] agregado`);
          await onRefresh();
        } catch (err) {
          showErrorToast(err.message);
        }
      }
    }, [
      el('div', { className: 'form-grid mb-xs' }, [titleInput, typeSelect, sourcesInput]),
      el('div', { className: 'mb-xs' }, [detailInput]),
      el('button', { type: 'submit', className: 'btn btn-primary btn-sm', textContent: 'Agregar gotcha' })
    ]);
  }

  function buildWikiGotchasCard(wikiData, onRefresh) {
    const items = wikiData.review?.items || [];
    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', {
          className: 'section-label',
          textContent: `Gotchas (${wikiData.review?.openCount || 0} abiertos)`
        }),
        el('span', { className: 'xs muted', textContent: `${wikiData.lint?.checks?.length || 0} lint` })
      ]),
          items.length
        ? el('ul', { className: 'rows mb-md' }, items.map((item) => {
            const isOpen = item.status === 'open';
            const detailSuffix = item.detail ? ` — ${item.detail}` : '';
            const promoLabel = isOpen && item.promotion?.label ? ` · Promoción: ${item.promotion.label}` : '';
            const promotePrompt = `Promueve [${item.id}] "${item.title}" usando el nivel recomendado: ${item.promotion?.label || 'test de regresión'} en "${state.cwd}".`;
            return el('li', { className: 'row-item' }, [
              el('span', { className: `dot dot-aligned ${isOpen ? 'warn' : 'ok'}` }),
              el('div', { className: 'row-main' }, [
                el('div', { className: 'row-title', textContent: `[${item.id}] ${item.title}` }),
                el('div', {
                  className: 'row-sub',
                  textContent: `${item.type} · ${item.status}${promoLabel}${detailSuffix}`
                })
              ]),
              isOpen
                ? el('div', { className: 'btn-row' }, [
                    el('button', {
                      type: 'button',
                      className: 'btn btn-sm btn-ghost',
                      textContent: 'Copiar prompt',
                      onclick: () => copyText(promotePrompt, 'Prompt de promoción copiado')
                    }),
                    el('button', {
                      type: 'button',
                      className: 'btn btn-sm',
                      textContent: 'Resolver',
                      onclick: () => transitionGotchaStatus({
                        itemId: item.id,
                        status: 'resolved',
                        label: 'resuelto',
                        onRefresh
                      })
                    }),
                    el('button', {
                      type: 'button',
                      className: 'btn btn-sm',
                      textContent: 'Promover',
                      onclick: () => transitionGotchaStatus({
                        itemId: item.id,
                        status: 'promoted',
                        label: 'promovido',
                        onRefresh
                      })
                    })
                  ])
                : null
            ]);
          }))
        : el('div', { className: 'small muted mb-md', textContent: 'Sin gotchas.' }),
      buildGotchaForm(onRefresh)
    ]);
  }

  function buildWikiEscapesCard(wikiData, onRefresh) {
    const escapes = wikiData.review?.escapes || [];
    if (escapes.length === 0) return null;

    return el('div', { className: 'panel-card' }, [
      el('div', { className: 'card-head' }, [
        el('span', { className: 'section-label', textContent: `Escapes recientes (${escapes.length})` }),
        el('span', { className: 'xs muted', textContent: 'git revert' })
      ]),
      el('ul', { className: 'rows' }, escapes.map((esc) =>
        el('li', { className: 'row-item' }, [
          el('span', { className: 'dot dot-aligned danger' }),
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title', textContent: esc.subject }),
            el('div', { className: 'row-sub mono', textContent: `${esc.hash} · ${esc.date}` })
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            textContent: 'Registrar gotcha',
            onclick: async () => {
              try {
                const res = await apiPost('/api/wiki/gotcha', {
                  cwd: state.cwd,
                  title: esc.suggestedGotchaTitle || `Escape (${esc.hash})`,
                  type: 'gotcha',
                  detail: `Escape detectado desde git revert (${esc.hash}): ${esc.subject}`
                });
                showToast(`Escape [${res.id}] registrado`);
                await onRefresh();
              } catch (err) {
                showErrorToast(err.message);
              }
            }
          })
        ])
      ))
    ]);
  }

  function renderWikiTab(actions = {}) {
    const root = $('tab-wiki');
    clearChildren(root);
    if (!state.cwd) return;

    const wikiData = state.wiki;
    if (!wikiData) {
      root.appendChild(el('div', {
        className: 'panel-card small muted',
        textContent: 'Cargando wiki…'
      }));
      return;
    }

    if (!wikiData.status?.mode) {
      root.appendChild(el('div', { className: 'panel-card' }, [
        el('div', { className: 'section-label', textContent: 'LLM Wiki (opcional)' }),
        el('p', { className: 'small muted', textContent: 'Este proyecto no tiene wiki inicializada.' }),
        codeBlock('Inicializar', 'swf wiki init')
      ]));
      return;
    }

    root.appendChild(buildWikiStatusCard(wikiData, actions));
    const escapesCard = buildWikiEscapesCard(wikiData, actions.onRefresh);
    if (escapesCard) root.appendChild(escapesCard);
    root.appendChild(buildWikiSearchCard(wikiData.search, actions.onRefresh));
    root.appendChild(buildWikiGotchasCard(wikiData, actions.onRefresh));
  }

  swf.views.wiki = { renderWikiTab, buildWikiEscapesCard };
})(swf);
