import React, { useCallback, useRef } from 'react';

/**
 * Shared editorial card container with a top-edge specular hairline
 * and zero-rerender cursor-tracking radial spotlight for Light and Dark Modes.
 */
export default function SpotlightSurface({
  as: Component = 'section',
  children,
  className = '',
  contentClassName = '',
  radius = 420,
  innerRef = null,
  ...rest
}) {
  const surfaceRef = useRef(null);

  const setRefs = useCallback(
    (node) => {
      surfaceRef.current = node;
      if (typeof innerRef === 'function') {
        innerRef(node);
      } else if (innerRef && typeof innerRef === 'object') {
        innerRef.current = node;
      }
    },
    [innerRef]
  );

  const handleMouseMove = (event) => {
    const el = surfaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mouse-x', `${event.clientX - rect.left}px`);
    el.style.setProperty('--mouse-y', `${event.clientY - rect.top}px`);
  };

  return (
    <Component
      ref={setRefs}
      onMouseMove={handleMouseMove}
      className={`group/surface relative overflow-hidden border border-black/[0.08] bg-white/95 shadow-[0_1px_2px_rgba(17,19,24,0.03),0_10px_28px_-14px_rgba(17,19,24,0.06)] before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:z-20 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-400/35 before:to-transparent ${className}`}
      {...rest}
    >
      {/* Light Mode cursor spotlight */}
      <div
        aria-hidden="true"
        style={{
          background: `radial-gradient(${radius}px circle at var(--mouse-x, -300px) var(--mouse-y, -300px), rgba(0,0,0,0.025), transparent 65%)`,
        }}
        className="pointer-events-none absolute inset-0 z-0 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover/surface:opacity-100"
      />

      <div className={`relative z-10 h-full ${contentClassName}`}>{children}</div>
    </Component>
  );
}
