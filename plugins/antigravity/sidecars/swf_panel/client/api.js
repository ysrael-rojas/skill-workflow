((swf) => {
  const { currentConversationId, isLatestRequest, nextRequestId, state } = swf.stateMod;

  function getFetcher() {
    return window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  }

  function withQuery(endpoint, extra = {}) {
    const query = new URLSearchParams();
    if (state.cwd) query.set('cwd', state.cwd);
    const conversationId = currentConversationId();
    if (conversationId) query.set('conversationId', conversationId);
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && String(value) !== '') {
        query.set(key, String(value));
      }
    }
    const serialized = query.toString();
    return serialized ? `${endpoint}?${serialized}` : endpoint;
  }

  async function apiGet(url, { backgroundPoll = false } = {}) {
    const init = backgroundPoll
      ? { method: 'GET', headers: { 'X-Sidecar-Background-Poll': '1' } }
      : { method: 'GET' };
    const response = await getFetcher()(url, init);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body?.error || `${url}: ${response.status}`);
    }
    return body;
  }

  async function apiPost(url, payload = {}) {
    const response = await getFetcher()(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.ok === false) {
      throw new Error(body?.error || `${url}: ${response.status}`);
    }
    return body;
  }

  /**
   * Wraps a GET request with a monotonic channel ID so out-of-order responses are discarded.
   */
  async function apiGetLatest(channel, url, options = {}) {
    const requestId = nextRequestId(channel);
    const data = await apiGet(url, options);
    if (!isLatestRequest(channel, requestId)) {
      return { stale: true, data: null };
    }
    return { stale: false, data };
  }

  swf.api = { withQuery, apiGet, apiPost, apiGetLatest };
})(swf);
