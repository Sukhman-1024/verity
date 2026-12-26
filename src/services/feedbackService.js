import { getStoredAccessToken } from './auditService';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

function buildAuthHeaders(extraHeaders = {}) {
  const token = getStoredAccessToken();
  return token ? { ...extraHeaders, Authorization: `Bearer ${token}` } : { ...extraHeaders };
}

async function parseErrorDetail(res, fallback) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  const detail = payload?.detail ?? payload?.message;
  const msg = typeof detail === 'string' && detail.trim() ? detail : fallback;
  const err = new Error(msg);
  err.status = res.status;
  return err;
}

export async function submitAuditFeedback(payload) {
  const res = await fetch(`${API_BASE_URL}/api/feedback`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      audit_id: payload?.audit_id || null,
      source_url: payload?.source_url || '',
      creator: payload?.creator || '',
      target_type: payload?.target_type || 'overall_verdict',
      target_index:
        typeof payload?.target_index === 'number' ? payload.target_index : null,
      target_excerpt: payload?.target_excerpt || '',
      issue_category: payload?.issue_category || 'other',
      note: String(payload?.note || '').trim(),
      evidence_url: String(payload?.evidence_url || '').trim(),
    }),
  });
  if (!res.ok) {
    throw await parseErrorDetail(res, `Unable to submit dispute (${res.status}).`);
  }
  return res.json();
}

export async function listMyFeedback({ signal } = {}) {
  const token = getStoredAccessToken();
  if (!token) {
    const err = new Error('Please sign in to view your submitted disputes.');
    err.status = 401;
    throw err;
  }
  const res = await fetch(`${API_BASE_URL}/api/feedback/mine`, {
    method: 'GET',
    headers: buildAuthHeaders(),
    signal,
  });
  if (!res.ok) {
    throw await parseErrorDetail(res, `Unable to load feedback (${res.status}).`);
  }
  const data = await res.json();
  return Array.isArray(data?.feedback) ? data.feedback : [];
}
