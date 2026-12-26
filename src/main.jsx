import './instrument';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App.jsx';
import './index.css';

function SentryFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F6F4EF] px-6 py-12 text-[#111318]">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-[0_18px_50px_rgba(17,19,24,0.06)] ring-1 ring-black/[0.06]">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#6B7280]">
          Verity
        </p>
        <h1 className="mt-3 font-serif text-[32px] font-normal leading-tight tracking-[-0.02em] text-[#111318]">
          Something went wrong
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-[#52525B]">
          An unexpected error interrupted this view. Reload Verity to continue.
        </p>
        <div className="mt-7 flex justify-center">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-full bg-[#111318] px-6 py-2.5 text-[13px] font-medium text-white transition-transform hover:scale-[1.01] hover:bg-[#1E222B] active:scale-[0.99]"
          >
            Reload Verity
          </button>
        </div>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<SentryFallback />}>
      <App />
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);
