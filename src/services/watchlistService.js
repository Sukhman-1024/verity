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
  if (res.status === 401) {
    err.code = 'AUTH_REQUIRED';
  }
  return err;
}

export async function listWatchlist({ signal } = {}) {
  const token = getStoredAccessToken();
  if (!token) {
    const err = new Error('Please sign in to access your watchlist.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  const res = await fetch(`${API_BASE_URL}/api/watchlists`, {
    method: 'GET',
    headers: buildAuthHeaders(),
    signal,
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to load watchlist (${res.status}).`);
  const data = await res.json();
  return Array.isArray(data?.watchlist) ? data.watchlist : [];
}

export async function addToWatchlist({ handle, platform = '', notes = '' }) {
  const res = await fetch(`${API_BASE_URL}/api/watchlists`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      handle: String(handle || '').trim(),
      platform: String(platform || '').trim(),
      notes: String(notes || '').trim(),
    }),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to save creator (${res.status}).`);
  return res.json();
}

export async function updateWatchlistEntry(entryId, { platform, notes }) {
  const cleanId = encodeURIComponent(String(entryId || '').trim());
  const body = {};
  if (platform !== undefined) body.platform = String(platform).trim();
  if (notes !== undefined) body.notes = String(notes).trim();
  const res = await fetch(`${API_BASE_URL}/api/watchlists/${cleanId}`, {
    method: 'PATCH',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to update watchlist entry (${res.status}).`);
  return res.json();
}

export async function removeFromWatchlist(entryId) {
  const cleanId = encodeURIComponent(String(entryId || '').trim());
  const res = await fetch(`${API_BASE_URL}/api/watchlists/${cleanId}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to remove creator (${res.status}).`);
  return res.json();
}
