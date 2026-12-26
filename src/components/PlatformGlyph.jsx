import React from 'react';

export const SUPPORTED_PLATFORMS = [
  { id: 'instagram', name: 'Instagram' },
  { id: 'youtube', name: 'YouTube' },
  { id: 'reddit', name: 'Reddit' },
  { id: 'x', name: 'Twitter' },
];

export default function PlatformGlyph({ id, className = 'h-5 w-5' }) {
  if (id === 'instagram') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        className={className}
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (id === 'youtube') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
        <path d="M21.58 7.19a2.75 2.75 0 0 0-1.94-1.94C17.93 4.8 12 4.8 12 4.8s-5.93 0-7.64.45A2.75 2.75 0 0 0 2.42 7.19C2 8.9 2 12 2 12s0 3.1.42 4.81a2.75 2.75 0 0 0 1.94 1.94c1.71.45 7.64.45 7.64.45s5.93 0 7.64-.45a2.75 2.75 0 0 0 1.94-1.94C22 15.1 22 12 22 12s0-3.1-.42-4.81ZM10 15.2V8.8l5.4 3.2L10 15.2Z" />
      </svg>
    );
  }
  if (id === 'reddit') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
        <path d="M12 2.5a9.5 9.5 0 1 0 9.5 9.5A9.51 9.51 0 0 0 12 2.5Zm5.55 10.72a1.34 1.34 0 0 1-.48 1c.04.24.06.48.06.73 0 2.77-3.22 5.02-7.19 5.02-3.97 0-7.19-2.25-7.19-5.02 0-.23.02-.46.06-.69a1.35 1.35 0 1 1 1.6-2.16 8.75 8.75 0 0 1 4.98-1.6l.94-4.4a.37.37 0 0 1 .44-.29l3.12.66a1.02 1.02 0 1 1-.16.73l-2.79-.59-.83 3.92a8.74 8.74 0 0 1 4.9 1.6 1.35 1.35 0 0 1 2.14 1.09ZM9.5 13.1a1.05 1.05 0 1 0 1.05 1.05A1.05 1.05 0 0 0 9.5 13.1Zm5 0a1.05 1.05 0 1 0 1.05 1.05A1.05 1.05 0 0 0 14.5 13.1Zm-4.9 3.1a4.1 4.1 0 0 0 4.8 0 .35.35 0 0 0-.42-.56 3.4 3.4 0 0 1-3.96 0 .35.35 0 0 0-.42.56Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
    </svg>
  );
}
