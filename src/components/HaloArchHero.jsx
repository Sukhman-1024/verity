import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Compass, Upload } from 'lucide-react';
import { AccountControls } from './Header';
import SignalSieveVisual from './SignalSieveVisual';
import { detectPlatformFromUrl } from '../utils/platformDetection';
import { smoothScrollTo } from '../utils/smoothScroll';

const ASSET_BASE_URL = String(import.meta.env.VITE_ASSET_BASE_URL || '').replace(/\/+$/, '');
const _heroCardUrl = (p) => (ASSET_BASE_URL ? `${ASSET_BASE_URL}${p}` : p);

// Unified 40-card dataset: every card's local artwork & Verity Vision readout live in the same object
const HERO_CARDS = [
  { id: 1, image: '/hero-cards/card-01.webp', subject: 'Red-lit dual-monitor coding desk', pct: 78, status: 'Promo', tone: 'promo', finding: 'Paid coding bootcamp pitch' },
  { id: 2, image: '/hero-cards/card-02.webp', subject: 'Blue-lit code editor close-up', pct: 95, status: 'Organic', tone: 'organic', finding: 'Open-source code walkthrough' },
  { id: 3, image: '/hero-cards/card-03.webp', subject: 'Tablet UI dashboard mockup', pct: 86, status: 'Promo', tone: 'promo', finding: 'Undisclosed SaaS sponsor' },
  { id: 4, image: '/hero-cards/card-04.webp', subject: 'Handheld mobile profile UI', pct: 91, status: 'Organic', tone: 'organic', finding: 'Mobile UI teardown' },
  { id: 5, image: '/hero-cards/card-05.webp', subject: 'RGB mechanical keyboard', pct: 84, status: 'Sponsored', tone: 'promo', finding: 'Undisclosed gear affiliate' },
  { id: 6, image: '/hero-cards/card-06.webp', subject: '3D frosted glass UI layers', pct: 92, status: 'Organic', tone: 'organic', finding: 'Free design system guide' },
  { id: 7, image: '/hero-cards/card-07.webp', subject: 'Spiral notebook UX wireframes', pct: 94, status: 'Organic', tone: 'organic', finding: 'Original UX breakdown' },
  { id: 8, image: '/hero-cards/card-08.webp', subject: 'Sunset laptop and coffee desk', pct: 82, status: 'Promo', tone: 'promo', finding: 'Hidden desk-setup links' },
  { id: 9, image: '/hero-cards/card-09.webp', subject: 'Purple studio monitor setup', pct: 88, status: 'Sponsored', tone: 'promo', finding: 'Undisclosed audio sponsor' },
  { id: 10, image: '/hero-cards/card-10.webp', subject: 'Figma vector canvas toolbar', pct: 76, status: 'Promo', tone: 'promo', finding: 'Paid Figma template pitch' },
  { id: 11, image: '/hero-cards/card-11.webp', subject: 'Rainy night dual-monitor desk', pct: 96, status: 'Organic', tone: 'organic', finding: 'Live debugging session' },
  { id: 12, image: '/hero-cards/card-12.webp', subject: 'Dark analytics donut dashboard', pct: 74, status: 'Sponsored', tone: 'promo', finding: 'Paid dashboard sponsor' },
  { id: 13, image: '/hero-cards/card-13.webp', subject: 'Talking-head creator ring light', pct: 89, status: 'Promo', tone: 'promo', finding: '“Comment LINK” course funnel' },
  { id: 14, image: '/hero-cards/card-14.webp', subject: 'Sunlit dual-monitor workstation', pct: 90, status: 'Organic', tone: 'organic', finding: 'Clean architecture review' },
  { id: 15, image: '/hero-cards/card-15.webp', subject: 'iPad stylus wireframe layout', pct: 73, status: 'Promo', tone: 'promo', finding: 'Paid UI kit funnel' },
  { id: 16, image: '/hero-cards/card-16.webp', subject: '3D metallic media keycaps', pct: 93, status: 'Organic', tone: 'organic', finding: 'Motion craft breakdown' },
  { id: 17, image: '/hero-cards/card-17.webp', subject: 'Balcony laptop sunset skyline', pct: 81, status: 'Promo', tone: 'promo', finding: 'Nomad gear affiliate links' },
  { id: 18, image: '/hero-cards/card-18.webp', subject: 'Whiteboard user-flow diagram', pct: 95, status: 'Organic', tone: 'organic', finding: 'System flow walkthrough' },
  { id: 19, image: '/hero-cards/card-19.webp', subject: 'Designer presenting mobile flows', pct: 77, status: 'Promo', tone: 'promo', finding: 'UX workshop upsell' },
  { id: 20, image: '/hero-cards/card-20.webp', subject: 'Vintage camera and studio plants', pct: 83, status: 'Sponsored', tone: 'promo', finding: 'Undisclosed camera link' },
  { id: 21, image: '/hero-cards/card-21.webp', subject: 'Green terminal code monitor', pct: 94, status: 'Organic', tone: 'organic', finding: 'Security lab walkthrough' },
  { id: 22, image: '/hero-cards/card-22.webp', subject: 'Red smartphone display mockup', pct: 80, status: 'Sponsored', tone: 'promo', finding: 'Undisclosed phone review' },
  { id: 23, image: '/hero-cards/card-23.webp', subject: 'Studio headphones on wood stand', pct: 85, status: 'Sponsored', tone: 'promo', finding: 'Paid headphones affiliate' },
  { id: 24, image: '/hero-cards/card-24.webp', subject: 'Abstract violet coral wallpaper', pct: 68, status: 'Promo', tone: 'promo', finding: 'Paid wallpaper pack link' },
  { id: 25, image: '/hero-cards/card-25.webp', subject: 'Designer pinning mobile mockups', pct: 92, status: 'Organic', tone: 'organic', finding: 'Open product case study' },
  { id: 26, image: '/hero-cards/card-26.webp', subject: 'Smartwatch UI wrist close-up', pct: 79, status: 'Sponsored', tone: 'promo', finding: 'Sponsored watch plug' },
  { id: 27, image: '/hero-cards/card-27.webp', subject: 'Sketchbook with color swatches', pct: 96, status: 'Organic', tone: 'organic', finding: 'Color palette tutorial' },
  { id: 28, image: '/hero-cards/card-28.webp', subject: 'Night train laptop workstation', pct: 75, status: 'Promo', tone: 'promo', finding: 'Travel tech affiliate list' },
  { id: 29, image: '/hero-cards/card-29.webp', subject: 'VR spatial headset on desk', pct: 87, status: 'Sponsored', tone: 'promo', finding: 'Paid headset launch ad' },
  { id: 30, image: '/hero-cards/card-30.webp', subject: 'Hand tapping glowing UI slider', pct: 91, status: 'Organic', tone: 'organic', finding: 'Micro-interaction study' },
  { id: 31, image: '/hero-cards/card-31.webp', subject: 'Podcast condenser microphone', pct: 86, status: 'Sponsored', tone: 'promo', finding: 'Undisclosed mic sponsor' },
  { id: 32, image: '/hero-cards/card-32.webp', subject: 'Dusk rooftop laptop skyline', pct: 90, status: 'Organic', tone: 'organic', finding: 'Unpaid workflow recap' },
  { id: 33, image: '/hero-cards/card-33.webp', subject: '3D printer white geometric vase', pct: 72, status: 'Promo', tone: 'promo', finding: 'Printer coupon code funnel' },
  { id: 34, image: '/hero-cards/card-34.webp', subject: 'Layered glass UI cards in mist', pct: 93, status: 'Organic', tone: 'organic', finding: 'Free glassmorphism kit' },
  { id: 35, image: '/hero-cards/card-35.webp', subject: 'Sketching wireframes by window', pct: 95, status: 'Organic', tone: 'organic', finding: 'Honest sketch critique' },
  { id: 36, image: '/hero-cards/card-36.webp', subject: 'Magenta audio waveform phone', pct: 79, status: 'Sponsored', tone: 'promo', finding: 'Paid AI tool integration' },
  { id: 37, image: '/hero-cards/card-37.webp', subject: 'Standing desk sunlit studio', pct: 84, status: 'Promo', tone: 'promo', finding: 'Standing desk affiliate' },
  { id: 38, image: '/hero-cards/card-38.webp', subject: 'Sticky notes on glass wall', pct: 94, status: 'Organic', tone: 'organic', finding: 'Sprint planning recap' },
  { id: 39, image: '/hero-cards/card-39.webp', subject: 'Hands typing mechanical board', pct: 82, status: 'Sponsored', tone: 'promo', finding: 'Keycap sponsor read' },
  { id: 40, image: '/hero-cards/card-40.webp', subject: 'Aerial city grid on laptop', pct: 91, status: 'Organic', tone: 'organic', finding: 'Data visualization demo' },
];

const getCardUrl = (card) => (typeof card === 'string' ? card : card?.image || '');

const resolveCardRecord = (card, fallbackIdx = 0) => {
  if (card && typeof card === 'object') return card;
  return HERO_CARDS[fallbackIdx % HERO_CARDS.length];
};

const TOP_VERNIER_TICKS = [4, 4, 7, 4, 7, 4, 7, 4, 4];
const SIDE_VERNIER_TICKS = [4, 4, 7, 4, 4, 7, 4, 4, 7, 4, 4];

// GLSL Liquid Horizon Shader (2D simplex noise + domain-warped FBM + fluid mouse warp + card accent)
const LIQUID_HORIZON_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const LIQUID_HORIZON_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec2 uMouse;
  uniform vec2 uMouseVel;
  uniform float uMouseSpeed;
  uniform float uPointerActive;
  uniform float uReveal;
  uniform vec3 uAccentColor;

  // Compact 2D Simplex-style noise
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(
      0.211324865405187,
      0.366025403784439,
      -0.577350269189626,
      0.024390243902439
    );
    vec2 i = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * snoise(p);
      p = rot * p * 2.03 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  float hashGrain(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 uv = vUv;
    float aspect = uResolution.x / max(1.0, uResolution.y);
    vec2 aspectUv = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
    vec2 aspectMouse = vec2((uMouse.x - 0.5) * aspect, uMouse.y - 0.5);

    // Direct mouse fluid warp & optical refraction ripple
    vec2 toMouse = aspectUv - aspectMouse;
    float dist = length(toMouse);
    vec2 dir = dist > 0.0001 ? toMouse / dist : vec2(0.0);
    float warpMask = exp(-dist * dist * 8.5) * uPointerActive;
    float speedClamped = min(uMouseSpeed, 0.09);
    float ripple = sin(dist * 26.0 - uTime * 3.2) * exp(-dist * 5.2) * speedClamped * 0.42 * uPointerActive;

    vec2 warpedUv = uv;
    warpedUv -= dir * (warpMask * 0.022 + ripple);
    warpedUv += vec2(uMouseVel.x, uMouseVel.y) * (warpMask * 1.15);

    // Domain-warped FBM aurora / atmospheric silk ribbons
    float t = uTime * 0.14;
    vec2 np = vec2(warpedUv.x * aspect * 0.92, warpedUv.y * 1.35);
    vec2 q = vec2(
      fbm(np + vec2(0.0, t * 0.8)),
      fbm(np + vec2(5.2, 1.3 - t * 0.65))
    );
    vec2 r = vec2(
      fbm(np + 0.72 * q + vec2(1.7, 9.2) + t * 0.42),
      fbm(np + 0.72 * q + vec2(8.3, 2.8) - t * 0.36)
    );
    float silk = fbm(np + 0.65 * r);
    float ribbon = smoothstep(-0.35, 0.65, silk + 0.35 * q.x);
    float fineWave = 0.5 + 0.5 * sin(warpedUv.y * 8.5 + silk * 3.4 - t * 1.1);

    // Light Mode palette: rich twilight slate-indigo top -> drifting mauve/peach -> warm #F6F4EF bottom
    vec3 lTopDeep = vec3(0.1686, 0.1961, 0.3216);    // #2B3252
    vec3 lTopSoft = vec3(0.2745, 0.2902, 0.4235);    // #464A6C
    vec3 lMauve   = vec3(0.7255, 0.6235, 0.6588);    // #B99FA8
    vec3 lPeach   = vec3(0.8980, 0.8118, 0.7608);    // #E5CFC2
    vec3 lPaper   = vec3(0.9647, 0.9569, 0.9373);    // #F6F4EF

    float lY = clamp(uv.y + (ribbon - 0.5) * 0.085, 0.0, 1.0);
    vec3 lightCol = mix(lPaper, lPeach, smoothstep(0.32, 0.49, lY));
    lightCol = mix(lightCol, lMauve, smoothstep(0.46, 0.63, lY));
    lightCol = mix(lightCol, lTopSoft, smoothstep(0.60, 0.76, lY));
    lightCol = mix(lightCol, lTopDeep, smoothstep(0.78, 1.0, lY));

    // Restrained drifting ribbon & card-synced accent in mid-horizon (0.28..0.68)
    float lMidBand = smoothstep(0.30, 0.46, uv.y) * (1.0 - smoothstep(0.60, 0.76, uv.y));
    vec3 lRibbonCol = mix(lMauve, lPeach, fineWave * 0.75 + 0.25);
    lightCol = mix(lightCol, lRibbonCol, lMidBand * (0.22 * ribbon));
    lightCol = mix(lightCol, mix(lightCol, uAccentColor, 0.75), lMidBand * 0.14 * (0.55 + 0.45 * ribbon));

    // Guarantee luminous archival warm white bottom envelope for crisp dark ink & bridge seam
    // Subtle lift on narrow portrait viewports keeps mobile headline & subcopy on clean paper
    float portraitLift = clamp((1.0 - aspect) * 0.14, 0.0, 0.09);
    float lBottomLock = 1.0 - smoothstep(0.14 + portraitLift, 0.36 + portraitLift, uv.y);
    lightCol = mix(lightCol, lPaper, lBottomLock);
    // Keep top 0..28% (uv.y >= 0.74) deep twilight for crisp white top nav & Verity Vision
    float lTopLock = smoothstep(0.73, 0.92, uv.y);
    lightCol = mix(lightCol, mix(lTopSoft, lTopDeep, smoothstep(0.78, 1.0, uv.y)), lTopLock * 0.72);

    // Soft specular light bloom following pointer (radius ~0.28)
    float bloom = smoothstep(0.28, 0.0, dist) * uPointerActive;
    bloom = bloom * bloom;
    lightCol += vec3(1.0, 0.96, 0.92) * bloom * 0.09 * smoothstep(0.24, 0.65, uv.y);

    // Blend cleanly from initial archival paper during intro before skyStart
    vec3 col = mix(lPaper, lightCol, uReveal);

    // Ultra-fine procedural film grain (~1.5%) to kill any 8-bit gradient banding
    float grain = (hashGrain(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * 0.028;
    col += grain;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

// GPU Instanced Magnetic Optical Field (~480 ultra-slender rounded micro-dashes)
const MAGNETIC_FIELD_VERT = /* glsl */ `
  attribute vec2 aBasePos;
  attribute float aSeed;

  varying vec2 vLocal;

  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec2 uMousePx;
  uniform float uPointerActive;

  varying float vAlpha;
  varying float vNormY;

  void main() {
    vLocal = uv;

    // Subtle slow ambient drift
    vec2 drift = vec2(
      sin(uTime * 0.28 + aSeed * 18.0) * 3.0,
      cos(uTime * 0.22 + aSeed * 23.0) * 2.5
    );
    vec2 centerPx = aBasePos * uResolution + drift;

    vec2 toMouse = centerPx - uMousePx;
    float dist = length(toMouse);

    // Smooth magnetic field radius (280px active, faint >300px)
    float influence = (1.0 - smoothstep(10.0, 285.0, dist)) * uPointerActive;

    // Tangential angle curving smoothly around cursor (or calm horizontal tilt at rest)
    float restAngle = (aSeed - 0.5) * 0.35 + sin(uTime * 0.2 + aSeed * 12.0) * 0.12;
    float tangentAngle = atan(toMouse.y, toMouse.x) + 1.5707963;
    float angle = mix(restAngle, tangentAngle, smoothstep(0.0, 0.85, influence));

    // Gentle radial wave displacement (max 10px — zero clumping)
    vec2 radialDir = dist > 0.001 ? toMouse / dist : vec2(0.0, 0.0);
    float wave = sin(influence * 3.14159265) * 10.0;
    centerPx += radialDir * wave;

    // Ultra-slender micro-dash: 4px length x 1.25px width (+ soft AA padding for rounded cap SDF)
    vec2 quadSize = vec2(6.5, 3.25);
    vec2 localOffset = (position.xy) * quadSize;
    float ca = cos(angle);
    float sa = sin(angle);
    vec2 rotated = vec2(
      localOffset.x * ca - localOffset.y * sa,
      localOffset.x * sa + localOffset.y * ca
    );
    vec2 finalPx = centerPx + rotated;
    vec2 ndc = (finalPx / max(vec2(1.0), uResolution)) * 2.0 - 1.0;

    vAlpha = mix(0.048 + fract(aSeed * 7.3) * 0.022, 0.42, influence);
    vNormY = clamp(finalPx.y / max(1.0, uResolution.y), 0.0, 1.0);

    gl_Position = vec4(ndc, 0.0, 1.0);
  }
`;

const MAGNETIC_FIELD_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vLocal;
  varying float vAlpha;
  varying float vNormY;

  uniform float uReveal;

  void main() {
    // Rounded-cap capsule SDF matching ~4px x 1.25px inside the 6.5px x 3.25px padded quad
    vec2 p = (vLocal - 0.5) * vec2(6.5, 3.25);
    float halfLen = 1.375;
    float radius = 0.625;
    vec2 q = vec2(max(abs(p.x) - halfLen, 0.0), p.y);
    float sdf = length(q) - radius;
    float mask = 1.0 - smoothstep(-0.22, 0.35, sdf);
    if (mask <= 0.01) discard;

    // White over twilight top, cool indigo-slate #3B4366 over lower paper & mid-horizon
    vec3 lightLowerInk = vec3(0.2314, 0.2627, 0.4000); // #3B4366
    vec3 whiteInk = vec3(1.0);
    vec3 dashColor = mix(lightLowerInk, whiteInk, smoothstep(0.60, 0.74, vNormY));

    gl_FragColor = vec4(dashColor, mask * vAlpha * uReveal);
  }
`;

const T = {
  buildStart: 0,
  buildEnd: 1.95,
  openStart: 2.0,
  openEnd: 3.25,
  skyStart: 2.35,
  reveal: 3.6,
  duration: 4.95,
};

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// Module-level image & deterministic card canvas cache so remounts reuse decoded assets cleanly
const IMAGE_CACHE = new Map();
const IMAGE_PROMISE_CACHE = new Map();
const CARD_CANVAS_CACHE = new Map();

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function normalizeAngleSigned(rad) {
  return (((rad + Math.PI) % TAU) + TAU) % TAU - Math.PI;
}

function easeOut3(x) {
  return 1 - Math.pow(1 - x, 3);
}

function easeInOut3(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function loadImage(url, timeoutMs = 20000) {
  if (IMAGE_CACHE.has(url)) {
    return Promise.resolve(IMAGE_CACHE.get(url));
  }
  if (IMAGE_PROMISE_CACHE.has(url)) {
    return IMAGE_PROMISE_CACHE.get(url);
  }

  const attemptLoad = (remainingRetries) =>
    new Promise((resolve) => {
      if (typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      const img = new Image();
      if (/^https?:\/\//i.test(url)) {
        img.crossOrigin = 'anonymous';
      }
      img.fetchPriority = 'high';
      img.decoding = 'async';
      let settled = false;

      const timerId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          if (remainingRetries > 0) {
            resolve(attemptLoad(remainingRetries - 1));
          } else {
            IMAGE_PROMISE_CACHE.delete(url);
            resolve(null);
          }
        }
      }, timeoutMs);

      img.onload = () => {
        window.clearTimeout(timerId);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          IMAGE_CACHE.set(url, img);
          if (!settled) {
            settled = true;
            resolve(img);
          }
        } else if (!settled) {
          settled = true;
          if (remainingRetries > 0) {
            resolve(attemptLoad(remainingRetries - 1));
          } else {
            IMAGE_PROMISE_CACHE.delete(url);
            resolve(null);
          }
        }
      };

      img.onerror = () => {
        window.clearTimeout(timerId);
        if (!settled) {
          settled = true;
          if (remainingRetries > 0) {
            window.setTimeout(() => resolve(attemptLoad(remainingRetries - 1)), 250);
          } else {
            IMAGE_PROMISE_CACHE.delete(url);
            resolve(null);
          }
        }
      };

      img.src = url;
    });

  const promise = attemptLoad(1);
  IMAGE_PROMISE_CACHE.set(url, promise);
  return promise;
}

if (typeof window !== 'undefined') {
  HERO_CARDS.forEach((card) => loadImage(card.image, 20000));
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function cardCanvas(img = null, targetCanvas = null, cardIndex = 0) {
  const w = 432;
  const h = 640;
  const canvas = targetCanvas || document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, w, h);

  ctx.save();
  drawRoundedRectPath(ctx, 2, 2, w - 4, h - 4, 28);
  ctx.clip();

  if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const sw = img.naturalWidth;
    const sh = img.naturalHeight;
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(img, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
  } else {
    // Deterministic fallback indexed strictly by cardIndex (zero Math.random)
    const hueShift = (cardIndex % 6) * 8;
    const fallback = ctx.createLinearGradient(0, 0, w, h);
    fallback.addColorStop(0, `hsl(${260 + hueShift}, 22%, 18%)`);
    fallback.addColorStop(0.55, `hsl(${335 + hueShift}, 34%, 31%)`);
    fallback.addColorStop(1, `hsl(${18 + hueShift}, 55%, 54%)`);
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle glossy top-edge specular sheen
  const sheen = ctx.createLinearGradient(0, 0, w * 0.7, h * 0.45);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.03)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  ctx.restore();

  drawRoundedRectPath(ctx, 2, 2, w - 4, h - 4, 28);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  return canvas;
}

function cardAngle(k, n) {
  return Math.PI / 2 - (k / n) * TAU;
}

function flightStart(k, n) {
  const symIdx = Math.min(k, n - k);
  return (symIdx / (n / 2)) * 1.05;
}

function flight(t, k, n) {
  const start = flightStart(k, n);
  return clamp01((t - start) / 0.9);
}

function countAt(t) {
  const p = clamp01((t - T.buildStart) / (T.buildEnd - T.buildStart));
  return Math.round(easeInOut3(p) * 100);
}

function odometer(pct) {
  const clamped = clamp(Math.round(pct), 0, 100);
  return {
    hundreds: Math.floor(clamped / 100),
    tens: Math.floor(clamped / 10),
    ones: clamped,
  };
}

function spinAt(t, slot = 0) {
  if (t <= T.openStart) return slot;
  return slot + (t - T.openStart) * 0.045;
}

function poseAt(t, arch, open) {
  const p = easeInOut3(clamp01((t - T.openStart) / (T.openEnd - T.openStart)));
  return {
    cy: lerp(arch.cy, open.cy, p),
    r: lerp(arch.r, open.r, p),
    tilt: lerp(arch.tilt, open.tilt, p),
    lean: lerp(arch.lean, open.lean, p),
    card: lerp(arch.card, open.card, p),
    pOpen: p,
  };
}

function RollingOdometer({ progress, visible, loadingLabel = 'SCANNING FEED' }) {
  const { hundreds, tens, ones } = odometer(progress);
  const onesDigits = useMemo(() => Array.from({ length: 101 }, (_, i) => i % 10), []);
  const tensDigits = useMemo(() => Array.from({ length: 11 }, (_, i) => i % 10), []);
  const hundredsDigits = [0, 1];

  return (
    <div
      aria-hidden={!visible}
      className={`hah-count pointer-events-none flex flex-col items-end transition-[transform,opacity] duration-500 ${
        visible ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0'
      }`}
    >
      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-zinc-500">
        {loadingLabel}
      </span>
      <div className="mt-1 flex items-baseline font-mono text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[34px]">
        {[
          { val: hundreds, strip: hundredsDigits },
          { val: tens, strip: tensDigits },
          { val: ones, strip: onesDigits },
        ].map((drum, idx) => (
          <span
            key={idx}
            className="relative inline-block h-[1.1em] w-[0.62em] overflow-hidden align-top"
          >
            <span
              style={{ transform: `translate3d(0, -${drum.val * 1.1}em, 0)` }}
              className="flex flex-col will-change-transform"
            >
              {drum.strip.map((digit, rowIdx) => (
                <span key={rowIdx} className="block h-[1.1em] leading-[1.1em]">
                  {digit}
                </span>
              ))}
            </span>
          </span>
        ))}
        <span className="ml-0.5 text-[0.68em] opacity-60">%</span>
      </div>
    </div>
  );
}

export default function HaloArchHero({
  name = 'Verity',
  nameSuffix = '',
  loadingLabel = 'Scanning feed',
  cards = HERO_CARDS,
  userSession = null,
  onSignOut = null,
  authUser = null,
  onOpenSignUp = null,
  onLogout = null,
  onOpenUpgrade = null,
  onAnalyzeScroll = null,
  onOpenCreatorsIndex = null,
  onOpenCampaigns = null,
  onOpenWatchlist = null,
  onOpenSavedHistory = null,
  toolFinderMode = false,
  onOpenToolFinder = null,
  onExitToolFinder = null,
  onQuickAudit = null,
  onScrollToReality = null,
  lightHeroContent = null,
  introActive = true,
}) {
  const rootRef = useRef(null);
  const canvasWrapRef = useRef(null);
  const navRef = useRef(null);
  const introHookRef = useRef(null);
  const introWordRefs = useRef([]);
  const introFloorShadowRef = useRef(null);
  const reticleBoxRef = useRef(null);
  const bracketsLockRef = useRef(null);
  const apertureLockRef = useRef(null);
  const opticalSweepRef = useRef(null);
  const clickScanSweepRef = useRef(null);
  const clickScanSheenRef = useRef(null);
  const readoutWrapRef = useRef(null);
  const readoutInnerRef = useRef(null);
  const readoutPctRef = useRef(null);
  const readoutStatusRef = useRef(null);
  const readoutFlagRef = useRef(null);
  const startRef = useRef(typeof performance !== 'undefined' ? performance.now() : 0);

  const [revealed, setRevealed] = useState(false);
  const [scrollCueVisible, setScrollCueVisible] = useState(false);
  const [backdropVisible, setBackdropVisible] = useState(false);
  const [scanPct, setScanPct] = useState(0);
  const [odometerVisible, setOdometerVisible] = useState(true);
  const [ready, setReady] = useState(false);
  const [heroUrl, setHeroUrl] = useState('');
  const [heroInputError, setHeroInputError] = useState(null);
  const [useCssFallback, setUseCssFallback] = useState(() => {
    if (typeof window === 'undefined') return true;
    const isMob = window.innerWidth < 768;
    const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    return isMob || reduced;
  });
  const tfFileInputRef = useRef(null);
  const [tfUploadedFileName, setTfUploadedFileName] = useState('');

  const introActiveRef = useRef(introActive);
  const toolFinderModeRef = useRef(toolFinderMode);
  toolFinderModeRef.current = toolFinderMode;
  const wasPausedRef = useRef(!introActive);
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== 'undefined' && Boolean(document.hidden)
  );
  useEffect(() => {
    const onVis = () => setTabHidden(Boolean(document.hidden));
    const onEsc = (e) => {
      if (e.key === 'Escape' && toolFinderModeRef.current) {
        onExitToolFinder?.();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('keydown', onEsc);
    };
  }, [onExitToolFinder]);
  if (wasPausedRef.current && introActive) {
    startRef.current = typeof performance !== 'undefined' ? performance.now() : 0;
  }
  wasPausedRef.current = !introActive;
  introActiveRef.current = introActive;

  // Three.js WebGL 40-Card Halo Arch Choreography + Drag-to-Spin Inertia (lazy-loaded on desktop only)
  useEffect(() => {
    const rootEl = rootRef.current;
    const container = canvasWrapRef.current;
    if (!rootEl || !container) return undefined;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;

    // Sprint S4: Skip Three.js completely on mobile (<768px) or reduced-motion; use pure-CSS fallback
    if (isMobileViewport || reducedMotion) {
      setUseCssFallback(true);
      setScanPct(100);
      setOdometerVisible(false);
      setBackdropVisible(true);
      setRevealed(true);
      setScrollCueVisible(true);
      return undefined;
    }

    setUseCssFallback(false);
    let innerCleanup = null;
    let effectCancelled = false;

    import('three').then((THREE) => {
      if (effectCancelled) return;
      innerCleanup = _initHaloArchWebGL(THREE);
    }).catch(() => {
      if (effectCancelled) return;
      setUseCssFallback(true);
      setScanPct(100);
      setOdometerVisible(false);
      setBackdropVisible(true);
      setRevealed(true);
      setScrollCueVisible(true);
    });

    return () => {
      effectCancelled = true;
      if (typeof innerCleanup === 'function') innerCleanup();
    };

    function _initHaloArchWebGL(THREE) {

    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setScanPct(100);
      setOdometerVisible(false);
      setBackdropVisible(true);
      setRevealed(true);
      setScrollCueVisible(true);
      return undefined;
    }

    // Cap DPR at 1.25 to cut atmospheric fragment fill-rate ~30% on Retina with zero visual loss
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    renderer.setPixelRatio(dpr);
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.replaceChildren();
    container.appendChild(renderer.domElement);

    const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // 1. Live Interactive GLSL Liquid-Horizon Shader Scene
    const bgScene = new THREE.Scene();
    const bgQuadGeo = new THREE.PlaneGeometry(2, 2);
    const PROMO_ACCENT_LIGHT = new THREE.Color('#DF8A66');
    const ORGANIC_ACCENT_LIGHT = new THREE.Color('#5E9E8C');
    const activeAccentColor = new THREE.Color('#DF8A66');
    const targetAccentColor = new THREE.Color('#DF8A66');

    const bgUniforms = {
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1280, 820) },
      uMouse: { value: new THREE.Vector2(0.5, 0.52) },
      uMouseVel: { value: new THREE.Vector2(0, 0) },
      uMouseSpeed: { value: 0 },
      uPointerActive: { value: 0 },
      uReveal: { value: reducedMotion ? 1.0 : 0.0 },
      uAccentColor: { value: activeAccentColor },
    };

    const bgMaterial = new THREE.ShaderMaterial({
      uniforms: bgUniforms,
      vertexShader: LIQUID_HORIZON_VERT,
      fragmentShader: LIQUID_HORIZON_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const bgQuad = new THREE.Mesh(bgQuadGeo, bgMaterial);
    bgQuad.frustumCulled = false;
    bgScene.add(bgQuad);

    // 2. Magnetic Optical Field (~480 ultra-slender rounded micro-dashes, over shader / behind 3D cards)
    const fieldScene = new THREE.Scene();
    const FIELD_COLS = 30;
    const FIELD_ROWS = 16;
    const FIELD_COUNT = FIELD_COLS * FIELD_ROWS; // 480 dashes
    const dashBaseGeo = new THREE.PlaneGeometry(1, 1);
    const fieldBasePos = new Float32Array(FIELD_COUNT * 2);
    const fieldSeeds = new Float32Array(FIELD_COUNT);
    const hash01 = (s) => {
      const x = Math.sin(s * 127.1 + 311.7) * 43758.5453123;
      return x - Math.floor(x);
    };
    for (let row = 0; row < FIELD_ROWS; row += 1) {
      for (let col = 0; col < FIELD_COLS; col += 1) {
        const idx = row * FIELD_COLS + col;
        const jx = (hash01(idx * 13 + 7) - 0.5) * 0.55;
        const jy = (hash01(idx * 29 + 11) - 0.5) * 0.55;
        fieldBasePos[idx * 2] = (col + 0.5 + jx) / FIELD_COLS;
        fieldBasePos[idx * 2 + 1] = (row + 0.5 + jy) / FIELD_ROWS;
        fieldSeeds[idx] = hash01(idx * 47 + 3);
      }
    }
    dashBaseGeo.setAttribute('aBasePos', new THREE.InstancedBufferAttribute(fieldBasePos, 2));
    dashBaseGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fieldSeeds, 1));

    const fieldUniforms = {
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1280, 820) },
      uMousePx: { value: new THREE.Vector2(640, 410) },
      uPointerActive: { value: 0 },
      uReveal: { value: reducedMotion ? 1.0 : 0.0 },
    };
    const fieldMaterial = new THREE.ShaderMaterial({
      uniforms: fieldUniforms,
      vertexShader: MAGNETIC_FIELD_VERT,
      fragmentShader: MAGNETIC_FIELD_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const fieldMesh = new THREE.InstancedMesh(dashBaseGeo, fieldMaterial, FIELD_COUNT);
    fieldMesh.frustumCulled = false;
    fieldScene.add(fieldMesh);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 2, 1, 40000);

    const ring = new THREE.Group();
    scene.add(ring);

    const n = cards.length;
    const geometry = new THREE.PlaneGeometry(1, 1);
    const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy?.() || 1);
    const textures = [];
    const mats = [];
    const meshes = [];
    const cardCanvases = [];

    for (let k = 0; k < n; k += 1) {
      const url = getCardUrl(cards[k]);
      const cacheKey = `${k}:${url}`;
      const cachedImg = IMAGE_CACHE.get(url) || null;
      let texCanvas = CARD_CANVAS_CACHE.get(cacheKey);
      if (!texCanvas) {
        texCanvas = cardCanvas(cachedImg, null, k);
        if (cachedImg) {
          CARD_CANVAS_CACHE.set(cacheKey, texCanvas);
        }
      }
      cardCanvases.push(texCanvas);

      const texture = new THREE.CanvasTexture(texCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = maxAniso;
      texture.needsUpdate = true;
      textures.push(texture);

      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      });
      mats.push(material);

      const m = new THREE.Mesh(geometry, material);
      m.rotation.order = 'ZXY';
      ring.add(m);
      meshes.push(m);
    }

    let disposed = false;
    cards.forEach((card, idx) => {
      const url = getCardUrl(card);
      const cacheKey = `${idx}:${url}`;
      if (CARD_CANVAS_CACHE.has(cacheKey)) return;
      loadImage(url, 20000).then((img) => {
        if (disposed || !img) return;
        cardCanvas(img, cardCanvases[idx], idx);
        CARD_CANVAS_CACHE.set(cacheKey, cardCanvases[idx]);
        textures[idx].needsUpdate = true;
      });
    });

    let W = 1280;
    let H = 820;
    let unit = 1;
    let arch = { cy: 0, r: 1, tilt: 0, lean: 20 * DEG, card: 149 };
    let open = { cy: 0, r: 1, tilt: 26 * DEG, lean: 30 * DEG, card: 262 };

    const tmpRingObj = new THREE.Object3D();
    const tmpCardObj = new THREE.Object3D();
    tmpRingObj.add(tmpCardObj);
    const tmpProjVec = new THREE.Vector3();
    const cornerTL = new THREE.Vector3(-0.5, 0.5, 0);
    const cornerTR = new THREE.Vector3(0.5, 0.5, 0);
    const cornerBL = new THREE.Vector3(-0.5, -0.5, 0);
    const cornerBR = new THREE.Vector3(0.5, -0.5, 0);
    const lensState = {
      init: false,
      cx: 640,
      cy: 220,
      w: 140,
      h: 240,
      deg: 0,
    };

    const projectLocalCorner = (localVec, matrixWorld) => {
      tmpProjVec.copy(localVec).applyMatrix4(matrixWorld).project(camera);
      return {
        x: (tmpProjVec.x + 1) * 0.5 * W,
        y: (1 - tmpProjVec.y) * 0.5 * H,
      };
    };

    const measure = () => {
      W = rootEl.clientWidth || 1280;
      H = rootEl.clientHeight || 820;
      const navH = navRef.current?.offsetHeight || 52;
      const barH = 24;
      const isCompact = W < 640;

      unit = Math.max(W / 1342, Math.min(W, H) / 700);
      const chArch = 119 * unit;
      const rArch = Math.min(278 * unit, W * 0.33);
      arch = {
        cy: H * 0.94,
        r: rArch,
        tilt: 0,
        lean: 20 * DEG,
        card: Math.min(chArch, rArch * 0.44),
      };

      // Compact micro-thumbnails (~14-16% of previous area) along a gentle, near-flat horizontal band (~90% less curvature)
      const availH = Math.max(360, H - navH - barH);
      const tiltOpen = 3 * DEG;
      const maxCardH = isCompact
        ? Math.min(48, availH * 0.08)
        : Math.min(68 * unit, availH * 0.11);
      const chOpen = Math.max(40, maxCardH);
      const cwOpen = (chOpen * 9) / 16;
      const rFlatOpen = isCompact ? Math.max(W * 4.5, 1800) : Math.max(W * 5.2, 6800);
      const bandTopY = navH + (isCompact ? 54 : 84) + chOpen * 0.5;
      open = {
        cy: bandTopY,
        r: rFlatOpen,
        tilt: tiltOpen,
        lean: 4 * DEG,
        card: chOpen,
        bandSpacing: cwOpen * 1.38,
      };

      const camZ = H / 2 / Math.tan(15 * DEG);
      renderer.setSize(W, H, false);
      bgUniforms.uResolution.value.set(W, H);
      fieldUniforms.uResolution.value.set(W, H);
      camera.aspect = W / Math.max(1, H);
      camera.position.set(0, 0, camZ);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      // Project the exact 4 local corners of the fully expanded center-peak card (theta = 0, scale = 1.04)
      const cardW = cwOpen * 1.04;
      const cardH = chOpen * 1.04;
      const focusZ = 0.72 * 28 * unit;
      const exactCorners = [
        new THREE.Vector3(-cardW / 2, cardH / 2, 0),
        new THREE.Vector3(cardW / 2, cardH / 2, 0),
        new THREE.Vector3(-cardW / 2, -cardH / 2, 0),
        new THREE.Vector3(cardW / 2, -cardH / 2, 0),
      ];
      tmpRingObj.position.set(0, H / 2 - open.cy, 0);
      tmpRingObj.rotation.set(-open.tilt, 0, 0);
      tmpCardObj.position.set(0, open.r, focusZ);
      tmpCardObj.rotation.set(open.lean, 0, 0);
      tmpCardObj.scale.set(1, 1, 1);
      tmpRingObj.updateMatrixWorld(true);

      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < exactCorners.length; i += 1) {
        tmpProjVec
          .copy(exactCorners[i])
          .applyMatrix4(tmpCardObj.matrixWorld)
          .project(camera);
        const sx = (tmpProjVec.x + 1) * 0.5 * W;
        const sy = (1 - tmpProjVec.y) * 0.5 * H;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }

      const margin = 7;
      const projectedW = maxX - minX;
      const projectedH = maxY - minY;
      const reticleW = Math.round(projectedW + margin * 2);
      const reticleH = Math.round(projectedH + margin * 2);
      const reticleLeft = Math.round(minX - margin);
      const reticleTop = Math.round(minY - margin);
      if (!lensState.init) {
        lensState.cx = reticleLeft + reticleW / 2;
        lensState.cy = reticleTop + reticleH / 2;
        lensState.w = reticleW;
        lensState.h = reticleH;
        lensState.deg = 0;
        if (reticleBoxRef.current) {
          reticleBoxRef.current.style.width = `${reticleW}px`;
          reticleBoxRef.current.style.height = `${reticleH}px`;
          reticleBoxRef.current.style.transform = `translate3d(${reticleLeft}px, ${reticleTop}px, 0) rotate(0deg)`;
        }
      }
      if (readoutWrapRef.current) {
        readoutWrapRef.current.style.top = `${Math.round(reticleTop + reticleH + 14)}px`;
      }
    };
    measure();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    resizeObserver?.observe(rootEl);

    let offscreenPaused = false;
    let tabHiddenPaused = typeof document !== 'undefined' && document.hidden;
    let rafId = null;
    const isPaused = () => offscreenPaused || tabHiddenPaused;
    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const maybeResumeLoop = () => {
      if (!disposed && !isPaused() && rafId === null) {
        lastFrameNow = performance.now();
        rafId = window.requestAnimationFrame(animate);
      }
    };
    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const isVisible = Boolean(entries[0]?.isIntersecting);
              if (!isVisible) {
                offscreenPaused = true;
                stopLoop();
              } else if (offscreenPaused) {
                offscreenPaused = false;
                maybeResumeLoop();
              }
            },
            { threshold: 0, rootMargin: '250px 0px 250px 0px' }
          )
        : null;
    intersectionObserver?.observe(rootEl);

    const onVisibilityChange = () => {
      tabHiddenPaused = Boolean(document.hidden);
      if (tabHiddenPaused) {
        stopLoop();
      } else {
        maybeResumeLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Drag-to-spin, smooth pointer parallax, & Three.js card raycasting
    const finePointer =
      typeof window !== 'undefined' &&
      !reducedMotion &&
      Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
    const raycaster = new THREE.Raycaster();
    const pointerNDC = new THREE.Vector2(99, 99);
    const clickNDC = new THREE.Vector2(0, 0);
    let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    let lastReticleW = -1;
    let lastReticleH = -1;
    let focusProgress = new Float32Array(n);
    let dispersalProgress = toolFinderModeRef.current ? 1 : 0;
    const cardDispersal = new Float32Array(n);
    cardDispersal.fill(dispersalProgress);

    let drag = 0;
    let dragVel = 0;
    let autoSpin = 0;
    let spinSpeedMult = 1;
    let isDragging = false;
    let downX = 0;
    let downY = 0;
    let dragTravel = 0;
    let downPointerOverCanvas = false;
    let lastPointerX = 0;
    let targetPx = 0;
    let targetPy = 0;
    let smoothPx = 0;
    let smoothPy = 0;
    let targetMouseU = 0.5;
    let targetMouseV = 0.52;
    let smoothMouseU = 0.5;
    let smoothMouseV = 0.52;
    let mouseVelX = 0;
    let mouseVelY = 0;
    let pointerActiveTarget = 0;
    let smoothPointerActive = 0;
    let shaderTime = 0;
    let shaderReveal = reducedMotion ? 1.0 : 0.0;
    let pointerOverCanvas = false;
    let hoveredIdx = null;
    let currentNearestCrownIdx = 0;
    let glideActive = false;
    let glideTargetIdx = null;
    let glideStartSpin = 0;
    let glideStartRel = 0;
    let glideElapsed = 0;
    const GLIDE_DURATION = 0.7;
    let scanHoldTimer = 0;
    let scanReadoutTimer = null;
    let scanLockingActive = false;
    let suppressHoverUntilMove = false;
    let suppressOriginX = 0;
    let suppressOriginY = 0;
    let scanAnims = [];
    let lastFrameNow = performance.now();

    const getCardRelAngle = (idx) =>
      normalizeAngleSigned(cardAngle(idx, n) - (autoSpin + drag) - Math.PI / 2);

    const isCardCentered = (idx) =>
      idx === currentNearestCrownIdx || Math.abs(getCardRelAngle(idx)) < 0.04;

    const updateCursorForHover = (idx) => {
      if (isDragging && dragTravel >= 6) {
        renderer.domElement.style.cursor = 'grabbing';
      } else if (idx !== null && !isCardCentered(idx)) {
        renderer.domElement.style.cursor = 'pointer';
      } else {
        renderer.domElement.style.cursor = 'grab';
      }
    };

    const cancelClickScan = (restoreIdx = null) => {
      if (scanReadoutTimer !== null) {
        window.clearTimeout(scanReadoutTimer);
        scanReadoutTimer = null;
      }
      if (scanAnims.length > 0) {
        scanAnims.forEach((anim) => {
          try {
            anim.cancel();
          } catch {
            // Ignore already-finished animations
          }
        });
        scanAnims = [];
      }
      if (clickScanSweepRef.current) {
        clickScanSweepRef.current.style.opacity = '0';
        clickScanSweepRef.current.style.transform = 'translate3d(0, -34px, 0)';
      }
      if (clickScanSheenRef.current) {
        clickScanSheenRef.current.style.opacity = '0';
      }
      if (scanLockingActive) {
        scanLockingActive = false;
        if (readoutInnerRef.current) {
          readoutInnerRef.current.classList.remove('hah-scanning-shimmer');
        }
        const target = restoreIdx !== null ? restoreIdx : lastXrayCardIdx;
        if (target >= 0) {
          updateReadoutDom(target, false);
        }
      }
    };

    const cancelClickGlide = () => {
      glideActive = false;
      glideTargetIdx = null;
      scanHoldTimer = 0;
    };

    const showScanningReadout = () => {
      if (readoutPctRef.current) {
        readoutPctRef.current.textContent = 'Scanning frame…';
        readoutPctRef.current.className =
          'font-inter text-[12.5px] font-medium tracking-[0.005em] text-zinc-700';
      }
      if (readoutStatusRef.current) {
        readoutStatusRef.current.textContent = '';
        readoutStatusRef.current.className = 'hidden';
      }
      if (readoutFlagRef.current) {
        readoutFlagRef.current.textContent = '';
        readoutFlagRef.current.className = 'hidden';
      }
      if (readoutInnerRef.current) {
        const sep = readoutInnerRef.current.querySelector('[data-readout-sep]');
        if (sep) sep.classList.add('hidden');
        readoutInnerRef.current.classList.add('hah-scanning-shimmer');
      }
    };

    const triggerClickScanAnimation = (cardIdx) => {
      cancelClickScan();
      const idx = cardIdx % n;
      const activeCard = resolveCardRecord(cards[idx], idx);
      if (!activeCard) return;
      lastXrayCardIdx = idx;

      if (reducedMotion) {
        updateReadoutDom(idx, false);
        return;
      }

      const isOrganic = activeCard.tone === 'organic';

      // 1. Autofocus Lock Snap (240ms)
      if (bracketsLockRef.current?.animate) {
        scanAnims.push(
          bracketsLockRef.current.animate(
            [
              { transform: 'scale(1.045)', opacity: 0.78 },
              { transform: 'scale(1)', opacity: 1 },
            ],
            { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          )
        );
      }
      if (apertureLockRef.current?.animate) {
        scanAnims.push(
          apertureLockRef.current.animate(
            [
              { transform: 'scale(1.18)', opacity: 0.48 },
              { transform: 'scale(1)', opacity: 0.95, offset: 0.58 },
              { transform: 'scale(1)', opacity: 0.55 },
            ],
            { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          )
        );
      }

      // 2. Refined Optical Glass Sweep (750ms, Top -> Bottom, clipped inside rounded card frame)
      const sweepEl = clickScanSweepRef.current;
      const sheenEl = clickScanSheenRef.current;
      if (sweepEl?.animate) {
        const tint = isOrganic
          ? 'rgba(16, 185, 129, 0.16)'
          : 'rgba(217, 119, 6, 0.16)';
        sweepEl.style.background = `linear-gradient(to bottom, rgba(255,255,255,0) 0%, ${tint} 100%)`;
        const frameH = sweepEl.parentElement?.clientHeight || 220;
        scanAnims.push(
          sweepEl.animate(
            [
              { transform: 'translate3d(0, -34px, 0)', opacity: 0 },
              { transform: `translate3d(0, ${Math.round(frameH * 0.08)}px, 0)`, opacity: 1, offset: 0.12 },
              { transform: `translate3d(0, ${Math.round(frameH * 0.86)}px, 0)`, opacity: 1, offset: 0.86 },
              { transform: `translate3d(0, ${Math.round(frameH + 6)}px, 0)`, opacity: 0 },
            ],
            { duration: 750, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' }
          )
        );
      }
      if (sheenEl?.animate) {
        scanAnims.push(
          sheenEl.animate(
            [
              { opacity: 0 },
              { opacity: 0.12, offset: 0.32 },
              { opacity: 0.06, offset: 0.72 },
              { opacity: 0 },
            ],
            { duration: 750, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' }
          )
        );
      }

      // 3. Verdict Readout Lock-In (~350ms shimmer -> crisp Newsreader + Inter verdict reveal)
      scanLockingActive = true;
      showScanningReadout();
      scanReadoutTimer = window.setTimeout(() => {
        scanReadoutTimer = null;
        scanLockingActive = false;
        if (readoutInnerRef.current) {
          readoutInnerRef.current.classList.remove('hah-scanning-shimmer');
        }
        updateReadoutDom(cardIdx, true);
      }, 350);
    };

    const onPointerDown = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isDragging = true;
      downX = e.clientX;
      downY = e.clientY;
      dragTravel = 0;
      downPointerOverCanvas =
        e.target === renderer.domElement || e.target === canvasWrapRef.current;
      lastPointerX = e.clientX;
      dragVel = 0;
      if (renderer.domElement.setPointerCapture) {
        try {
          renderer.domElement.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events
        }
      }
    };

    const onPointerMove = (e) => {
      if (isDragging) {
        const dxTotal = e.clientX - downX;
        const dyTotal = e.clientY - downY;
        dragTravel = Math.max(dragTravel, Math.hypot(dxTotal, dyTotal));
        const dx = e.clientX - lastPointerX;
        lastPointerX = e.clientX;
        if (dragTravel >= 6) {
          if (glideActive || scanHoldTimer > 0) cancelClickGlide();
          if (scanLockingActive) cancelClickScan();
          // 1:1 natural drag: dragging right (+dx) increases spin -> moves top cards right (+tx)
          const delta = dx * 0.0022;
          drag += delta;
          dragVel = delta * 0.92;
          updateCursorForHover(hoveredIdx);
        }
      }

      if (!finePointer || e.pointerType === 'touch') return;
      const topOffset = -window.scrollY;
      const insideHero =
        e.clientX >= 0 &&
        e.clientX <= W &&
        e.clientY >= topOffset &&
        e.clientY <= topOffset + H;
      if (insideHero) {
        const localY = e.clientY - topOffset;
        const normX = clamp(e.clientX / Math.max(1, W), 0, 1);
        const normY = clamp(1 - localY / Math.max(1, H), 0, 1);
        targetMouseU = normX;
        targetMouseV = normY;
        pointerActiveTarget = 1;
        targetPx = clamp(normX * 2 - 1, -1, 1);
        targetPy = clamp((localY / Math.max(1, H)) * 2 - 1, -1, 1);
        pointerNDC.set(
          normX * 2 - 1,
          normY * 2 - 1
        );
        pointerOverCanvas =
          e.target === renderer.domElement || e.target === canvasWrapRef.current;
        if (suppressHoverUntilMove && !glideActive && Math.hypot(e.clientX - suppressOriginX, e.clientY - suppressOriginY) > 6) {
          suppressHoverUntilMove = false;
        }
      } else {
        targetPx = 0;
        targetPy = 0;
        pointerActiveTarget = 0;
        pointerOverCanvas = false;
        hoveredIdx = null;
        updateCursorForHover(null);
      }
    };

    const onPointerUp = (e) => {
      if (!isDragging) return;
      const wasClick =
        downPointerOverCanvas &&
        dragTravel < 6 &&
        Math.hypot(e.clientX - downX, e.clientY - downY) < 6;
      isDragging = false;
      dragTravel = 0;
      if (renderer.domElement.releasePointerCapture) {
        try {
          renderer.domElement.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }

      if (wasClick) {
        const currentT = reducedMotion
          ? T.duration
          : Math.max(0, (performance.now() - startRef.current) / 1000);
        if (currentT >= T.openStart + 0.15) {
          const topOffset = -window.scrollY;
          const normX = clamp(e.clientX / Math.max(1, W), 0, 1);
          const normY = clamp(1 - (e.clientY - topOffset) / Math.max(1, H), 0, 1);
          clickNDC.set(normX * 2 - 1, normY * 2 - 1);
          raycaster.setFromCamera(clickNDC, camera);
          const hits = raycaster.intersectObjects(meshes, false);
          const clickedIdx = hits.length > 0 ? meshes.indexOf(hits[0].object) : -1;

          if (clickedIdx >= 0) {
            const relAngle = getCardRelAngle(clickedIdx);
            // Ignore clicks on the already-centered peak card
            if (Math.abs(relAngle) >= 0.04 && clickedIdx !== currentNearestCrownIdx) {
              cancelClickScan();
              dragVel = 0;
              if (reducedMotion) {
                drag += relAngle;
                currentNearestCrownIdx = clickedIdx;
                hoveredIdx = null;
                triggerClickScanAnimation(clickedIdx);
              } else {
                glideActive = true;
                glideTargetIdx = clickedIdx;
                glideStartSpin = autoSpin + drag;
                glideStartRel = relAngle;
                glideElapsed = 0;
                scanHoldTimer = 0;
                hoveredIdx = null;
                suppressHoverUntilMove = true;
                suppressOriginX = e.clientX;
                suppressOriginY = e.clientY;
              }
            }
          }
        }
      }

      updateCursorForHover(hoveredIdx);
    };

    const onHeroPointerLeave = () => {
      targetPx = 0;
      targetPy = 0;
      pointerActiveTarget = 0;
      pointerOverCanvas = false;
      hoveredIdx = null;
      updateCursorForHover(null);
    };

    const onWheel = (e) => {
      if (e.ctrlKey || e.target?.tagName === 'INPUT') return;
      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      // Leave native vertical page scrolling untouched when vertical intent dominates
      if (absX < 0.5 || absY >= absX) return;

      e.preventDefault();
      if (glideActive || scanHoldTimer > 0) cancelClickGlide();
      if (scanLockingActive) cancelClickScan();
      const rawDeltaX =
        e.deltaMode === 1
          ? e.deltaX * 16
          : e.deltaMode === 2
            ? e.deltaX * window.innerWidth
            : e.deltaX;
      // 1:1 natural macOS trackpad/horizontal scroll: swiping right (deltaX < 0) moves top cards right (+spin)
      const clampedX = clamp(rawDeltaX, -140, 140);
      const delta = -clampedX * 0.0018;
      drag += delta;
      dragVel = delta * 0.85;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    rootEl.addEventListener('wheel', onWheel, { passive: false });
    rootEl.addEventListener('pointerleave', onHeroPointerLeave, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });

    startRef.current = performance.now();

    let lastPct = -1;
    let lastXrayCardIdx = -1;
    let didFadeOdo = reducedMotion;
    let didSky = reducedMotion;
    let didReveal = reducedMotion;
    let didCue = reducedMotion;
    let warmupFramesLeft = reducedMotion ? 0 : 2;
    let isWarm = reducedMotion;

    const updateReadoutDom = (cardIdx, animateSwap = true) => {
      const idx = cardIdx % n;
      const activeCard = resolveCardRecord(cards[idx], idx);
      if (!activeCard) return;
      const isOrganic = activeCard.tone === 'organic';

      if (readoutPctRef.current) {
        readoutPctRef.current.textContent = `${activeCard.pct}%`;
        readoutPctRef.current.className =
          'font-serif text-[17px] font-normal leading-none tabular-nums text-[#111318]';
      }
      if (readoutStatusRef.current) {
        readoutStatusRef.current.textContent = activeCard.status;
        readoutStatusRef.current.className = isOrganic
          ? 'font-inter text-[12.5px] font-medium text-emerald-700'
          : 'font-inter text-[12.5px] font-medium text-amber-700';
      }
      if (readoutFlagRef.current) {
        readoutFlagRef.current.textContent = activeCard.finding;
        readoutFlagRef.current.className =
          'font-inter text-[12.5px] font-normal text-zinc-700';
      }
      if (readoutInnerRef.current) {
        const sep = readoutInnerRef.current.querySelector('[data-readout-sep]');
        if (sep) sep.classList.remove('hidden');
      }
      if (animateSwap && !reducedMotion) {
        if (readoutInnerRef.current?.animate) {
          readoutInnerRef.current.animate(
            [
              { opacity: 0.48, transform: 'translate3d(0, 2px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        // Tactile 260ms mechanical autofocus lock on aperture ring + corner brackets
        if (apertureLockRef.current?.animate) {
          apertureLockRef.current.animate(
            [
              { transform: 'scale(1.16)', opacity: 0.45 },
              { transform: 'scale(1.0)', opacity: 0.85, offset: 0.62 },
              { transform: 'scale(1.0)', opacity: 0.55 },
            ],
            { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        if (bracketsLockRef.current?.animate) {
          bracketsLockRef.current.animate(
            [
              { transform: 'scale(1.042)', opacity: 0.8 },
              { transform: 'scale(1)', opacity: 1 },
            ],
            { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        // Single calm 1px optical specular light sweep when a new card locks in
        if (opticalSweepRef.current?.animate) {
          opticalSweepRef.current.animate(
            [
              { transform: 'translate3d(0, -10%, 0)', opacity: 0 },
              { transform: 'translate3d(0, 12%, 0)', opacity: 0.24, offset: 0.18 },
              { transform: 'translate3d(0, 88%, 0)', opacity: 0.22, offset: 0.82 },
              { transform: 'translate3d(0, 108%, 0)', opacity: 0 },
            ],
            { duration: 640, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
      }
    };

    updateReadoutDom(0, false);

    const cardOpacity = new Float32Array(n).fill(1);

    try {
      renderer.compile(scene, camera);
    } catch {
      // Safe fallback if WebGL compile is unsupported
    }

    if (reducedMotion) {
      setReady(true);
      setScanPct(100);
      setOdometerVisible(false);
      setBackdropVisible(true);
      setRevealed(true);
      setScrollCueVisible(true);
    } else {
      setReady(false);
      setScanPct(0);
      setOdometerVisible(true);
      setBackdropVisible(false);
      setRevealed(false);
      setScrollCueVisible(false);
    }

    const animate = (now) => {
      if (disposed || isPaused()) {
        rafId = null;
        return;
      }
      rafId = window.requestAnimationFrame(animate);

      const dt = Math.min(0.05, Math.max(0, (now - lastFrameNow) / 1000));
      lastFrameNow = now;

      if (!isWarm) {
        renderer.render(scene, camera);
        warmupFramesLeft -= 1;
        if (warmupFramesLeft <= 0) {
          isWarm = true;
          lastFrameNow = performance.now();
          startRef.current = lastFrameNow;
          setReady(true);
        }
        return;
      }

      if (!reducedMotion && !introActiveRef.current) {
        startRef.current = now;
      }

      const t = reducedMotion
        ? T.duration
        : Math.max(0, (now - startRef.current) / 1000);

      // Word-by-word zoom-out intro hook + grounded floor shadow (pure DOM ref mutation — zero setState)
      const hookEl = introHookRef.current;
      const floorEl = introFloorShadowRef.current;
      if (hookEl) {
        const exitStart = (T.openStart - 0.28) + 0.65; // +0.65s delayed exit (~2.37s)
        const exitDur = 0.30;
        const exitEnd = exitStart + exitDur; // ~2.67s
        if (reducedMotion || t >= exitEnd) {
          if (hookEl.style.visibility !== 'hidden') {
            hookEl.style.visibility = 'hidden';
            hookEl.style.opacity = '0';
          }
          if (floorEl && floorEl.style.visibility !== 'hidden') {
            floorEl.style.visibility = 'hidden';
            floorEl.style.opacity = '0';
          }
        } else {
          const driftP = easeOut3(clamp01(t / exitStart));
          const exitP = t > exitStart ? easeOut3(clamp01((t - exitStart) / exitDur)) : 0;
          const containerScale = lerp(lerp(1.06, 0.96, driftP), 0.84, exitP);
          const containerOpacity = 1 - exitP;
          const containerTy = -8 * exitP;

          if (containerOpacity <= 0.001) {
            hookEl.style.visibility = 'hidden';
            hookEl.style.opacity = '0';
            if (floorEl) {
              floorEl.style.visibility = 'hidden';
              floorEl.style.opacity = '0';
            }
          } else {
            hookEl.style.visibility = 'visible';
            hookEl.style.opacity = containerOpacity.toFixed(3);
            hookEl.style.transform = `translate3d(0, ${containerTy.toFixed(2)}px, 0) scale(${containerScale.toFixed(4)})`;

            // Stagger each of the 4 words cleanly (~0.14s apart starting at 0.05s)
            for (let wi = 0; wi < 4; wi += 1) {
              const wEl = introWordRefs.current[wi];
              if (!wEl) continue;
              const wStart = 0.05 + wi * 0.14;
              const wP = easeOut3(clamp01((t - wStart) / 0.48));
              const wScale = lerp(1.52, 1.0, wP);
              const wTy = lerp(-10, 0, wP);
              wEl.style.opacity = wP.toFixed(3);
              wEl.style.transform = `translate3d(0, ${wTy.toFixed(2)}px, 0) scale(${wScale.toFixed(4)})`;
            }

            // Grounded elliptical floor shadow tightening beneath the floating text
            if (floorEl) {
              const shadowIn = easeOut3(clamp01((t - 0.05) / 0.85));
              const shadowScaleX = lerp(1.18, 0.96, shadowIn);
              const shadowOpacity = shadowIn * 0.85 * containerOpacity;
              floorEl.style.visibility = shadowOpacity <= 0.001 ? 'hidden' : 'visible';
              floorEl.style.opacity = shadowOpacity.toFixed(3);
              floorEl.style.transform = `translate3d(0, 0, 0) scaleX(${shadowScaleX.toFixed(4)})`;
            }
          }
        }
      }

      const nextPct = countAt(t);
      if (nextPct !== lastPct) {
        lastPct = nextPct;
        setScanPct(nextPct);
      }

      if (!didFadeOdo && t >= 1.98) {
        didFadeOdo = true;
        setOdometerVisible(false);
      }
      if (!didSky && t >= T.skyStart) {
        didSky = true;
        setBackdropVisible(true);
      }
      if (!didReveal && t >= T.reveal) {
        didReveal = true;
        measure();
        setRevealed(true);
      }
      if (!didCue && t >= T.reveal) {
        didCue = true;
        setScrollCueVisible(true);
      }

      if (!isDragging) {
        drag += dragVel;
        dragVel *= 0.94;
      }

      const curScrollY = window.scrollY;
      const scrollVel = Math.abs(curScrollY - lastScrollY);
      lastScrollY = curScrollY;
      const fastScrolling = scrollVel > 2;

      // Smooth pointer parallax + spring-damped Liquid Horizon shader uniforms
      const revealTarget = t >= T.skyStart || reducedMotion ? 1.0 : 0.0;
      shaderReveal += (revealTarget - shaderReveal) * (reducedMotion ? 1 : Math.min(1, dt * 2.8));

      if (!reducedMotion) {
        shaderTime += dt;
      }
      if (finePointer && !fastScrolling) {
        smoothPx += (targetPx - smoothPx) * 0.06;
        smoothPy += (targetPy - smoothPy) * 0.06;
        const prevU = smoothMouseU;
        const prevV = smoothMouseV;
        smoothMouseU += (targetMouseU - smoothMouseU) * 0.07;
        smoothMouseV += (targetMouseV - smoothMouseV) * 0.07;
        const instVx = smoothMouseU - prevU;
        const instVy = smoothMouseV - prevV;
        mouseVelX += (instVx - mouseVelX) * 0.22;
        mouseVelY += (instVy - mouseVelY) * 0.22;
        smoothPointerActive += (pointerActiveTarget - smoothPointerActive) * 0.06;
      } else if (!finePointer) {
        mouseVelX *= 0.85;
        mouseVelY *= 0.85;
        smoothPointerActive *= 0.9;
      }

      // Smoothly lerp active card ambient tint (~1.2s ease) directly from activeCard
      const accentIdx = (lastXrayCardIdx >= 0 ? lastXrayCardIdx : 0) % n;
      const activeCardRecord = resolveCardRecord(cards[accentIdx], accentIdx);
      const isOrganicTint = activeCardRecord?.tone === 'organic';
      targetAccentColor.copy(isOrganicTint ? ORGANIC_ACCENT_LIGHT : PROMO_ACCENT_LIGHT);
      activeAccentColor.lerp(targetAccentColor, reducedMotion ? 1 : Math.min(1, dt * 2.4));

      const tfTarget = toolFinderModeRef.current ? 1 : 0;
      const tfRate = reducedMotion ? 1 : Math.min(1, dt * (tfTarget > dispersalProgress ? 4.2 : 3.6));
      dispersalProgress += (tfTarget - dispersalProgress) * tfRate;
      if (Math.abs(tfTarget - dispersalProgress) < 0.004) dispersalProgress = tfTarget;
      const bgFade = 1 - dispersalProgress;

      bgUniforms.uTime.value = shaderTime;
      bgUniforms.uMouse.value.set(smoothMouseU, smoothMouseV);
      bgUniforms.uMouseVel.value.set(mouseVelX, mouseVelY);
      bgUniforms.uMouseSpeed.value = Math.hypot(mouseVelX, mouseVelY);
      bgUniforms.uPointerActive.value = smoothPointerActive * bgFade;
      bgUniforms.uReveal.value = shaderReveal * bgFade;

      fieldUniforms.uTime.value = shaderTime;
      fieldUniforms.uMousePx.value.set(smoothMouseU * W, smoothMouseV * H);
      fieldUniforms.uPointerActive.value = smoothPointerActive * bgFade;
      fieldUniforms.uReveal.value = shaderReveal * bgFade;

      // Three.js raycaster card inspection after arch open starts (paused during fast vertical scroll)
      if (finePointer && !fastScrolling && pointerOverCanvas && !isDragging && !glideActive && !suppressHoverUntilMove && t >= T.openStart) {
        raycaster.setFromCamera(pointerNDC, camera);
        const hits = raycaster.intersectObjects(meshes, false);
        const nextHover = hits.length > 0 ? meshes.indexOf(hits[0].object) : -1;
        const resolvedHover = nextHover >= 0 ? nextHover : null;
        if (resolvedHover !== hoveredIdx) {
          hoveredIdx = resolvedHover;
          updateCursorForHover(hoveredIdx);
        }
      } else if (hoveredIdx !== null && (!pointerOverCanvas || isDragging)) {
        hoveredIdx = null;
        updateCursorForHover(null);
      }

      const targetSpeedMult = glideActive || scanHoldTimer > 0 ? 0 : hoveredIdx !== null ? 0.25 : 1;
      spinSpeedMult += (targetSpeedMult - spinSpeedMult) * (glideActive || scanHoldTimer > 0 ? 0.35 : 0.08);
      if (glideActive && glideTargetIdx !== null) {
        glideElapsed += dt;
        const p = clamp01(glideElapsed / GLIDE_DURATION);
        const e = easeOut3(p);
        drag = glideStartSpin + glideStartRel * e - autoSpin;
        const remainingDelta = getCardRelAngle(glideTargetIdx);
        if (p >= 1 || Math.abs(remainingDelta) < 0.015) {
          drag += remainingDelta;
          dragVel = 0;
          const arrivedIdx = glideTargetIdx;
          glideActive = false;
          glideTargetIdx = null;
          scanHoldTimer = 1.05;
          currentNearestCrownIdx = arrivedIdx;
          hoveredIdx = null;
          updateCursorForHover(null);
          triggerClickScanAnimation(arrivedIdx);
        }
      } else if (scanHoldTimer > 0) {
        scanHoldTimer = Math.max(0, scanHoldTimer - dt);
      } else if (!reducedMotion && t > T.openStart) {
        autoSpin += dt * 0.105 * spinSpeedMult;
      }

      const pose = poseAt(t, arch, open);
      ring.position.set(0, H / 2 - pose.cy, 0);
      ring.rotation.x = -pose.tilt + smoothPy * (1.5 * DEG);
      ring.rotation.y = smoothPx * (2.5 * DEG);
      ring.updateMatrixWorld(true);
      const spin = autoSpin + drag;
      const ch = pose.card;
      const cw = (ch * 9) / 16;
      const fromY = -H / 2 - ch * 0.6 - (H / 2 - pose.cy);

      // First place all visible cards and sync world matrices
      for (let k = 0; k < n; k += 1) {
        const m = meshes[k];
        const p = flight(t, k, n);
        m.visible = p > 0;
        if (!m.visible) continue;
        const a = cardAngle(k, n) - spin;
        const e = easeOut3(p);
        const archTx = arch.r * Math.cos(a);
        const archTy = arch.r * Math.sin(a);
        const archRz = a - Math.PI / 2;

        // Near-flat horizontal micro-card band (~90% reduced curvature, seamless wrap-around spin)
        const signedAngle = normalizeAngleSigned(a - Math.PI / 2);
        const bandSpacing = open.bandSpacing || cw * 1.38;
        const bandTx = -signedAngle * (n / TAU) * bandSpacing;
        const bandTy = -(bandTx * bandTx) / (2 * open.r);
        const bandRz = -Math.atan(bandTx / open.r);

        const tx = lerp(archTx, bandTx, pose.pOpen);
        const ty = lerp(archTy, bandTy, pose.pOpen);
        const targetRz = lerp(archRz, bandRz, pose.pOpen);

        const isHovered = !glideActive && k === hoveredIdx;
        const isGlideTarget = glideActive && k === glideTargetIdx;
        const targetZ =
          isHovered || isGlideTarget
            ? 1
            : k === lastXrayCardIdx && hoveredIdx === null && t >= T.openStart + 0.15
              ? 0.72
              : 0;
        focusProgress[k] += (targetZ - focusProgress[k]) * 0.14;
        const zLift = focusProgress[k] * 14 * unit;

        const dDelay = (k / Math.max(1, n)) * 0.25;
        const dRaw = clamp01((dispersalProgress - dDelay * 0.5) / (1 - dDelay * 0.5));
        const dE = easeOut3(dRaw);
        cardDispersal[k] = dE;

        // Clean in-place optical fade-out (cards stay in their exact band — zero bottom pile-up)
        m.position.set(lerp(0, tx, e), lerp(fromY, ty, e), zLift);
        m.rotation.z = lerp(0, targetRz, e);
        m.rotation.x = lerp(0.2, pose.lean, e);
        if (dE >= 0.995) {
          m.visible = false;
        }
      }

      ring.updateMatrixWorld(true);

      // Zero-lag active card sync: project each visible upper-arch card's 3D world center to NDC
      let nearestCrownIdx = 0;
      let minAbsNdcX = Number.POSITIVE_INFINITY;
      for (let k = 0; k < n; k += 1) {
        const m = meshes[k];
        if (!m.visible) continue;
        m.getWorldPosition(tmpProjVec).project(camera);
        if (tmpProjVec.y <= 0) continue;
        const absX = Math.abs(tmpProjVec.x);
        if (absX < minAbsNdcX) {
          minAbsNdcX = absX;
          nearestCrownIdx = k;
        }
      }

      if (nearestCrownIdx !== currentNearestCrownIdx) {
        currentNearestCrownIdx = nearestCrownIdx;
        if (hoveredIdx !== null) {
          updateCursorForHover(hoveredIdx);
        }
      }

      const activeCardIdx =
        glideActive && glideTargetIdx !== null
          ? glideTargetIdx
          : hoveredIdx !== null
            ? hoveredIdx
            : nearestCrownIdx;
      if (activeCardIdx !== lastXrayCardIdx && !scanLockingActive) {
        lastXrayCardIdx = activeCardIdx;
        updateReadoutDom(activeCardIdx, didReveal && !glideActive);
      }

      // Active-card depth focus: +Z & 1.04x scale (opacity 1), muting surrounding cards to 0.78
      for (let k = 0; k < n; k += 1) {
        const m = meshes[k];
        if (!m.visible) continue;
        const p = flight(t, k, n);
        const e = easeOut3(p);
        const isHovered = !glideActive && k === hoveredIdx;
        const isCenterFocus =
          k === activeCardIdx && (glideActive || hoveredIdx === null) && t >= T.openStart + 0.15;
        const focusScale = isHovered
          ? 1 + focusProgress[k] * 0.06
          : isCenterFocus
            ? 1.04
            : 1;
        const dFadeMult = 1 - cardDispersal[k];
        const dScaleMult = lerp(1, 0.88, cardDispersal[k]);
        const s = lerp(0.55, 1, e) * focusScale * dScaleMult;
        m.scale.set(cw * s, ch * s, 1);

        const targetOp =
          t >= T.openStart + 0.25 && !isHovered && !isCenterFocus ? 0.78 : 1;
        cardOpacity[k] += (targetOp - cardOpacity[k]) * 0.14;
        mats[k].opacity = Math.min(1, p * 5) * cardOpacity[k] * dFadeMult;
      }

      // Single-card optical lens projection: follow the exact 4 corners of the single active peak card
      const activeMesh = meshes[activeCardIdx];
      if (activeMesh && activeMesh.visible && reticleBoxRef.current) {
        const tl = projectLocalCorner(cornerTL, activeMesh.matrixWorld);
        const tr = projectLocalCorner(cornerTR, activeMesh.matrixWorld);
        const bl = projectLocalCorner(cornerBL, activeMesh.matrixWorld);
        const br = projectLocalCorner(cornerBR, activeMesh.matrixWorld);

        const targetCx = (tl.x + tr.x + bl.x + br.x) * 0.25;
        const targetCy = (tl.y + tr.y + bl.y + br.y) * 0.25;
        const cardW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
        const cardH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
        const margin = 7;
        const targetW = cardW + margin * 2;
        const targetH = cardH + margin * 2;
        const rawDeg = Math.atan2(tr.y - tl.y, tr.x - tl.x) * (180 / Math.PI);
        const targetDeg = clamp(rawDeg, -14, 14);

        const damp = !lensState.init || t < T.openEnd ? 1 : 0.26;
        lensState.cx += (targetCx - lensState.cx) * damp;
        lensState.cy += (targetCy - lensState.cy) * damp;
        lensState.w += (targetW - lensState.w) * damp;
        lensState.h += (targetH - lensState.h) * damp;
        lensState.deg += (targetDeg - lensState.deg) * damp;
        lensState.init = true;

        const left = lensState.cx - lensState.w * 0.5;
        const top = lensState.cy - lensState.h * 0.5;
        // Only mutate width/height when changed by >= 0.5px to prevent per-frame layout invalidation
        if (Math.abs(lensState.w - lastReticleW) >= 0.5) {
          lastReticleW = lensState.w;
          reticleBoxRef.current.style.width = `${lensState.w.toFixed(1)}px`;
        }
        if (Math.abs(lensState.h - lastReticleH) >= 0.5) {
          lastReticleH = lensState.h;
          reticleBoxRef.current.style.height = `${lensState.h.toFixed(1)}px`;
        }
        reticleBoxRef.current.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) rotate(${lensState.deg.toFixed(2)}deg)`;
      }

      const lensAlpha = toolFinderModeRef.current ? 0 : 1;
      if (reticleBoxRef.current) {
        reticleBoxRef.current.style.opacity = String(lensAlpha);
      }
      if (readoutWrapRef.current) {
        readoutWrapRef.current.style.opacity = String(lensAlpha);
      }

      renderer.clear();
      if (!toolFinderModeRef.current && dispersalProgress < 0.995) {
        renderer.render(bgScene, orthoCamera);
        renderer.render(fieldScene, orthoCamera);
      }
      renderer.render(scene, camera);
    };

    if (!isPaused()) {
      rafId = window.requestAnimationFrame(animate);
    }

    return () => {
      disposed = true;
      cancelClickScan();
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      rootEl.removeEventListener('wheel', onWheel);
      rootEl.removeEventListener('pointerleave', onHeroPointerLeave);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      geometry.dispose();
      bgQuadGeo.dispose();
      bgMaterial.dispose();
      dashBaseGeo.dispose();
      fieldMaterial.dispose();
      mats.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      renderer.dispose();
    };
    }
  }, [cards]);

  const handleHeroSubmit = (e) => {
    e.preventDefault();
    const trimmed = heroUrl.trim();
    if (!trimmed) {
      setHeroInputError('Paste a YouTube, Instagram, Reddit, or X URL.');
      return;
    }
    const detection = detectPlatformFromUrl(trimmed);
    if (detection.status === 'unsupported') {
      setHeroInputError('Unsupported link. Paste a YouTube, Instagram, Reddit, or X URL.');
      return;
    }
    setHeroInputError(null);
    onQuickAudit?.(trimmed);
  };

  const handleBrandClick = () => {
    if (toolFinderMode && onExitToolFinder) {
      onExitToolFinder();
      if (window.scrollY > 40) {
        smoothScrollTo(0, { offset: 0 });
      }
      return;
    }
    if (window.scrollY > 40) {
      smoothScrollTo(0, { offset: 0 });
      return;
    }
    if (
      window.location.pathname === '/' &&
      !window.location.search &&
      !window.location.hash
    ) {
      window.location.reload();
    } else {
      window.location.assign('/');
    }
  };

  const rootStyle = {
    '--color-background': '#F5F3EE',
    '--color-foreground': '#111318',
  };

  return (
    <section
      ref={rootRef}
      data-ready={ready ? 'true' : 'false'}
      aria-label="Verity Halo Arch Hero"
      style={{
        ...rootStyle,
        backgroundColor: toolFinderMode ? 'transparent' : 'var(--color-background)',
        color: toolFinderMode ? '#F4F4F5' : 'var(--color-foreground)',
      }}
      className={`hah-root relative w-full overflow-hidden transition-[background-color,color] duration-700 ease-out ${
        toolFinderMode
          ? 'h-[100svh] min-h-[660px]'
          : 'min-h-[680px] sm:h-[100svh] sm:min-h-[700px]'
      }`}
    >
      {/* Full-Bleed WebGL Liquid Horizon Shader + Magnetic Optical Field + 3D Halo Arch (permanently locked at inset: 0) */}
      <div
        style={{ inset: 0, width: '100%', height: '100%', borderRadius: 0 }}
        className="hah-scene absolute inset-0 h-full w-full overflow-hidden rounded-none"
      >
        {/* Interactive Three.js WebGL Layer on desktop, or lightweight pure-CSS fallback on mobile/reduced-motion */}
        {useCssFallback && (
          <div
            aria-hidden="true"
            className={`absolute inset-0 z-10 h-full w-full ${
              toolFinderMode ? 'hah-css-fallback-dark' : 'hah-css-fallback'
            }`}
          />
        )}
        <div
          ref={canvasWrapRef}
          className={`hah-canvas absolute inset-0 z-10 h-full w-full cursor-grab touch-pan-y active:cursor-grabbing ${
            useCssFallback ? 'hidden' : ''
          }`}
        />
      </div>

      {/* Bespoke Leica / Zeiss Precision Optical Lens Overlay (pointer-events: none, zero neon) */}
      {/* Verity Vision scanner lens / reticle overlay removed per Light Mode redesign */}

      {/* Word-by-Word Zoom-Out Intro Hook Text + Grounded Floor Shadow (pure DOM-ref animated) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 z-10 flex flex-col items-center px-6"
        style={{ top: 'clamp(14%, 19svh, 23%)' }}
      >
        <div
          ref={introHookRef}
          className="flex flex-col items-center"
          style={{
            opacity: 0,
            visibility: 'hidden',
            willChange: 'transform, opacity',
            transform: 'translate3d(0, 0px, 0) scale(1.06)',
          }}
        >
          <p className="max-w-4xl select-none text-center font-serif text-[clamp(28px,4.4vw,60px)] font-normal leading-[1.08] tracking-[-0.03em] text-[#111318]">
            {['Done', 'hoarding', 'tech', 'hype?'].map((word, idx) => (
              <span
                key={word}
                ref={(el) => {
                  introWordRefs.current[idx] = el;
                }}
                className="inline-block will-change-transform mx-[0.14em]"
                style={{
                  opacity: 0,
                  transform: 'translate3d(0, -10px, 0) scale(1.52)',
                }}
              >
                {word}
              </span>
            ))}
          </p>
          {/* Soft elliptical floor shadow cast straight down onto the archival paper */}
          <div
            ref={introFloorShadowRef}
            className="pointer-events-none mt-4 h-[20px] w-[78%] rounded-full sm:mt-5"
            style={{
              opacity: 0,
              visibility: 'hidden',
              willChange: 'transform, opacity',
              filter: 'blur(7px)',
              background:
                'radial-gradient(ellipse at center, rgba(17, 19, 24, 0.24) 0%, rgba(17, 19, 24, 0.10) 45%, rgba(17, 19, 24, 0) 76%)',
              transform: 'translate3d(0, 0, 0) scaleX(1.18)',
            }}
          />
        </div>
      </div>

      {/* Editorial Foreground Overlay Floating Cleanly Over the Studio Gallery Canvas */}
      <div className="hah-ui pointer-events-none relative z-30 mx-auto flex h-full w-full flex-col justify-between">
        {/* Top Nav Row (Symmetric grid-cols-[1fr_auto_1fr] centering over twilight sky) */}
        <div
          ref={navRef}
          className="relative px-4 pt-3.5 sm:px-8 sm:pt-4"
        >
          <div className="relative flex min-h-[44px] w-full items-center justify-between gap-2 sm:gap-4 md:grid md:grid-cols-[1fr_auto_1fr]">
            {/* Left: Consistent Serif Wordmark (white over twilight top sky, dark during initial paper build) */}
            <div className="pointer-events-auto relative z-30 flex shrink-0 items-center md:justify-self-start">
              <button
                type="button"
                onClick={handleBrandClick}
                aria-label="Verity Home"
                style={{
                  transition: 'color 0.7s ease',
                  color: toolFinderMode || backdropVisible ? '#FFFFFF' : 'var(--color-foreground)',
                }}
                className="hah-mark cursor-pointer select-none whitespace-nowrap font-serif text-[22px] font-normal leading-none tracking-[-0.025em] sm:text-[26px]"
              >
                {name}
                {nameSuffix ? <span className="opacity-50">{nameSuffix}</span> : null}
                <span>.</span>
              </button>
            </div>

            {/* Center Quiet Low-Profile Glass Nav Capsule (Symmetric Grid Centered) */}
            <div className="pointer-events-none hidden md:block md:justify-self-center">
              <nav
                aria-label="Primary navigation"
                className={`hah-nav flex items-center gap-0.5 whitespace-nowrap rounded-full p-1 text-[13px] font-medium tracking-[-0.01em] backdrop-blur-md transition-all duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  toolFinderMode
                    ? 'border border-white/[0.06] bg-[#18191D]/85'
                    : 'bg-white/[0.10] shadow-[0_2px_12px_rgba(0,0,0,0.08),0_0_0_1px_rgba(255,255,255,0.12)]'
                } ${
                  revealed
                    ? 'pointer-events-auto translate-y-0 opacity-100'
                    : 'pointer-events-none translate-y-[18px] opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenCreatorsIndex?.('all')}
                  className={`cursor-pointer rounded-full px-3.5 py-1.5 transition-colors duration-150 ${
                    toolFinderMode
                      ? 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                      : 'text-white/85 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  Verity Index
                </button>
                {onOpenToolFinder && (
                  <button
                    type="button"
                    onClick={onOpenToolFinder}
                    aria-pressed={toolFinderMode}
                    className={`flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 transition-all duration-150 active:scale-[0.985] ${
                      toolFinderMode
                        ? 'bg-white/[0.12] text-white'
                        : 'text-white/95 hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {toolFinderMode ? (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                      />
                    ) : null}
                    <span>Tool Finder</span>
                  </button>
                )}
              </nav>
            </div>

            {/* Right Slot: Rolling 000% -> 100% Odometer OR Mobile Actions + Account Controls */}
            <div className="relative z-30 flex shrink-0 items-center justify-end md:justify-self-end">
              {odometerVisible && (
                <div className="absolute right-0 top-1">
                  <RollingOdometer
                    progress={scanPct}
                    visible={odometerVisible}
                    loadingLabel={loadingLabel}
                  />
                </div>
              )}

              <div
                className={`pointer-events-auto flex items-center gap-1.5 transition-[transform,opacity] duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none sm:gap-2.5 ${
                  revealed
                    ? 'translate-y-0 opacity-100'
                    : 'pointer-events-none translate-y-[18px] opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100'
                }`}
              >
                {/* Mobile quick Tool Finder + Top 500 Index (white over twilight top sky) */}
                {onOpenToolFinder && (
                  <button
                    type="button"
                    onClick={onOpenToolFinder}
                    aria-label={toolFinderMode ? 'Tools — Exit Tool Finder' : 'Tools — Tool Finder'}
                    aria-pressed={toolFinderMode}
                    className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-all duration-150 active:scale-[0.985] md:hidden ${
                      toolFinderMode
                        ? 'border border-white/[0.07] bg-white/[0.12] text-white'
                        : 'bg-white/[0.12] text-white/95 backdrop-blur-md hover:bg-white/[0.18]'
                    }`}
                  >
                    {toolFinderMode ? (
                      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    ) : (
                      <Compass className="h-[12px] w-[12px] shrink-0" strokeWidth={1.85} aria-hidden="true" />
                    )}
                    <span>Tools</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenCreatorsIndex?.('all')}
                  className="inline-flex h-10 shrink-0 items-center px-1.5 font-inter text-[12px] font-medium text-white/85 transition-colors hover:text-white sm:h-9 sm:px-2 md:hidden"
                >
                  Index
                </button>

                <AccountControls
                  userSession={userSession}
                  onSignOut={onSignOut}
                  authUser={authUser}
                  onOpenSignUp={onOpenSignUp}
                  onLogout={onLogout}
                  onOpenUpgrade={onOpenUpgrade}
                  onOpenCampaigns={onOpenCampaigns}
                  onOpenWatchlist={onOpenWatchlist}
                  onOpenSavedHistory={onOpenSavedHistory}
                  darkMode={toolFinderMode}
                />
              </div>
            </div>
          </div>
        </div>

        {toolFinderMode ? (
          /* Full-Width Widescreen Tool Finder Engineering Console (1380px landscape grid) */
          <div className="pointer-events-auto mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-[1380px] flex-1 flex-col justify-between px-6 md:px-10 lg:px-14">
            {/* Upper Landscape Stage: Full-Width Panoramic Signal Pipeline */}
            <div className="flex w-full flex-1 items-center py-6">
              <SignalSieveVisual paused={tabHidden} />
            </div>

            {/* Expanding 1px Structural Hairline Divider */}
            <div
              aria-hidden="true"
              className="tf-divider-expand h-px w-full bg-gradient-to-r from-transparent via-white/[0.12] to-transparent"
            />

            {/* Lower Landscape Stage: 12-Column Split Command Deck */}
            <div className="grid w-full grid-cols-1 items-center gap-8 pb-10 pt-8 lg:grid-cols-12 lg:gap-12">
              {/* Left Column: Editorial Display Headline */}
              <div className="tf-deck-left text-left lg:col-span-5">
                <h1 className="font-serif text-[40px] font-normal leading-[1.04] tracking-[-0.03em] lg:text-[50px]">
                  <span className="block text-zinc-400">Skip the comment.</span>
                  <span className="block text-white">
                    Unlock the <em className="italic">tool.</em>
                  </span>
                </h1>
              </div>

              {/* Right Column: Wide Machined Command Bar + Telemetry Footer */}
              <div className="tf-deck-right flex w-full flex-col gap-3 lg:col-span-7">
                <form onSubmit={handleHeroSubmit} className="w-full">
                  <div className="flex h-[54px] w-full items-center gap-2 rounded-full border border-white/[0.06] bg-[#1B1C20] p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.45)] transition-all duration-200 hover:bg-[#1F2025] focus-within:border-white/[0.12] focus-within:bg-[#212228] md:h-[58px]">
                    <input
                      type="url"
                      name="hero_audit_url"
                      autoComplete="off"
                      spellCheck={false}
                      value={heroUrl}
                      onChange={(e) => {
                        setHeroUrl(e.target.value);
                        if (heroInputError) setHeroInputError(null);
                      }}
                      placeholder="Paste a 'Comment LINK' tech reel, YouTube Short, X post, or Reddit thread..."
                      aria-label="Paste a 'Comment LINK' tech reel, YouTube Short, X post, or Reddit thread"
                      className="min-w-0 flex-1 bg-transparent pl-5 pr-2 font-sans text-[14.5px] text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus-visible:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-white px-5 text-[13.5px] font-medium text-[#0B0C0F] transition-all duration-150 hover:bg-zinc-200 active:scale-[0.985]"
                    >
                      <span>Extract Tool</span>
                      <ArrowRight className="h-[14px] w-[14px]" aria-hidden="true" />
                    </button>
                  </div>
                  {heroInputError && (
                    <p role="alert" className="mt-2 text-xs font-medium text-rose-400">
                      {heroInputError}
                    </p>
                  )}
                </form>

                {/* Upload File Fallback (dark slate) + High-contrast ESC exit hint */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-1 font-mono text-[11px] tracking-[0.04em] text-zinc-300">
                  <div className="flex items-center gap-2">
                    <input
                      ref={tfFileInputRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm,audio/mpeg,image/jpeg,image/png,image/webp"
                      aria-label="Upload local video or image for Tool Finder"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setTfUploadedFileName(file.name);
                        setHeroInputError(null);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => tfFileInputRef.current?.click()}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.06] px-3.5 py-2 text-[11.5px] font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/[0.12] hover:text-white sm:min-h-0 sm:py-1.5"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{tfUploadedFileName ? tfUploadedFileName : 'Upload File'}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onExitToolFinder?.()}
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-zinc-300 transition-colors hover:text-white sm:min-h-0"
                  >
                    <kbd className="rounded-[4px] border border-white/[0.18] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                      ESC
                    </kbd>
                    <span>to exit</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : lightHeroContent ? (
          /* Light Mode Relocated Audit Block Centered Inside the Halo Arch Opening */
          <div
            className={`pointer-events-none flex flex-1 flex-col items-center justify-end px-4 pb-[68px] pt-[228px] transition-[transform,opacity] duration-[480ms] delay-[100ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none sm:px-6 sm:pb-[104px] sm:pt-[232px] lg:pb-[128px] ${
              revealed
                ? 'translate-y-0 opacity-100'
                : 'translate-y-[18px] opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100'
            }`}
          >
            <div className="pointer-events-auto relative z-20 mx-auto w-full max-w-[820px]">
              {lightHeroContent}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
