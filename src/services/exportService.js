import { getStoredAccessToken } from './auditService';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

function buildAuthHeaders(extraHeaders = {}) {
  const token = getStoredAccessToken();
  return token ? { ...extraHeaders, Authorization: `Bearer ${token}` } : { ...extraHeaders };
}

function extractFilename(headerValue, fallbackName) {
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
  return fallbackName;
}

async function triggerBlobDownload(response, fallbackFilename) {
  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const detail = payload?.detail ?? payload?.message;
    throw new Error(
      typeof detail === 'string' && detail.trim()
        ? detail
        : `Export failed (${response.status}).`
    );
  }

  const filename = extractFilename(
    response.headers.get('Content-Disposition'),
    fallbackFilename
  );
  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('Generated export file was empty.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  return { filename, size: blob.size };
}

export async function downloadSingleAuditReport(audit, format = 'pdf') {
  const fmt = format === 'csv' ? 'csv' : 'pdf';
  const res = await fetch(`${API_BASE_URL}/api/exports/${fmt}`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      mode: 'single',
      audit,
    }),
  });
  return triggerBlobDownload(res, `verity-report.${fmt}`);
}

export async function downloadBatchReport(items, format = 'pdf', title = 'Batch Forensic Brief') {
  const fmt = format === 'csv' ? 'csv' : 'pdf';
  const list = (Array.isArray(items) ? items : []).map((entry) => entry?.result || entry?.audit || entry);
  const res = await fetch(`${API_BASE_URL}/api/exports/${fmt}`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      mode: 'batch',
      title,
      items: list,
    }),
  });
  return triggerBlobDownload(res, `verity-batch.${fmt}`);
}

export async function downloadCampaignReport(campaignId, format = 'pdf') {
  const fmt = format === 'csv' ? 'csv' : 'pdf';
  const cleanId = encodeURIComponent(String(campaignId || '').trim());
  const res = await fetch(`${API_BASE_URL}/api/campaigns/${cleanId}/export?format=${fmt}`, {
    method: 'GET',
    headers: buildAuthHeaders(),
  });
  return triggerBlobDownload(res, `verity-campaign.${fmt}`);
}

export async function downloadHistoryCsv() {
  const res = await fetch(`${API_BASE_URL}/api/history/export?format=csv`, {
    method: 'GET',
    headers: buildAuthHeaders(),
  });
  return triggerBlobDownload(res, 'verity-history.csv');
}
