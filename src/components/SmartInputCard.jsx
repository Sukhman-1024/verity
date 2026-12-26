import React, { useEffect, useMemo, useRef, useState } from 'react';
import AsciDraftCheckCard from './AsciDraftCheckCard';
import {
  AlertCircle,
  CheckCircle2,
  FileAudio,
  FileVideo,
  FolderKanban,
  Globe,
  Layers,
  Link2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import {
  ACCEPTED_MEDIA_EXTENSIONS,
  detectPlatformFromUrl,
  formatFileSize,
  isImageMediaFile,
  isSupportedMediaFile,
} from '../utils/platformDetection';

function PlatformPill({ detection }) {
  if (!detection || detection.status === 'idle') return null;

  if (detection.status === 'unsupported') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
        <XCircle className="h-3 w-3 text-rose-500" />
        <span>{detection.label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
      <CheckCircle2 className="h-3 w-3 text-emerald-600" />
      <span>{detection.label}</span>
    </span>
  );
}

const PLATFORM_PLACEHOLDERS = {
  instagram: 'Paste an Instagram Reel or Post URL…',
  youtube: 'Paste a YouTube Video or Short URL…',
  reddit: 'Paste a Reddit post or thread URL…',
  x: 'Paste an X (Twitter) post or video URL…',
  twitter: 'Paste an X (Twitter) post or video URL…',
};

function extractUrlsFromText(rawText) {
  const matches = String(rawText || '').match(/https?:\/\/[^\s,]+/gi) || [];
  const seen = new Set();
  const ordered = [];
  for (const m of matches) {
    const cleaned = m.replace(/[);.\]]+$/, '').trim();
    if (!cleaned) continue;
    const key = cleaned.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(cleaned);
  }
  return ordered;
}

export default function SmartInputCard({
  onAnalyze,
  onBatchAnalyze = null,
  isProUser = false,
  isLoading,
  focusSignal = 0,
  compact = false,
  platformHint = null,
  recentAudits = [],
  externalUrlSignal = null,
  isSignedIn = false,
  userHistory = [],
  onOpenHistory = null,
  onOpenCampaigns = null,
  onOpenSavedHistory = null,
  onSelectHistoryId = null,
  inHero = false,
}) {
  const [mode, setMode] = useState('url'); // 'url' | 'upload' | 'batch'
  const [urlInput, setUrlInput] = useState('');
  const [batchInput, setBatchInput] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [showAsciCheck, setShowAsciCheck] = useState(false);
  const [imagePreviewUrl, setImagePreviewUrl] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [alertMessage, setAlertMessage] = useState(null);
  const fileInputRef = useRef(null);
  const urlInputRef = useRef(null);
  const batchTextareaRef = useRef(null);

  const maxBatchUrls = isProUser ? 10 : 5;
  const parsedBatchUrls = useMemo(() => extractUrlsFromText(batchInput), [batchInput]);

  useEffect(() => {
    if (focusSignal > 0) {
      setMode('url');
      setAlertMessage(null);
      window.setTimeout(() => {
        urlInputRef.current?.focus({ preventScroll: true });
      }, 150);
    }
  }, [focusSignal]);

  useEffect(() => {
    if (externalUrlSignal?.url) {
      setMode('url');
      setUrlInput(externalUrlSignal.url);
      setAlertMessage(null);
    }
  }, [externalUrlSignal]);

  useEffect(() => {
    if (!selectedFile || !isImageMediaFile(selectedFile)) {
      setImagePreviewUrl(null);
      return undefined;
    }
    const objectUrl = URL.createObjectURL(selectedFile);
    setImagePreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedFile]);

  const detection = detectPlatformFromUrl(urlInput);

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    setAlertMessage(null);
  };

  const handleUrlChange = (e) => {
    setUrlInput(e.target.value);
    if (alertMessage) setAlertMessage(null);
  };

  const handleUrlPaste = (e) => {
    const pasted = e.clipboardData?.getData('text') || '';
    const found = extractUrlsFromText(pasted);
    if (found.length >= 2) {
      e.preventDefault();
      setBatchInput(found.join('\n'));
      setMode('batch');
      setAlertMessage(null);
      window.setTimeout(() => {
        batchTextareaRef.current?.focus({ preventScroll: true });
      }, 40);
    }
  };

  const handleFileSelection = (file) => {
    if (!file) return;
    if (!isSupportedMediaFile(file)) {
      setSelectedFile(null);
      setAlertMessage(
        `Unsupported format. Please select a ${ACCEPTED_MEDIA_EXTENSIONS.join(', ')} file.`
      );
      return;
    }
    setAlertMessage(null);
    setSelectedFile(file);
    setMode('upload');
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const droppedFile = e.dataTransfer?.files?.[0];
    if (droppedFile) {
      handleFileSelection(droppedFile);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isLoading) return;

    if (mode === 'url') {
      const trimmed = urlInput.trim();
      if (!trimmed) {
        setAlertMessage(
          'Paste an Instagram, YouTube, Reddit, or X URL, or switch to Upload File.'
        );
        return;
      }

      if (detection.status === 'unsupported') {
        setAlertMessage(
          'Unsupported link. Please paste an Instagram, YouTube, Reddit, or X URL, or upload a media file.'
        );
        return;
      }

      setAlertMessage(null);
      onAnalyze({ url: trimmed, file: null });
      return;
    }

    if (mode === 'batch') {
      if (parsedBatchUrls.length === 0) {
        setAlertMessage(
          `Paste 1–${maxBatchUrls} links (one per line) from Instagram, YouTube, Reddit, or X.`
        );
        return;
      }
      if (parsedBatchUrls.length > maxBatchUrls) {
        setAlertMessage(
          isProUser
            ? 'Pro batch audits support up to 10 links at a time.'
            : 'Free and anonymous batch audits support up to 5 links at a time. Upgrade to Verity Pro for up to 10.'
        );
        return;
      }
      setAlertMessage(null);
      if (onBatchAnalyze) {
        onBatchAnalyze(parsedBatchUrls);
      } else {
        onAnalyze({ url: parsedBatchUrls[0], file: null });
      }
      return;
    }

    if (!selectedFile) {
      setAlertMessage(
        'Drop or select a .mp4, .mov, .webm, .mp3, .jpg, .jpeg, .png, or .webp file to analyze.'
      );
      return;
    }

    setAlertMessage(null);
    onAnalyze({ url: null, file: selectedFile });
  };

  const isAudio = selectedFile?.name.toLowerCase().endsWith('.mp3');
  const isImage = isImageMediaFile(selectedFile);

  const placeholderText =
    (platformHint && PLATFORM_PLACEHOLDERS[platformHint]) ||
    'Paste Instagram, YouTube, Reddit, or X URL…';

  return (
    <section className={`relative z-10 mx-auto w-full text-center ${inHero ? 'max-w-[820px]' : 'max-w-4xl'}`}>
      {!compact && (
        <>
          {/* Display Headline */}
          <h1
            className={`font-serif font-normal leading-[1.06] tracking-[-0.025em] ${
              inHero
                ? 'text-[34px] sm:text-[46px] lg:text-[54px]'
                : 'text-4xl sm:text-5xl lg:text-[60px]'
            }`}
          >
            <span className="text-zinc-500">Advice, or a</span>{' '}
            <span className="text-[#111318]">paid pitch?</span>
          </h1>

          <p
            className={`mx-auto max-w-2xl leading-relaxed text-[#5F6368] ${
              inHero
                ? 'mt-2.5 text-[13.5px] sm:mt-3 sm:text-[15.5px]'
                : 'mt-4 text-sm sm:text-base'
            }`}
          >
            Drop any link to expose hidden sponsors, promo share, and real facts.
          </p>
        </>
      )}

      {/* Unified Floating Command Bar */}
      <form
        onSubmit={handleSubmit}
        className={`mx-auto w-full space-y-3 text-left ${
          compact
            ? 'max-w-[780px]'
            : inHero
              ? 'mt-5 max-w-[760px] sm:mt-6'
              : 'mt-8 max-w-4xl space-y-4'
        }`}
      >
        <div
          onDragOver={(e) => {
            if (mode === 'upload') {
              e.preventDefault();
              setIsDragging(true);
            }
          }}
          onDragLeave={(e) => {
            if (mode === 'upload') {
              e.preventDefault();
              setIsDragging(false);
            }
          }}
          onDrop={(e) => {
            if (mode === 'upload') {
              handleDrop(e);
            }
          }}
          className={`flex transition-all duration-200 ${
            mode === 'batch'
              ? 'flex-col gap-2.5 rounded-[26px] border-0 bg-white p-3 shadow-[0_8px_30px_-4px_rgba(17,19,24,0.10),0_0_0_1px_rgba(17,19,24,0.06)] focus-within:shadow-[0_10px_34px_-4px_rgba(17,19,24,0.14),0_0_0_1px_rgba(17,19,24,0.12)] sm:p-3.5'
              : `flex-col gap-2 rounded-[24px] border-0 bg-white p-2 sm:h-[58px] sm:flex-row sm:items-center sm:rounded-full sm:p-1.5 ${
                  isDragging
                    ? 'ring-4 ring-[#FF7A45]/20 shadow-[0_8px_30px_-4px_rgba(17,19,24,0.12),0_0_0_1px_rgba(255,122,69,0.5)]'
                    : 'shadow-[0_4px_24px_-4px_rgba(17,19,24,0.08),0_0_0_1px_rgba(17,19,24,0.05)] focus-within:shadow-[0_8px_30px_-4px_rgba(17,19,24,0.12),0_0_0_1px_rgba(17,19,24,0.12)]'
                }`
          }`}
        >
          {/* Left Mode Segmented Pill Track */}
          <div
            role="tablist"
            aria-label="Input mode"
            className={`inline-flex shrink-0 flex-wrap items-center gap-0.5 self-start rounded-full bg-[#F2F0EB] p-1 ${
              mode === 'batch' ? '' : 'sm:h-full sm:flex-nowrap sm:self-auto'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'url'}
              onClick={() => handleModeChange('url')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-all duration-150 ${
                mode === 'url'
                  ? 'bg-white text-[#111318] shadow-[0_1px_3px_rgba(17,19,24,0.08)]'
                  : 'bg-transparent text-zinc-600 hover:text-[#111318]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Paste URL</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'upload'}
              onClick={() => handleModeChange('upload')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-all duration-150 ${
                mode === 'upload'
                  ? 'bg-white text-[#111318] shadow-[0_1px_3px_rgba(17,19,24,0.08)]'
                  : 'bg-transparent text-zinc-600 hover:text-[#111318]'
              }`}
            >
              <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Upload File</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'batch'}
              onClick={() => handleModeChange('batch')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-all duration-150 ${
                mode === 'batch'
                  ? 'bg-white text-[#111318] shadow-[0_1px_3px_rgba(17,19,24,0.08)]'
                  : 'bg-transparent text-zinc-600 hover:text-[#111318]'
              }`}
            >
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Batch</span>
            </button>
          </div>

          {/* Center URL Input, Inline File Dropzone, or Compact Batch Textarea */}
          {mode === 'batch' ? (
            <>
              <textarea
                ref={batchTextareaRef}
                name="batch_urls"
                rows={3}
                value={batchInput}
                onChange={(e) => {
                  setBatchInput(e.target.value);
                  if (alertMessage) setAlertMessage(null);
                }}
                placeholder={`Paste 2–${maxBatchUrls} links (one per line) — Instagram, YouTube, Reddit, or X…`}
                aria-label="Multiple post or video URLs"
                className="max-h-[112px] w-full resize-none overflow-y-auto rounded-2xl bg-[#FAF8F4] px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-black/15"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2.5 pl-1 font-mono text-[11px] tabular-nums text-zinc-500">
                  <span
                    className={
                      parsedBatchUrls.length > maxBatchUrls ? 'font-medium text-rose-600' : ''
                    }
                  >
                    {parsedBatchUrls.length} {parsedBatchUrls.length === 1 ? 'link' : 'links'} ready · {maxBatchUrls} max
                  </span>
                  {batchInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setBatchInput('');
                        setAlertMessage(null);
                      }}
                      className="text-zinc-500 underline-offset-2 transition-colors hover:text-[#111318] hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={isLoading || parsedBatchUrls.length === 0}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[#111318] px-5 text-[13px] font-medium text-white transition-all duration-150 hover:bg-[#23262F] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isLoading
                    ? 'Analyzing…'
                    : `Analyze All${parsedBatchUrls.length > 0 ? ` (${parsedBatchUrls.length})` : ''} →`}
                </button>
              </div>
            </>
          ) : mode === 'url' ? (
            <div className="flex w-full min-w-0 items-center gap-2 px-2.5 sm:flex-1">
              <Globe className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
              <input
                ref={urlInputRef}
                name="audit_url"
                type="url"
                autoComplete="off"
                spellCheck={false}
                value={urlInput}
                onChange={handleUrlChange}
                onPaste={handleUrlPaste}
                placeholder={placeholderText}
                aria-label="Post or video URL"
                className="min-w-0 flex-1 bg-transparent py-2 text-sm text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:outline-none sm:py-1.5"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setAlertMessage(null);
                  }}
                  aria-label="Clear URL"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 sm:h-7 sm:w-7"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <PlatformPill detection={detection} />
            </div>
          ) : (
            <div
              onClick={() => !selectedFile && fileInputRef.current?.click()}
              className={`flex w-full min-w-0 items-center justify-between gap-2 overflow-hidden rounded-full px-3 py-1.5 sm:flex-1 ${
                selectedFile ? '' : 'cursor-pointer hover:bg-zinc-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mov,.webm,.mp3,.jpg,.jpeg,.png,.webp,video/mp4,video/quicktime,video/webm,audio/mpeg,image/jpeg,image/png,image/webp"
                onChange={(e) => handleFileSelection(e.target.files?.[0])}
                className="hidden"
              />

              {selectedFile ? (
                <>
                  <div className="flex min-w-0 items-center gap-2.5">
                    {isImage && imagePreviewUrl ? (
                      <img
                        src={imagePreviewUrl}
                        alt={selectedFile.name}
                        className="h-8 w-8 shrink-0 rounded-lg border border-zinc-200/80 object-cover"
                      />
                    ) : isAudio ? (
                      <FileAudio className="h-4 w-4 shrink-0 text-[#D95D39]" />
                    ) : (
                      <FileVideo className="h-4 w-4 shrink-0 text-[#D95D39]" />
                    )}
                    <span className="truncate text-sm font-medium text-[#111318]">
                      {selectedFile.name}
                    </span>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-[#5F6368]">
                      {formatFileSize(selectedFile.size)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    aria-label="Remove file"
                    className="shrink-0 rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                <div className="flex w-full min-w-0 items-center gap-2 text-sm text-[#5F6368]">
                  <UploadCloud className="h-4 w-4 shrink-0 text-zinc-400" />
                  <span className="min-w-0 flex-1 truncate">
                    Drop <span className="font-medium text-[#111318]">.mp4, .mov, .webm, .mp3, .jpg, .jpeg, .png, .webp</span> or{' '}
                    <span className="font-medium text-[#C2410C] underline underline-offset-4">
                      browse
                    </span>
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Right: Concentric Rounded-Full Analyze CTA (single URL / upload modes only) */}
          {mode !== 'batch' && (
            <button
              type="submit"
              disabled={isLoading}
              className="h-11 shrink-0 rounded-full bg-[#111318] px-5 text-[13.5px] font-medium text-white transition-all duration-150 hover:bg-[#23262F] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 sm:h-full"
            >
              {isLoading ? 'Analyzing…' : 'Analyze'}
            </button>
          )}
        </div>

        {/* Subtle Pre-Publish ASCI Draft Check toggle inside Upload File tab only */}
        {mode === 'upload' && (
          <div className="mt-2.5 flex flex-col items-center">
            <button
              type="button"
              onClick={() => setShowAsciCheck((prev) => !prev)}
              className="font-mono text-[11px] font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-4 transition-colors hover:text-[#111318] hover:decoration-[#111318]"
            >
              {showAsciCheck ? 'Hide ASCI Draft Check' : 'ASCI Draft Check (Pre-Publish)'}
            </button>
            {showAsciCheck && (
              <div className="w-full max-w-[680px]">
                <AsciDraftCheckCard />
              </div>
            )}
          </div>
        )}

        {/* Inline Validation Alert */}
        {alertMessage && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
              <span>{alertMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setAlertMessage(null)}
              aria-label="Dismiss alert"
              className="rounded-full p-1 text-rose-500 hover:bg-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Workspace & Saved History actions (hide in batch mode to keep Halo Arch clear) */}
        {!compact && !isLoading && mode !== 'batch' && isSignedIn && (onOpenCampaigns || onOpenSavedHistory) && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-xs">
            {onOpenCampaigns && (
              <button
                type="button"
                onClick={() => onOpenCampaigns()}
                aria-label="Open campaigns workspace"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/[0.04] px-3.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-zinc-700 transition-all duration-150 hover:bg-black/[0.07] active:scale-[0.985]"
              >
                <FolderKanban className="h-[12px] w-[12px] shrink-0 opacity-80" aria-hidden="true" />
                <span>Campaigns</span>
              </button>
            )}

            {onOpenSavedHistory && (
              <button
                type="button"
                onClick={() => onOpenSavedHistory()}
                aria-label="Open all saved history"
                className="inline-flex h-8 items-center gap-1 rounded-full bg-black/[0.04] px-3 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-zinc-600 transition-all duration-150 hover:bg-black/[0.07] hover:text-[#111318] active:scale-[0.985]"
              >
                <span>All History →</span>
              </button>
            )}
          </div>
        )}
      </form>
    </section>
  );
}
