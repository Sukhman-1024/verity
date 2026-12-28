import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, KeyRound, Lock, X } from 'lucide-react';

import { getAuthProviders, loginWithGoogle, setStoredAccessToken } from '../services/auditService';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
const ENV_GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const VERITY_USER_STORAGE_KEY = 'verity_user';

export default function AuthModal({
  isOpen,
  initialMode = 'signin',
  prefillEmail = '',
  externalError = null,
  draft,
  onDraftChange,
  onResetDraft,
  onClose,
  onSuccess,
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  const [dpdpConsent, setDpdpConsent] = useState(false);
  const closeTimerRef = useRef(null);
  const wasOpenRef = useRef(false);
  const googleBtnRef = useRef(null);
  const googleCallbackRef = useRef(null);
  const initializedGoogleClientIdRef = useRef('');
  const mountedRef = useRef(true);
  const [googleClientId, setGoogleClientId] = useState(ENV_GOOGLE_CLIENT_ID);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [googleScriptReady, setGoogleScriptReady] = useState(
    () => typeof window !== 'undefined' && Boolean(window.google?.accounts?.id)
  );
  const [oauthProviders, setOauthProviders] = useState({
    google: Boolean(ENV_GOOGLE_CLIENT_ID),
    github: true,
  });
  const [oauthBaseUrl, setOauthBaseUrl] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const getOAuthStartBaseUrl = () => {
    if (oauthBaseUrl) return oauthBaseUrl.replace(/\/+$/, '');
    try {
      const parsed = new URL(API_BASE_URL);
      if (
        typeof window !== 'undefined' &&
        parsed.hostname === '127.0.0.1' &&
        window.location.hostname
      ) {
        parsed.hostname = window.location.hostname;
      }
      return parsed.origin;
    } catch {
      return API_BASE_URL.replace(/\/+$/, '');
    }
  };

  const mode = draft?.mode || (initialMode === 'signup' ? 'signup' : 'signin'); // 'signup' | 'signin' | 'forgot'
  const step = draft?.step || 'form'; // 'form' | 'otp'
  const name = draft?.name || '';
  const email = draft?.email || '';
  const password = draft?.password || '';
  const newPassword = draft?.newPassword || '';
  const otp = draft?.otp || '';

  const updateDraft = (patch) => {
    onDraftChange?.((prev) => ({ ...prev, ...patch }));
  };

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setIsSubmitting(false);
      setErrorMessage(externalError || null);
      setSuccessMessage(null);
      const nextMode = initialMode === 'signup' ? 'signup' : 'signin';
      onDraftChange?.((prev) => ({
        ...prev,
        mode: nextMode,
        step: 'form',
        otp: '',
        newPassword: '',
        ...(prefillEmail ? { email: prefillEmail } : {}),
      }));
      setProvidersLoading(true);
      getAuthProviders()
        .then((data) => {
          if (!mountedRef.current) return;
          if (data && typeof data === 'object') {
            const backendGoogleClientId =
              typeof data.google_client_id === 'string' ? data.google_client_id.trim() : '';
            const resolvedClientId = ENV_GOOGLE_CLIENT_ID || backendGoogleClientId;
            if (resolvedClientId) {
              setGoogleClientId(resolvedClientId);
            }
            setOauthProviders({
              google: Boolean(data.google || resolvedClientId),
              github: Boolean(data.github),
            });
            if (typeof data.oauth_base_url === 'string' && data.oauth_base_url.trim()) {
              setOauthBaseUrl(data.oauth_base_url.trim().replace(/\/+$/, ''));
            }
          }
        })
        .finally(() => {
          if (mountedRef.current) {
            setProvidersLoading(false);
          }
        });
    }
    wasOpenRef.current = isOpen;
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isOpen, initialMode, prefillEmail, externalError, onDraftChange]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      // Lock Escape dismissal on any 6-digit OTP verification step
      if (e.key === 'Escape' && !isSubmitting && step !== 'otp') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, step, onClose]);

  useEffect(() => {
    if (!isOpen || !googleClientId || step !== 'form' || mode === 'forgot') {
      return undefined;
    }
    if (window.google?.accounts?.id) {
      setGoogleScriptReady(true);
      return undefined;
    }
    if (!document.querySelector(`script[src="${GOOGLE_GSI_SCRIPT_SRC}"]`)) {
      const script = document.createElement('script');
      script.src = GOOGLE_GSI_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (window.google?.accounts?.id) {
        setGoogleScriptReady(true);
        window.clearInterval(timer);
      } else if (attempts >= 60) {
        window.clearInterval(timer);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [isOpen, googleClientId, step, mode]);

  useEffect(() => {
    if (
      !isOpen ||
      !googleClientId ||
      !googleScriptReady ||
      step !== 'form' ||
      mode === 'forgot' ||
      !googleBtnRef.current
    ) {
      return;
    }
    const gis = window.google?.accounts?.id;
    if (!gis) return;
    try {
      googleBtnRef.current.replaceChildren();
      const containerWidth = Math.max(220, Math.min(340, googleBtnRef.current.offsetWidth || 320));
      if (initializedGoogleClientIdRef.current !== googleClientId) {
        gis.initialize({
          client_id: googleClientId,
          callback: (resp) => {
            googleCallbackRef.current?.(resp);
          },
          error_callback: (err) => {
            const type = String(err?.type || '').toLowerCase();
            if (type === 'popup_failed_to_open') {
              setErrorMessage(
                'Popup blocked by your browser. Please allow popups for this site and try Google Sign-In again.'
              );
            } else if (type === 'popup_closed') {
              setErrorMessage('Google Sign-In was canceled before completion.');
            } else {
              setErrorMessage(
                'Unable to open Google Sign-In. Please allow popups or sign in with email / GitHub.'
              );
            }
          },
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        initializedGoogleClientIdRef.current = googleClientId;
      }
      gis.renderButton(googleBtnRef.current, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        width: containerWidth,
      });
    } catch {
      if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
        setErrorMessage(
          'Google Sign-In requires http://localhost:5173 for local testing (127.0.0.1 is not an authorized OAuth origin).'
        );
      }
    }
  }, [isOpen, googleClientId, googleScriptReady, step, mode]);

  if (!isOpen) return null;

  const persistAndComplete = (userObj, accessToken, noticeText) => {
    const user = {
      id: userObj?.id,
      name: userObj?.name || name.trim() || email.trim().split('@')[0],
      email: userObj?.email || email.trim(),
      plan: userObj?.plan || 'free',
      is_verified: userObj?.is_verified ?? true,
    };
    if (accessToken) {
      setStoredAccessToken(accessToken);
    }
    try {
      window.localStorage.setItem(VERITY_USER_STORAGE_KEY, JSON.stringify(user));
    } catch {
      // Ignore storage write errors in private browsing
    }
    setSuccessMessage(noticeText);
    const shouldStayOpenForNotice = onSuccess?.(user, accessToken || null) !== false;
    if (!shouldStayOpenForNotice) {
      onResetDraft?.();
      return;
    }
    closeTimerRef.current = window.setTimeout(() => {
      onResetDraft?.();
      onClose?.();
    }, 1200);
  };

  googleCallbackRef.current = async (response) => {
    if (isSubmitting || successMessage) return;
    const credential = response?.credential;
    if (!credential) {
      const originHint =
        typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
          ? ' Local Google Sign-In requires http://localhost:5173.'
          : '';
      setErrorMessage(`Google Sign-In did not return a credential.${originHint}`);
      return;
    }
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const payload = await loginWithGoogle(credential);
      persistAndComplete(
        payload?.user,
        payload?.access_token || payload?.token || null,
        `Signed in as ${payload?.user?.name || 'member'}.`
      );
    } catch (err) {
      setErrorMessage(err?.message || 'Google Sign-In failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || successMessage) return;

    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const cleanPassword = password.trim();

    if (!cleanName) {
      setErrorMessage('Please enter your full name.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (cleanPassword.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }
    if (!dpdpConsent) {
      setErrorMessage('Please acknowledge the DPDP privacy & data processing notice to continue.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          password: cleanPassword,
          consent_version: 'dpdp-2025-v1',
          consent_accepted: true,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Unable to create account. Please try again.');
      }
      updateDraft({ step: 'otp' });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to create account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (isSubmitting || successMessage) return;

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Please enter the 6-digit verification code from your email.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          otp: cleanOtp,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Invalid verification code.');
      }
      persistAndComplete(
        payload?.user,
        payload?.access_token,
        'Account verified! Welcome to Verity.'
      );
    } catch (err) {
      setErrorMessage(err?.message || 'Invalid verification code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || successMessage) return;

    const cleanEmail = email.trim();
    const cleanPassword = password.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (!cleanPassword) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPassword,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Unable to sign in.');
      }
      persistAndComplete(
        payload?.user,
        payload?.access_token,
        'Signed in successfully.'
      );
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSendCode = async (e) => {
    e.preventDefault();
    if (isSubmitting || successMessage) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Please enter your registered email address.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Unable to send reset code.');
      }
      updateDraft({ step: 'otp', otp: '', newPassword: '' });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to send reset code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || successMessage) return;

    const cleanOtp = otp.trim();
    const cleanNewPw = newPassword.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Please enter the 6-digit verification code from your email.');
      return;
    }
    if (cleanNewPw.length < 6) {
      setErrorMessage('New password must be at least 6 characters.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          otp: cleanOtp,
          new_password: cleanNewPw,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.detail || 'Unable to reset password.');
      }
      setSuccessMessage('Password updated! Sign in with your new password.');
      closeTimerRef.current = window.setTimeout(() => {
        setSuccessMessage(null);
        updateDraft({ mode: 'signin', step: 'form', otp: '', password: '', newPassword: '' });
      }, 1100);
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to reset password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const titleText =
    mode === 'forgot'
      ? step === 'otp'
        ? 'Verify & set new password'
        : 'Reset your password'
      : mode === 'signin'
        ? 'Welcome back'
        : step === 'otp'
          ? 'Enter 6-digit code'
          : 'Create your account';

  const subtitleText =
    mode === 'forgot'
      ? step === 'otp'
        ? `Enter the 6-digit code sent to ${email.trim()} and choose a new password.`
        : 'Enter your verified email address to receive a 6-digit reset code.'
      : mode === 'signin'
        ? 'Sign in with your verified Verity account.'
        : step === 'otp'
          ? `We sent a 6-digit verification code to ${email.trim()}.`
          : 'Save audits and get started with Verity’s multimodal truth engine.';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="verity-signup-modal-title"
      data-lenis-prevent
      onClick={(e) => {
        // Lock outside backdrop clicks during OTP verification so users don't lose step progress
        if (e.target === e.currentTarget && !isSubmitting && step !== 'otp') {
          onClose?.();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-[#F6F4EF]/65 p-4 backdrop-blur-[5px] transition-opacity duration-200"
    >
      <div className="animate-fade-slide-in relative w-full max-w-[440px] overflow-hidden rounded-3xl border border-black/[0.09] bg-[#FFFEFA] p-7 shadow-[0_24px_70px_-18px_rgba(17,19,24,0.2)] backdrop-blur-md before:pointer-events-none before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-400/35 before:to-transparent sm:p-8">
        <button
          type="button"
          onClick={() => !isSubmitting && onClose?.()}
          aria-label="Close auth modal"
          className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border border-zinc-200/80 text-zinc-500 transition-[background-color,color,transform] duration-150 hover:bg-zinc-100 hover:text-[#111318] active:scale-[0.96] sm:right-5 sm:top-5 sm:h-8 sm:w-8"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Tabs: Sign Up / Sign In */}
        <div className="mb-5 mr-10 grid grid-cols-2 rounded-full border border-zinc-200/90 bg-zinc-100/75 p-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              updateDraft({ mode: 'signup' });
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`min-h-[38px] rounded-full py-1.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 sm:min-h-0 ${
              mode === 'signup'
                ? 'bg-[#111318] text-white shadow-xs'
                : 'text-zinc-600 hover:text-[#111318]'
            }`}
          >
            Sign Up
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              updateDraft({ mode: 'signin', step: 'form' });
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`min-h-[38px] rounded-full py-1.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 sm:min-h-0 ${
              mode === 'signin' || mode === 'forgot'
                ? 'bg-[#111318] text-white shadow-xs'
                : 'text-zinc-600 hover:text-[#111318]'
            }`}
          >
            Sign In
          </button>
        </div>

        <h2
          id="verity-signup-modal-title"
          className="font-serif text-[28px] font-medium leading-[1.15] tracking-[-0.02em] text-[#111318]"
        >
          {titleText}
        </h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">
          {subtitleText}
        </p>

        {mode === 'signup' && step === 'otp' ? (
          <form onSubmit={handleVerifyOtp} noValidate className="mt-6 space-y-3.5">
            <div>
              <label
                htmlFor="auth-modal-otp"
                className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                6-Digit Verification Code
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  id="auth-modal-otp"
                  name="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  maxLength={6}
                  value={otp}
                  onChange={(e) => {
                    updateDraft({ otp: e.target.value.replace(/\D/g, '').slice(0, 6) });
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="000000"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 py-2.5 pl-10 pr-3.5 font-mono text-[16px] tracking-[0.3em] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>
            </div>

            {errorMessage && (
              <p role="alert" className="text-xs text-rose-600">
                {errorMessage}
              </p>
            )}

            {successMessage && (
              <p
                role="status"
                className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs font-medium text-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{successMessage}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || Boolean(successMessage)}
              className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? 'Verifying…' : 'Verify & Activate Account'}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                updateDraft({ step: 'form', otp: '' });
                setErrorMessage(null);
              }}
              className="w-full py-1 text-center font-mono text-[11px] text-zinc-500 transition-colors hover:text-[#111318]"
            >
              ← Change email address
            </button>
          </form>
        ) : mode === 'forgot' && step === 'otp' ? (
          <form onSubmit={handleResetPasswordSubmit} noValidate className="mt-6 space-y-3.5">
            <div>
              <label
                htmlFor="auth-reset-otp"
                className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                6-Digit Reset Code
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  id="auth-reset-otp"
                  name="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  maxLength={6}
                  value={otp}
                  onChange={(e) => {
                    updateDraft({ otp: e.target.value.replace(/\D/g, '').slice(0, 6) });
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="000000"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 py-2.5 pl-10 pr-3.5 font-mono text-[16px] tracking-[0.3em] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-reset-new-password"
                className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  id="auth-reset-new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => {
                    updateDraft({ newPassword: e.target.value });
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="At least 6 characters"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 py-2.5 pl-10 pr-3.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>
            </div>

            {errorMessage && (
              <p role="alert" className="text-xs text-rose-600">
                {errorMessage}
              </p>
            )}

            {successMessage && (
              <p
                role="status"
                className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs font-medium text-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{successMessage}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || Boolean(successMessage)}
              className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? 'Updating password…' : 'Reset Password'}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                updateDraft({ step: 'form', otp: '', newPassword: '' });
                setErrorMessage(null);
              }}
              className="w-full py-1 text-center font-mono text-[11px] text-zinc-500 transition-colors hover:text-[#111318]"
            >
              ← Use a different email
            </button>
          </form>
        ) : mode === 'forgot' ? (
          <form onSubmit={handleForgotSendCode} noValidate className="mt-6 space-y-3.5">
            <div>
              <label
                htmlFor="auth-forgot-email"
                className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                Email Address
              </label>
              <input
                id="auth-forgot-email"
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  updateDraft({ email: e.target.value });
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="you@domain.com"
                className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
              />
            </div>

            {errorMessage && (
              <p role="alert" className="text-xs text-rose-600">
                {errorMessage}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? 'Sending reset code…' : 'Send Reset Code'}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                updateDraft({ mode: 'signin', step: 'form' });
                setErrorMessage(null);
              }}
              className="w-full py-1 text-center font-mono text-[11px] text-zinc-500 transition-colors hover:text-[#111318]"
            >
              ← Back to Sign In
            </button>
          </form>
        ) : (
          <form
            onSubmit={mode === 'signup' ? handleSignupSubmit : handleLoginSubmit}
            noValidate
            className="mt-6 space-y-3.5"
          >
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-modal-name"
                  className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
                >
                  Full Name
                </label>
                <input
                  id="auth-modal-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => {
                    updateDraft({ name: e.target.value });
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Enter your full name"
                  className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-modal-email"
                className="mb-1 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                Email Address
              </label>
              <input
                id="auth-modal-email"
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  updateDraft({ email: e.target.value });
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="you@domain.com"
                className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="auth-modal-password"
                  className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
                >
                  Password
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      updateDraft({ mode: 'forgot', step: 'form', otp: '', newPassword: '' });
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                    className="font-mono text-[10.5px] text-zinc-500 underline-offset-4 transition-colors hover:text-[#111318] hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-modal-password"
                name="password"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => {
                  updateDraft({ password: e.target.value });
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                className="w-full rounded-xl border border-zinc-200/90 bg-zinc-50/75 px-3.5 py-2.5 text-[13.5px] text-[#111318] placeholder-zinc-400 transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
              />
            </div>

            {mode === 'signup' && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/75 px-3 py-2.5 text-[11.5px] leading-snug text-zinc-600">
                <input
                  type="checkbox"
                  checked={dpdpConsent}
                  onChange={(e) => setDpdpConsent(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#111318]"
                />
                <span>
                  I consent to Verity processing my email and name solely for account authentication, saved audits, and transactional emails. Uploaded media is never persisted after analysis. I can clear history or erase my account anytime (DPDP Rules 2025).
                </span>
              </label>
            )}

            {errorMessage && (
              <p role="alert" className="text-xs text-rose-600">
                {errorMessage}
              </p>
            )}

            {successMessage && (
              <p
                role="status"
                className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs font-medium text-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{successMessage}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || Boolean(successMessage)}
              className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting
                ? mode === 'signup'
                  ? 'Sending code…'
                  : 'Signing in…'
                : mode === 'signup'
                  ? 'Continue & Verify Email'
                  : 'Sign In'}
            </button>

            <div className="relative flex items-center gap-3 pt-2">
              <span className="h-px flex-1 bg-zinc-200/80" aria-hidden="true" />
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-400">
                OR
              </span>
              <span className="h-px flex-1 bg-zinc-200/80" aria-hidden="true" />
            </div>

            {googleClientId ? (
              <div className="flex w-full flex-col items-center">
                <div
                  ref={googleBtnRef}
                  className={`flex min-h-[44px] w-full items-center justify-center transition-opacity ${
                    isSubmitting ? 'pointer-events-none opacity-60' : ''
                  }`}
                />
                {!googleScriptReady ? (
                  <p className="mt-1.5 text-center font-inter text-[11px] text-zinc-400">
                    Loading Google Sign-In…
                  </p>
                ) : isSubmitting ? (
                  <p
                    role="status"
                    className="mt-1.5 text-center font-inter text-[11px] text-zinc-500"
                  >
                    Completing sign-in…
                  </p>
                ) : null}
              </div>
            ) : providersLoading ? (
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] w-full cursor-wait items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 px-6 py-2.5 text-[13px] font-medium text-zinc-400"
              >
                Loading Google Sign-In…
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 px-6 py-2.5 text-[13px] font-medium text-zinc-400"
              >
                Google Sign-In coming soon
              </button>
            )}

            <div className="pt-1">
              <button
                type="button"
                disabled={!oauthProviders.github || isSubmitting}
                title={oauthProviders.github ? 'Continue with GitHub' : 'Not configured'}
                onClick={() => {
                  if (!oauthProviders.github) return;
                  window.location.assign(`${getOAuthStartBaseUrl()}/api/auth/oauth/github/start`);
                }}
                className={`inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full border border-zinc-900/[0.12] bg-white px-4 py-2 font-inter text-[12.5px] font-medium text-[#111318] transition-[background-color,border-color,transform] duration-150 ${
                  oauthProviders.github && !isSubmitting
                    ? 'hover:border-zinc-900/25 hover:bg-zinc-50 active:scale-[0.985]'
                    : 'cursor-not-allowed opacity-50'
                }`}
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
                <span>Continue with GitHub</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
