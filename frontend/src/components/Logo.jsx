import React from 'react';
import { Flame } from 'lucide-react';

/**
 * @param {'light'|'dark'} variant - 'light' = cream text for dusk surfaces, 'dark' = espresso text for paper surfaces.
 * @param {boolean} compact - show only the flame tile.
 */
export function Logo({ variant = 'light', compact = false, className = '' }) {
  return (
    <span className={`logo logo-${variant} ${compact ? 'logo-compact' : ''} ${className}`.trim()}>
      <span className="logo-mark" aria-hidden="true">
        <Flame size={18} strokeWidth={1.8} fill="currentColor" />
      </span>
      {!compact && (
        <span className="logo-word">
          Kindling<span className="logo-dot">.</span>
        </span>
      )}
    </span>
  );
}

export default Logo;
