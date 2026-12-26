import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  FileDown,
  FolderPlus,
  Loader2,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  createCampaign,
  deleteCampaign,
  getCampaign,
  listCampaigns,
  removeItemFromCampaign,
  updateCampaign,
} from '../services/campaignService';
import { downloadCampaignReport } from '../services/exportService';
import PlatformGlyph from './PlatformGlyph';
import {
  getSemanticPillClasses,
  resolveDisclosureTone,
  resolveSemanticTone,
} from '../utils/verdictSemantics';

function formatPlatform(platform) {
  const k = String(platform || '').toLowerCase();
  if (k === 'youtube') return 'YouTube';
  if (k === 'instagram') return 'Instagram';
  if (k === 'reddit') return 'Reddit';
  if (k === 'x' || k === 'twitter') return 'X';
  return 'Link';
}

function scoreToneClasses(score) {
  if (score >= 75) return 'text-emerald-700 bg-emerald-500/10 border-emerald-500/25';
  if (score >= 45) return 'text-[#9A3412] bg-[#F59E0B]/[0.13] border-amber-500/30';
  return 'text-rose-700 bg-rose-500/[0.11] border-rose-500/25';
}

export default function CampaignWorkspace({
  onBack,
  onOpenAudit,
  initialCampaignId = null,
}) {
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createBrand, setCreateBrand] = useState('');
  const [creating, setCreating] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBrand, setRenameBrand] = useState('');
  const [busyDelete, setBusyDelete] = useState(false);
  const [exportingFormat, setExportingFormat] = useState(null);

  const handleCampaignExport = async (fmt) => {
    if (!selectedCampaign?.id || exportingFormat) return;
    setExportingFormat(fmt);
    setError(null);
    try {
      await downloadCampaignReport(selectedCampaign.id, fmt);
    } catch (err) {
      setError(err?.message || `Unable to export ${fmt.toUpperCase()}.`);
    } finally {
      setExportingFormat(null);
    }
  };

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listCampaigns();
      setCampaigns(list);
    } catch (err) {
      setError(err?.message || 'Unable to load campaigns.');
    } finally {
      setLoading(false);
    }
  }, []);

  const openCampaignDetail = useCallback(async (campaignId) => {
    if (!campaignId) return;
    setDetailLoading(true);
    setError(null);
    setIsRenaming(false);
    try {
      const detail = await getCampaign(campaignId);
      setSelectedCampaign(detail);
      setRenameValue(detail.name || '');
      setRenameBrand(detail.client_brand || '');
    } catch (err) {
      setError(err?.message || 'Unable to open campaign.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (initialCampaignId) {
      openCampaignDetail(initialCampaignId);
    }
  }, [initialCampaignId, openCampaignDetail]);

  const handleCreateCampaign = async (e) => {
    e.preventDefault();
    const clean = createName.trim();
    if (!clean) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createCampaign({
        name: clean,
        client_brand: createBrand.trim(),
      });
      setCreateName('');
      setCreateBrand('');
      setShowCreate(false);
      await loadList();
      await openCampaignDetail(created.id);
    } catch (err) {
      setError(err?.message || 'Unable to create campaign.');
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCampaign || !renameValue.trim()) return;
    setError(null);
    try {
      const updated = await updateCampaign(selectedCampaign.id, {
        name: renameValue.trim(),
        client_brand: renameBrand.trim(),
      });
      setSelectedCampaign(updated);
      setIsRenaming(false);
      loadList();
    } catch (err) {
      setError(err?.message || 'Unable to rename campaign.');
    }
  };

  const handleDeleteCampaign = async () => {
    if (!selectedCampaign) return;
    setBusyDelete(true);
    setError(null);
    try {
      await deleteCampaign(selectedCampaign.id);
      setSelectedCampaign(null);
      await loadList();
    } catch (err) {
      setError(err?.message || 'Unable to delete campaign.');
    } finally {
      setBusyDelete(false);
    }
  };

  const handleRemoveItem = async (itemId) => {
    if (!selectedCampaign) return;
    setError(null);
    try {
      await removeItemFromCampaign(selectedCampaign.id, itemId);
      const refreshed = await getCampaign(selectedCampaign.id);
      setSelectedCampaign(refreshed);
      loadList();
    } catch (err) {
      setError(err?.message || 'Unable to remove audit from campaign.');
    }
  };

  const items = Array.isArray(selectedCampaign?.items) ? selectedCampaign.items : [];

  return (
    <section
      aria-label="Campaign Workspace"
      className="mx-auto w-full max-w-[1160px] px-6 py-8 pb-20"
    >
      {/* Top Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            if (selectedCampaign) {
              setSelectedCampaign(null);
              loadList();
            } else {
              onBack?.();
            }
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-[#111318] shadow-[0_2px_10px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.05)] transition-colors hover:bg-zinc-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{selectedCampaign ? 'All Campaigns' : 'Back to Verity'}</span>
        </button>

        {!selectedCampaign && (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#111318] px-4 text-xs font-medium text-white transition-colors hover:bg-[#23262F]"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Campaign</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
        >
          {error}
        </div>
      )}

      {/* Campaign List View */}
      {!selectedCampaign && (
        <div className="space-y-5">
          <div>
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-zinc-500">
              Campaign Workspace
            </p>
            <h1 className="mt-1 font-serif text-[32px] font-normal tracking-[-0.02em] text-[#111318] sm:text-[38px]">
              Saved Campaigns
            </h1>
          </div>

          {showCreate && (
            <form
              onSubmit={handleCreateCampaign}
              className="flex flex-col gap-3 rounded-[24px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_28px_-14px_rgba(17,19,24,0.10)] sm:flex-row sm:items-center"
            >
              <input
                type="text"
                maxLength={100}
                required
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="Campaign name (e.g., Summer Creator Review)"
                className="flex-1 rounded-xl bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
              />
              <input
                type="text"
                maxLength={80}
                value={createBrand}
                onChange={(e) => setCreateBrand(e.target.value)}
                placeholder="Client / brand (optional)"
                className="sm:w-56 rounded-xl bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
              />
              <button
                type="submit"
                disabled={creating}
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[#111318] px-5 text-xs font-medium text-white transition-colors hover:bg-[#23262F] disabled:opacity-50"
              >
                {creating ? 'Creating…' : 'Create'}
              </button>
            </form>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 font-mono text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading campaigns...</span>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="rounded-[24px] border border-black/[0.06] bg-white px-6 py-14 text-center">
              <p className="font-serif text-xl text-[#111318]">No campaigns yet</p>
              <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#5F6368]">
                Run a single audit or Batch Audit and click Save to Campaign to group creator reviews under one brand or brief.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {campaigns.map((cmp) => (
                <button
                  key={cmp.id}
                  type="button"
                  onClick={() => openCampaignDetail(cmp.id)}
                  className="group flex flex-col justify-between rounded-[22px] border border-black/[0.06] bg-white p-5 text-left shadow-[0_6px_24px_-14px_rgba(17,19,24,0.10)] transition-all duration-150 hover:border-black/[0.14]"
                >
                  <div>
                    {cmp.client_brand && (
                      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                        {cmp.client_brand}
                      </p>
                    )}
                    <h2 className="mt-1 font-serif text-[22px] font-normal leading-snug tracking-[-0.015em] text-[#111318]">
                      {cmp.name}
                    </h2>
                  </div>
                  <p className="mt-5 border-t border-black/[0.06] pt-3 font-mono text-[11px] tabular-nums text-zinc-600">
                    {cmp.item_count || 0} {(cmp.item_count || 0) === 1 ? 'audit' : 'audits'}
                    {' · '}
                    Avg {cmp.avg_reliability !== null && cmp.avg_reliability !== undefined ? `${cmp.avg_reliability}/100` : '—'}
                    {' · '}
                    {cmp.avg_promo_share !== null && cmp.avg_promo_share !== undefined ? `${cmp.avg_promo_share}% promo` : '—'}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Single Campaign Detail View */}
      {selectedCampaign && (
        <div className="space-y-5">
          <div className="rounded-[26px] border border-black/[0.06] bg-white p-6 shadow-[0_8px_30px_-14px_rgba(17,19,24,0.10)]">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              {isRenaming ? (
                <form
                  onSubmit={handleRenameSubmit}
                  className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center"
                >
                  <input
                    type="text"
                    maxLength={100}
                    required
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    className="flex-1 rounded-xl bg-[#FAF8F4] px-3.5 py-2 text-sm text-[#111318] focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
                  />
                  <input
                    type="text"
                    maxLength={80}
                    value={renameBrand}
                    onChange={(e) => setRenameBrand(e.target.value)}
                    placeholder="Client / brand"
                    className="sm:w-48 rounded-xl bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#111318] focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      className="rounded-full bg-[#111318] px-4 py-1.5 text-xs font-medium text-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRenaming(false)}
                      className="rounded-full bg-[#F2F0EB] px-3 py-1.5 text-xs font-medium text-zinc-700"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div>
                  {selectedCampaign.client_brand && (
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-zinc-500">
                      {selectedCampaign.client_brand}
                    </p>
                  )}
                  <h1 className="mt-1 font-serif text-[30px] font-normal leading-tight tracking-[-0.02em] text-[#111318]">
                    {selectedCampaign.name}
                  </h1>
                </div>
              )}

              {!isRenaming && (
                <div className="flex flex-wrap items-center gap-2">
                  {items.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => handleCampaignExport('pdf')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-medium text-[#111318] ring-1 ring-black/[0.09] transition-colors hover:bg-zinc-50 disabled:opacity-50"
                      >
                        {exportingFormat === 'pdf' ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <FileDown className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>Export PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => handleCampaignExport('csv')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-medium text-zinc-700 ring-1 ring-black/[0.09] transition-colors hover:bg-zinc-50 hover:text-[#111318] disabled:opacity-50"
                      >
                        {exportingFormat === 'csv' ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : null}
                        <span>Export CSV</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsRenaming(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F2F0EB] px-3.5 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E7E3DB]"
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyDelete}
                    onClick={handleDeleteCampaign}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-rose-50 px-3.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>

            {/* 4 Quiet Hairline Stats */}
            <div className="mt-6 grid grid-cols-2 divide-y divide-black/[0.06] border-t border-black/[0.06] pt-4 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="pb-3 pr-3 sm:pb-0 sm:pr-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  Creators Audited
                </p>
                <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
                  {selectedCampaign.item_count || 0}
                </p>
              </div>
              <div className="pb-3 pl-3 sm:px-5 sm:pb-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  Avg Reliability
                </p>
                <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
                  {selectedCampaign.avg_reliability !== null &&
                  selectedCampaign.avg_reliability !== undefined
                    ? `${selectedCampaign.avg_reliability}/100`
                    : '—'}
                </p>
              </div>
              <div className="pt-3 pr-3 sm:px-5 sm:pt-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  Avg Promo Share
                </p>
                <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
                  {selectedCampaign.avg_promo_share !== null &&
                  selectedCampaign.avg_promo_share !== undefined
                    ? `${selectedCampaign.avg_promo_share}%`
                    : '—'}
                </p>
              </div>
              <div className="pt-3 pl-3 sm:pl-5 sm:pt-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  Undisclosed / Flagged
                </p>
                <p
                  className={`mt-1 font-mono text-xl font-medium tabular-nums ${
                    (selectedCampaign.flagged_count || 0) > 0
                      ? 'text-rose-600'
                      : 'text-[#111318]'
                  }`}
                >
                  {selectedCampaign.flagged_count || 0}
                </p>
              </div>
            </div>
          </div>

          {detailLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 font-mono text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading campaign audits...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-[20px] border border-black/[0.06] bg-white px-6 py-12 text-center text-xs text-[#5F6368]">
              No audits saved in this campaign yet.
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const disclosureTone = resolveDisclosureTone(item.disclosure_status);
                const verdictTone = resolveSemanticTone(item.verdict_badge);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_4px_18px_-10px_rgba(17,19,24,0.08)] sm:flex-row sm:items-center sm:justify-between"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenAudit?.(item)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F4EF] px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-700">
                          <PlatformGlyph id={item.platform} className="h-3.5 w-3.5" />
                          <span>{formatPlatform(item.platform)}</span>
                        </span>
                        <span className="font-mono text-xs font-medium text-zinc-700">
                          {item.creator}
                        </span>
                        {item.verdict_badge && (
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${getSemanticPillClasses(verdictTone)}`}
                          >
                            {item.verdict_badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 truncate font-serif text-[19px] font-normal text-[#111318] hover:underline">
                        {item.title}
                      </p>
                    </button>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${scoreToneClasses(item.reliability_score)}`}
                      >
                        {item.reliability_score}/100
                      </span>
                      <span className="inline-flex items-center rounded-full border border-black/[0.08] bg-[#F6F4EF] px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-700">
                        Promo {item.promo_percentage}%
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getSemanticPillClasses(disclosureTone)}`}
                      >
                        {item.disclosure_status}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        aria-label={`Remove ${item.title} from campaign`}
                        className="rounded-full p-2 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
