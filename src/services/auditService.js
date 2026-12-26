const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
export const VERITY_ACCESS_TOKEN_KEY = 'verity_access_token';

export function getStoredAccessToken() {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.localStorage.getItem(VERITY_ACCESS_TOKEN_KEY);
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

export function setStoredAccessToken(token) {
  if (typeof window === 'undefined') return;
  try {
    if (token && String(token).trim()) {
      window.localStorage.setItem(VERITY_ACCESS_TOKEN_KEY, String(token).trim());
    } else {
      window.localStorage.removeItem(VERITY_ACCESS_TOKEN_KEY);
    }
  } catch {
    // Ignore storage failures in private browsing
  }
}

export function clearStoredAccessToken() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(VERITY_ACCESS_TOKEN_KEY);
  } catch {
    // Ignore storage failures
  }
}

function buildAuthHeaders(extraHeaders = {}) {
  const token = getStoredAccessToken();
  return token ? { ...extraHeaders, Authorization: `Bearer ${token}` } : { ...extraHeaders };
}

function stageIndexFromProgress(progress) {
  if (progress >= 85) return 2;
  if (progress >= 65) return 1;
  return 0;
}

function _format_api_error_detail(payload, fallback_message) {
  const detail = payload?.detail ?? payload?.message;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const msgs = detail
      .map((item) => (typeof item === 'string' ? item : item?.msg || JSON.stringify(item)))
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join('; ');
  }
  return fallback_message;
}

function _buildStructuredApiError(payload, fallbackMessage) {
  const errObj = new Error(_format_api_error_detail(payload, fallbackMessage));
  if (payload && typeof payload === 'object') {
    if (payload.error_code) errObj.error_code = payload.error_code;
    if (payload.user_tier) errObj.user_tier = payload.user_tier;
    if (payload.incident_id) errObj.incident_id = payload.incident_id;
    if (payload.timestamp_ist) errObj.timestamp_ist = payload.timestamp_ist;
    if (payload.support_email) errObj.support_email = payload.support_email;
    if (payload.detail) errObj.detail = payload.detail;
  }
  return errObj;
}

/**
 * Runs a live video or post audit via the FastAPI job queue:
 * - POST /api/analyze -> { job_id }
 * - Poll GET /api/status/{job_id} until completed or error
 * Calls `onProgress({ progress, stepLabel, stageIndex })` as the pipeline advances.
 */
export async function submitAudit({
  url,
  file,
  prioritizeToolFinder = false,
  forceRefresh = false,
  onStageChange,
  onProgress,
  signal,
}) {
  const emitProgress = (progress, stepLabel) => {
    if (signal?.aborted) return;
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    const idx = stageIndexFromProgress(clamped);
    onStageChange?.(idx, stepLabel);
    onProgress?.({ progress: clamped, stepLabel, stageIndex: idx });
  };

  const formData = new FormData();
  if (file) {
    formData.append('file', file);
  } else if (url) {
    formData.append('url', url.trim());
  } else {
    throw new Error(
      'Please provide an Instagram Reel, YouTube, Reddit, or X (Twitter) URL, or upload a media file.'
    );
  }
  formData.append('prioritize_tool_finder', prioritizeToolFinder ? 'true' : 'false');
  if (forceRefresh) {
    formData.append('force_refresh', 'true');
  }

  emitProgress(5, 'Starting audit job...');

  try {
    const startResponse = await fetch(`${API_BASE_URL}/api/analyze`, {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: formData,
      signal,
    });

    let startPayload = null;
    try {
      startPayload = await startResponse.json();
    } catch {
      startPayload = null;
    }

    if (!startResponse.ok) {
      throw _buildStructuredApiError(
        startPayload,
        `Request failed with status ${startResponse.status}.`
      );
    }

    const jobId = startPayload?.job_id;
    if (!jobId) {
      throw new Error('Backend did not return a valid audit job ID.');
    }

    // Poll GET /api/status/{job_id} every 400ms until completed or error
    const jobCreatedAt = Date.now();
    let didRetryInitial404 = false;
    while (!signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const statusResponse = await fetch(`${API_BASE_URL}/api/status/${jobId}`, { signal });
      let statusPayload = null;
      try {
        statusPayload = await statusResponse.json();
      } catch {
        statusPayload = null;
      }

      if (!statusResponse.ok) {
        if (
          statusResponse.status === 404 &&
          !didRetryInitial404 &&
          Date.now() - jobCreatedAt <= 1000
        ) {
          didRetryInitial404 = true;
          continue;
        }
        throw new Error(
          _format_api_error_detail(
            statusPayload,
            `Failed to check job status (${statusResponse.status}).`
          )
        );
      }

      const pct = Number.isFinite(statusPayload?.progress) ? statusPayload.progress : 15;
      const label = statusPayload?.step_label || 'Processing video...';
      emitProgress(pct, label);

      if (statusPayload?.status === 'completed') {
        emitProgress(100, 'Audit complete');
        return statusPayload.result;
      }

      if (statusPayload?.status === 'error' || statusPayload?.status === 'failed') {
        if (statusPayload?.error_payload && typeof statusPayload.error_payload === 'object') {
          throw _buildStructuredApiError(statusPayload.error_payload, statusPayload?.error || 'Audit failed.');
        }
        throw new Error(statusPayload?.error || 'Audit failed.');
      }
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        `Unable to reach the Verity backend at ${API_BASE_URL}. Make sure the FastAPI server is running.`
      );
    }
    throw err;
  }
}

/**
 * Starts a multi-link batch audit job via POST /api/audit/batch.
 * Keeps single-URL submitAudit completely untouched.
 */
export async function startBatchAudit(
  urls,
  { prioritizeToolFinder = false, forceRefresh = false, signal } = {}
) {
  const cleanList = (Array.isArray(urls) ? urls : [])
    .map((u) => String(u || '').trim())
    .filter(Boolean);

  if (cleanList.length === 0) {
    throw new Error('Please paste at least 1 URL to run a batch audit.');
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/audit/batch`, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        urls: cleanList,
        prioritize_tool_finder: Boolean(prioritizeToolFinder),
        force_refresh: Boolean(forceRefresh),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(
      `Unable to reach the Verity backend at ${API_BASE_URL}. Make sure the FastAPI server is running.`
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw _buildStructuredApiError(
      payload,
      `Batch audit request failed (${response.status}).`
    );
  }

  if (!payload?.batch_id) {
    throw new Error('Backend did not return a valid batch audit ID.');
  }

  return payload;
}

/**
 * Polls GET /api/audit/batch/{batch_id} until the batch finishes
 * ('completed' | 'partial_failure' | 'failed') or the signal aborts.
 */
export async function pollBatchAudit(batchId, onProgress, { signal, intervalMs = 600 } = {}) {
  const cleanId = String(batchId || '').trim();
  if (!cleanId) {
    throw new Error('Missing batch audit ID.');
  }

  while (!signal?.aborted) {
    let response;
    try {
      response = await fetch(`${API_BASE_URL}/api/audit/batch/${encodeURIComponent(cleanId)}`, {
        method: 'GET',
        headers: buildAuthHeaders(),
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error(
        `Unable to reach the Verity backend at ${API_BASE_URL}. Make sure the FastAPI server is running.`
      );
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw _buildStructuredApiError(
        payload,
        `Failed to fetch batch status (${response.status}).`
      );
    }

    onProgress?.(payload);

    if (
      payload?.status === 'completed' ||
      payload?.status === 'partial_failure' ||
      payload?.status === 'failed'
    ) {
      return payload;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new DOMException('Aborted', 'AbortError');
}

export async function sendFollowUpQuestion({
  audit_context,
  history = [],
  question,
  audit_id,
  history_id = null,
  session_id,
  signal,
}) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    throw new Error('Please enter a follow-up question.');
  }
  const cleanHistoryId = String(history_id || '').trim();

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        audit_context,
        history,
        question: cleanQuestion,
        ...(audit_id ? { audit_id } : {}),
        ...(cleanHistoryId ? { history_id: cleanHistoryId } : {}),
        ...(session_id ? { session_id } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(
      `Unable to reach the Verity backend at ${API_BASE_URL}. Make sure the FastAPI server is running.`
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.status === 402 || payload?.error === 'FREE_LIMIT_REACHED') {
    const limitErr = new Error(
      'You have used all 3 free questions for this audit. Upgrade to Verity Pro to continue.'
    );
    limitErr.code = 'FREE_LIMIT_REACHED';
    throw limitErr;
  }

  if (!response.ok) {
    throw _buildStructuredApiError(
      payload,
      `Follow-up request failed (${response.status}).`
    );
  }

  if (!payload?.answer) {
    throw new Error('Assistant returned an empty response. Please try again.');
  }

  return payload.answer;
}

export async function fetchAuditHistory({ limit = 100, q = '', platform = '', signal } = {}) {
  const token = getStoredAccessToken();
  if (!token) {
    const authErr = new Error('Please sign in again to access your encrypted audit history.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  const params = new URLSearchParams({ limit: String(limit) });
  if (q && String(q).trim()) params.set('q', String(q).trim());
  if (platform && String(platform).trim() && String(platform).trim().toLowerCase() !== 'all') {
    params.set('platform', String(platform).trim().toLowerCase());
  }
  const res = await fetch(`${API_BASE_URL}/api/history?${params.toString()}`, {
    headers: buildAuthHeaders(),
    signal,
  });
  if (res.status === 401) {
    const authErr = new Error('Your session expired. Please sign in again to access your audit history.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  if (!res.ok) {
    throw new Error(`Unable to load audit history (${res.status}).`);
  }
  const data = await res.json();
  return Array.isArray(data?.history) ? data.history : [];
}

export async function fetchAuditHistoryItem(historyId, { signal } = {}) {
  const cleanId = String(historyId || '').trim();
  const token = getStoredAccessToken();
  if (!cleanId || !token) {
    const authErr = new Error('Please sign in again to open this saved audit.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  const res = await fetch(
    `${API_BASE_URL}/api/history/${encodeURIComponent(cleanId)}`,
    { headers: buildAuthHeaders(), signal }
  );
  if (res.status === 401) {
    const authErr = new Error('Your session expired. Please sign in again.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  if (!res.ok) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    throw new Error(
      _format_api_error_detail(payload, `Unable to open saved audit (${res.status}).`)
    );
  }
  return res.json();
}

export async function deleteAuditHistoryItem(historyId) {
  const cleanId = String(historyId || '').trim();
  const token = getStoredAccessToken();
  if (!cleanId || !token) {
    const authErr = new Error('Please sign in again to delete this entry.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  const res = await fetch(
    `${API_BASE_URL}/api/history/${encodeURIComponent(cleanId)}`,
    { method: 'DELETE', headers: buildAuthHeaders() }
  );
  if (res.status === 401) {
    const authErr = new Error('Your session expired. Please sign in again.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  if (!res.ok) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    throw new Error(
      _format_api_error_detail(payload, `Unable to delete history entry (${res.status}).`)
    );
  }
  return true;
}

export const getHistoryItem = fetchAuditHistoryItem;
export const deleteHistoryItem = deleteAuditHistoryItem;

export async function clearUserHistory() {
  const token = getStoredAccessToken();
  if (!token) {
    const authErr = new Error('Please sign in again to clear your history.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  const res = await fetch(`${API_BASE_URL}/api/history`, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
  });
  if (res.status === 401) {
    const authErr = new Error('Your session expired. Please sign in again.');
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  if (!res.ok) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    throw new Error(
      _format_api_error_detail(payload, `Unable to clear audit history (${res.status}).`)
    );
  }
  return res.json();
}

export async function searchLiveCreator(query, platform = 'all', { signal } = {}) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery.length < 2) {
    throw new Error('Enter at least 2 characters to search the live web.');
  }
  const params = new URLSearchParams({
    q: cleanQuery,
    platform: String(platform || 'all').trim().toLowerCase(),
  });
  const res = await fetch(`${API_BASE_URL}/api/creators/live-search?${params.toString()}`, {
    signal,
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Live web creator search failed (${res.status}).`)
    );
  }
  return payload || { found: false };
}

export async function rateLiveCreator(creatorPayload, { signal } = {}) {
  const res = await fetch(`${API_BASE_URL}/api/creators/live-rate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: creatorPayload?.name || '',
      handle: creatorPayload?.handle || '',
      platform: creatorPayload?.platform || 'YouTube',
      profile_url: creatorPayload?.profile_url || '',
      category: creatorPayload?.category || 'General',
      followers: creatorPayload?.followers || creatorPayload?.followers_label || '',
    }),
    signal,
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Live creator rating failed (${res.status}).`)
    );
  }
  return payload;
}

function _sanitizeClientDownloadName(rawTitle) {
  const cleaned = String(rawTitle || '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[^a-zA-Z0-9\s_-]+/g, '')
    .trim()
    .replace(/[\s_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const stem = cleaned ? cleaned.slice(0, 51).replace(/_+$/, '') : 'verity_video';
  return `${stem}_720p.mp4`;
}

function _extractFilenameFromDisposition(headerValue, fallbackTitle) {
  if (headerValue) {
    const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
    if (utf8Match && utf8Match[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
      } catch {
        // Fallback below
      }
    }
    const basicMatch = headerValue.match(/filename\s*=\s*"?([^";]+)"?/i);
    if (basicMatch && basicMatch[1]) {
      return basicMatch[1].trim();
    }
  }
  return _sanitizeClientDownloadName(fallbackTitle);
}

/**
 * Server-proxied POST /api/download-mp4 was removed in Sprint S2.
 */
export async function downloadAuditVideoMp4() {
  throw new Error('Direct server-proxied MP4 downloads have been disabled.');
}

export async function loginWithGoogle(credential) {
  const cleanToken = String(credential || '').trim();
  if (!cleanToken) {
    throw new Error('Missing Google Sign-In credential.');
  }
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: cleanToken }),
    });
  } catch {
    throw new Error(
      `Unable to reach the Verity backend at ${API_BASE_URL}. Make sure the server is running.`
    );
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Google Sign-In failed (${res.status}).`)
    );
  }
  return payload;
}

export async function getAuthProviders() {
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/providers`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function exchangeOAuthCode(code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    throw new Error('Missing sign-in exchange code.');
  }
  const res = await fetch(`${API_BASE_URL}/api/auth/oauth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: cleanCode }),
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Sign-in failed (${res.status}).`)
    );
  }
  return payload;
}

export async function fetchAdminMonitor(
  adminKey,
  { level = 'ALL', tier = 'ALL', search = '', limit = 200 } = {}
) {
  const key = String(adminKey || '').trim();
  if (!key) {
    const err = new Error('Admin API Key is required.');
    err.isUnauthorized = true;
    throw err;
  }
  const params = new URLSearchParams();
  if (level) params.set('level', level);
  if (tier) params.set('tier', tier);
  if (search && search.trim()) params.set('search', search.trim());
  if (limit) params.set('limit', String(limit));

  const res = await fetch(`${API_BASE_URL}/api/admin/monitor?${params.toString()}`, {
    method: 'GET',
    headers: {
      'X-Admin-Key': key,
    },
    cache: 'no-store',
  });

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Invalid Admin API Key.');
    err.isUnauthorized = true;
    throw err;
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Unable to load monitor (${res.status}).`)
    );
  }
  return payload;
}

export async function resolveAdminIncidents(adminKey, incidentIds) {
  const key = String(adminKey || '').trim();
  const ids = (Array.isArray(incidentIds) ? incidentIds : [incidentIds])
    .map((id) => String(id || '').trim().toUpperCase())
    .filter(Boolean);
  if (!key) {
    const err = new Error('Admin API Key is required.');
    err.isUnauthorized = true;
    throw err;
  }
  if (!ids.length) {
    throw new Error('At least one incident ID is required.');
  }

  const res = await fetch(`${API_BASE_URL}/api/admin/monitor/incidents/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Key': key,
    },
    body: JSON.stringify(ids.length === 1 ? { incident_id: ids[0] } : { incident_ids: ids }),
    cache: 'no-store',
  });

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Invalid Admin API Key.');
    err.isUnauthorized = true;
    throw err;
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Unable to clear incident (${res.status}).`)
    );
  }
  return payload;
}

export async function unresolveAdminIncident(adminKey, incidentId) {
  const key = String(adminKey || '').trim();
  const cleanId = String(incidentId || '').trim().toUpperCase();
  if (!key) {
    const err = new Error('Admin API Key is required.');
    err.isUnauthorized = true;
    throw err;
  }
  if (!cleanId) {
    throw new Error('Incident ID is required.');
  }

  const res = await fetch(
    `${API_BASE_URL}/api/admin/monitor/incidents/${encodeURIComponent(cleanId)}/resolve`,
    {
      method: 'DELETE',
      headers: {
        'X-Admin-Key': key,
      },
      cache: 'no-store',
    }
  );

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Invalid Admin API Key.');
    err.isUnauthorized = true;
    throw err;
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new Error(
      _format_api_error_detail(payload, `Unable to restore incident (${res.status}).`)
    );
  }
  return payload;
}
