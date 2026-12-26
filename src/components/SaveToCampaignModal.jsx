import React, { useEffect, useState } from 'react';
import { Check, FolderPlus, Loader2, X } from 'lucide-react';
import {
  addItemsToCampaign,
  createCampaign,
  listCampaigns,
} from '../services/campaignService';

export default function SaveToCampaignModal({
  isOpen,
  onClose,
  itemsToSave = [],
  onSaved = null,
}) {
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [error, setError] = useState(null);
  const [savedNotice, setSavedNotice] = useState(null);

  const count = Array.isArray(itemsToSave) ? itemsToSave.length : 0;

  useEffect(() => {
    if (!isOpen) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSavedNotice(null);
    setShowCreateForm(false);
    setNewName('');
    setNewBrand('');

    listCampaigns({ signal: controller.signal })
      .then((list) => {
        setCampaigns(list);
        if (list.length === 0) {
          setShowCreateForm(true);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Unable to load campaigns.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      controller.abort();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSaveInto = async (campaign) => {
    if (!campaign?.id || count === 0) return;
    setSavingId(campaign.id);
    setError(null);
    try {
      const updated = await addItemsToCampaign(campaign.id, itemsToSave);
      setSavedNotice(`Saved to “${campaign.name}”`);
      onSaved?.(updated);
      window.setTimeout(() => {
        onClose?.();
      }, 650);
    } catch (err) {
      setError(err?.message || 'Failed to save to campaign.');
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateAndSave = async (e) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) {
      setError('Enter a campaign name.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await createCampaign({
        name: cleanName,
        client_brand: newBrand.trim(),
      });
      if (count > 0) {
        const updated = await addItemsToCampaign(created.id, itemsToSave);
        setSavedNotice(`Created & saved to “${created.name}”`);
        onSaved?.(updated);
      } else {
        setSavedNotice(`Created “${created.name}”`);
        onSaved?.(created);
      }
      window.setTimeout(() => {
        onClose?.();
      }, 650);
    } catch (err) {
      setError(err?.message || 'Unable to create campaign.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-campaign-title"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[#111318]/40 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-[26px] border border-black/[0.08] bg-[#FAF8F4] shadow-[0_24px_60px_-20px_rgba(17,19,24,0.28)]">
        <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] bg-white px-6 py-5">
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              Campaign Workspace
            </p>
            <h2
              id="save-campaign-title"
              className="mt-1 font-serif text-[22px] font-normal tracking-[-0.015em] text-[#111318]"
            >
              Save {count > 1 ? `${count} Audits` : 'Audit'} to Campaign
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-[#111318]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto px-6 py-5">
          {savedNotice && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-800">
              <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{savedNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 font-mono text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading campaigns...</span>
            </div>
          ) : (
            <>
              {campaigns.length > 0 && (
                <div className="space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                    Existing Campaigns
                  </p>
                  {campaigns.map((cmp) => {
                    const isSaving = savingId === cmp.id;
                    return (
                      <button
                        key={cmp.id}
                        type="button"
                        disabled={Boolean(savingId) || creating}
                        onClick={() => handleSaveInto(cmp)}
                        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-black/[0.07] bg-white px-4 py-3 text-left transition-colors hover:border-black/[0.16] hover:bg-[#FFFFFF] disabled:opacity-50"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[#111318]">
                            {cmp.name}
                          </p>
                          <p className="mt-0.5 truncate font-mono text-[10.5px] text-zinc-500">
                            {cmp.client_brand ? `${cmp.client_brand} · ` : ''}
                            {cmp.item_count || 0} {(cmp.item_count || 0) === 1 ? 'audit' : 'audits'}
                          </p>
                        </div>
                        <span className="inline-flex shrink-0 items-center rounded-full bg-[#F2F0EB] px-3 py-1 font-mono text-[10.5px] font-medium text-[#111318]">
                          {isSaving ? 'Saving…' : 'Save'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!showCreateForm ? (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#F2F0EB] px-4 py-2.5 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E7E3DB]"
                >
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Create New Campaign</span>
                </button>
              ) : (
                <form
                  onSubmit={handleCreateAndSave}
                  className="space-y-3 rounded-2xl border border-black/[0.07] bg-white p-4"
                >
                  <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    New Campaign
                  </p>
                  <input
                    type="text"
                    name="campaign_name"
                    maxLength={100}
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Campaign name (e.g., Q1 Creator Audit)"
                    className="w-full rounded-xl bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
                  />
                  <input
                    type="text"
                    name="campaign_brand"
                    maxLength={80}
                    value={newBrand}
                    onChange={(e) => setNewBrand(e.target.value)}
                    placeholder="Client / brand (optional)"
                    className="w-full rounded-xl bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-black/20"
                  />
                  <div className="flex items-center justify-end gap-2 pt-1">
                    {campaigns.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowCreateForm(false)}
                        className="rounded-full px-3.5 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={creating || Boolean(savingId)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#111318] px-4 text-xs font-medium text-white transition-colors hover:bg-[#23262F] disabled:opacity-50"
                    >
                      {creating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
                      <span>{creating ? 'Saving…' : 'Create & Save'}</span>
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
