import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, X } from 'lucide-react';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

function GoogleGlyph({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.19 7.19 0 0 1 4.9 12c0-.8.14-1.57.38-2.29v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75Z"
      />
    </svg>
  );
}

/**
 * Editorial two-column Verity Pro upgrade and authentication modal matching
 * PinnedWelcomeBoard surfaces across Light and Dark Modes.
 */
export default function ProUpgradeModal({
  isOpen,
  initialMode = 'signup',
  onClose,
  onAuthSuccess,
}) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef(null);
  const successTimerRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode === 'signin' ? 'signin' : 'signup');
      setName('');
      setEmail('');
      setPassword('');
      setFormError(null);
      setSuccessMessage(null);
      setIsSubmitting(false);
      setIsClosing(false);
      closingRef.current = false;
    }
  }, [isOpen, initialMode]);

  const handleClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onClose?.();
    }, 240);
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, [isOpen, handleClose]);

  if (!isOpen) return null;

  const completeSession = ({ userName, userEmail, provider }) => {
    // TODO: Connect Supabase/Clerk Auth & Razorpay/Stripe Checkout
    const session = {
      name: userName || userEmail.split('@')[0],
      email: userEmail,
      isPro: true,
      tier: 'pro',
      provider,
      upgradedAt: new Date().toISOString(),
    };
    onAuthSuccess?.(session);
  };

  const handleGoogleContinue = () => {
    // TODO: Connect Supabase/Clerk Auth & Razorpay/Stripe Checkout
    completeSession({
      userName: 'Pro Member',
      userEmail: 'pro.member@verity.ai',
      provider: 'google',
    });
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const cleanEmail = email.trim();
    const cleanName = name.trim() || cleanEmail.split('@')[0];
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (password.trim().length < 6) {
      setFormError('Password must be at least 6 characters.');
      return;
    }
    setFormError(null);
    setSuccessMessage(null);

    if (mode === 'signin') {
      completeSession({
        userName: cleanName,
        userEmail: cleanEmail,
        provider: 'email-signin',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          password: password.trim(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Unable to create account. Please try again.');
      }

      setSuccessMessage('Welcome to Verity! Check your inbox for a welcome email.');
      successTimerRef.current = window.setTimeout(() => {
        completeSession({
          userName: payload?.name || cleanName,
          userEmail: payload?.email || cleanEmail,
          provider: 'email-signup',
        });
      }, 1100);
    } catch (err) {
      setFormError(err?.message || 'Unable to create account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pro-upgrade-modal-title"
      data-lenis-prevent
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-[#F6F4EF]/65 p-4 backdrop-blur-[5px] transition-opacity duration-[220ms] ${
        isClosing ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div
        className={`font-inter relative w-full max-w-[820px] rounded-[28px] border border-black/[0.09] bg-[#FFFEFA] p-7 shadow-[0_24px_60px_-15px_rgba(17,19,24,0.16)] transition-[transform,opacity] duration-[220ms] ease-out before:pointer-events-none before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-400/40 before:to-transparent sm:p-10 ${
          isClosing ? 'translate-y-2 scale-95 opacity-0' : 'translate-y-0 scale-100 opacity-100'
        }`}
      >
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close upgrade modal"
          className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full text-zinc-500 transition-[background-color,color] duration-150 hover:bg-zinc-100 hover:text-[#111318] sm:right-5 sm:top-5 sm:h-9 sm:w-9"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Left Column: Editorial Plan Comparison */}
          <div className="flex flex-col justify-between lg:col-span-6">
            <div>
              <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-zinc-500">
                VERITY PRO · RESEARCH PASS
              </p>
              <h2
                id="pro-upgrade-modal-title"
                className="mt-2 font-serif text-[30px] font-normal leading-[1.14] tracking-[-0.02em] text-[#111318] sm:text-[34px]"
              >
                <span className="block text-zinc-500">
                  Keep cross-questioning.
                </span>
                <span>
                  Unlock <em className="italic text-[#111318]">Verity Pro.</em>
                </span>
              </h2>

              {/* Verity Pro Focal Summary */}
              <div className="relative mt-6 overflow-hidden rounded-2xl border border-black/[0.1] bg-white p-5 shadow-[0_6px_24px_-12px_rgba(17,19,24,0.12)] before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-amber-500/60 before:to-transparent">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-amber-700">
                    PRO MEMBERSHIP
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#111318]">
                    ₹299 / mo <span className="font-normal text-zinc-500">· $5 USD</span>
                  </span>
                </div>
                <ul className="mt-4 space-y-2.5 text-[13.5px] leading-snug text-[#111318]">
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Unlimited follow-up cross-questions per audit</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Live search-grounded external claim verification</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Saved audit history &amp; full markdown context export</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Understated Free Baseline Comparison Row */}
            <div className="mt-5 flex items-baseline justify-between gap-3 border-t border-zinc-200/80 pt-4 text-xs">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500">
                FREE TIER
              </span>
              <span className="text-right text-zinc-600">
                ₹0 · 3 follow-up questions per post
              </span>
            </div>
          </div>

          {/* Right Column: Interactive Sign-Up / Sign-In Form */}
          <div className="flex flex-col justify-center lg:col-span-6">
            <div
              role="tablist"
              aria-label="Account option"
              className="grid grid-cols-2 rounded-full border border-zinc-200/90 bg-zinc-100/75 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => {
                  setMode('signup');
                  setFormError(null);
                }}
                className={`min-h-[38px] rounded-full py-1.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 sm:min-h-0 ${
                  mode === 'signup'
                    ? 'bg-[#111318] text-white shadow-xs'
                    : 'text-zinc-600 hover:text-[#111318]'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                onClick={() => {
                  setMode('signin');
                  setFormError(null);
                }}
                className={`min-h-[38px] rounded-full py-1.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 sm:min-h-0 ${
                  mode === 'signin'
                    ? 'bg-[#111318] text-white shadow-xs'
                    : 'text-zinc-600 hover:text-[#111318]'
                }`}
              >
                Sign In
              </button>
            </div>

            <button
              type="button"
              onClick={handleGoogleContinue}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-zinc-200/90 bg-white px-4 py-2.5 text-[13.5px] font-medium text-[#111318] shadow-xs transition-[background-color,border-color] duration-150 hover:border-zinc-300 hover:bg-zinc-50"
            >
              <GoogleGlyph className="h-4 w-4" />
              <span>Continue with Google</span>
            </button>

            <div className="my-5 flex items-center gap-3">
              <span className="h-px flex-1 bg-zinc-200/80" />
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
                OR WITH EMAIL
              </span>
              <span className="h-px flex-1 bg-zinc-200/80" />
            </div>

            <form onSubmit={handleEmailSubmit} noValidate className="space-y-3">
              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="pro-auth-name"
                    className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
                  >
                    Name
                  </label>
                  <input
                    id="pro-auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Your full name"
                    className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="pro-auth-email"
                  className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
                >
                  Email
                </label>
                <input
                  id="pro-auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="you@domain.com"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="pro-auth-password"
                  className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
                >
                  Password
                </label>
                <input
                  id="pro-auth-password"
                  name="password"
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="At least 6 characters"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-rose-600">
                  {formError}
                </p>
              )}

              {successMessage && (
                <p
                  role="status"
                  className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{successMessage}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || Boolean(successMessage)}
                className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting
                  ? 'Creating account…'
                  : mode === 'signup'
                    ? 'Unlock Verity Pro — ₹299/mo →'
                    : 'Sign In & Unlock Pro →'}
              </button>
            </form>

            <p className="mt-3.5 text-center font-mono text-[10.5px] tracking-wider text-zinc-600">
              India: ₹299/mo · UPI AutoPay (Razorpay) · Global: $5/mo (Dodo Payments)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
