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

export async function listCampaigns({ signal } = {}) {
  const token = getStoredAccessToken();
  if (!token) {
    const err = new Error('Please sign in to access your campaigns.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  const res = await fetch(`${API_BASE_URL}/api/campaigns`, {
    method: 'GET',
    headers: buildAuthHeaders(),
    signal,
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to load campaigns (${res.status}).`);
  const data = await res.json();
  return Array.isArray(data?.campaigns) ? data.campaigns : [];
}

export async function createCampaign({ name, client_brand = '', notes = '' }) {
  const res = await fetch(`${API_BASE_URL}/api/campaigns`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      name: String(name || '').trim(),
      client_brand: String(client_brand || '').trim(),
      notes: String(notes || '').trim(),
    }),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to create campaign (${res.status}).`);
  return res.json();
}

export async function getCampaign(campaignId, { signal } = {}) {
  const cleanId = encodeURIComponent(String(campaignId || '').trim());
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanId}`, {
    method: 'GET',
    headers: buildAuthHeaders(),
    signal,
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to open campaign (${res.status}).`);
  return res.json();
}

export async function updateCampaign(campaignId, { name, client_brand, notes }) {
  const cleanId = encodeURIComponent(String(campaignId || '').trim());
  const body = {};
  if (name !== undefined) body.name = String(name).trim();
  if (client_brand !== undefined) body.client_brand = String(client_brand).trim();
  if (notes !== undefined) body.notes = String(notes).trim();
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanId}`, {
    method: 'PATCH',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to update campaign (${res.status}).`);
  return res.json();
}

export async function deleteCampaign(campaignId) {
  const cleanId = encodeURIComponent(String(campaignId || '').trim());
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanId}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to delete campaign (${res.status}).`);
  return res.json();
}

export async function addItemsToCampaign(campaignId, items) {
  const cleanId = encodeURIComponent(String(campaignId || '').trim());
  const list = Array.isArray(items) ? items : [items];
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanId}/items`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ items: list }),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to save items to campaign (${res.status}).`);
  return res.json();
}

export async function removeItemFromCampaign(campaignId, itemId) {
  const cleanCid = encodeURIComponent(String(campaignId || '').trim());
  const cleanIid = encodeURIComponent(String(itemId || '').trim());
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanCid}/items/${cleanIid}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(),
  });
  if (!res.ok) throw await parseErrorDetail(res, `Unable to remove item (${res.status}).`);
  return res.json();
}
