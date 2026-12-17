import React from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react';

export function Spinner({ size = 16, label = 'Loading' }) {
  return <Loader2 size={size} className="spin" role="img" aria-label={label} />;
}

/** Card-shaped loading placeholder with a quiet shimmer. */
export function LoadingBlock({ label = 'Loading...', rows = 3, className = '' }) {
  return (
    <div className={`loading-block ${className}`.trim()} role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, index) => (
        <span key={index} className="skeleton-line" style={{ width: `${88 - index * 14}%` }} aria-hidden="true" />
      ))}
    </div>
  );
}

/** Calm error panel with an optional retry action. */
export function ErrorBlock({ message = 'Something went wrong.', onRetry, retryLabel = 'Try again', className = '' }) {
  return (
    <div className={`error-block ${className}`.trim()} role="alert">
      <span className="error-block-icon" aria-hidden="true">
        <AlertTriangle size={20} />
      </span>
      <div className="error-block-text">
        <p className="error-block-title">We couldn&apos;t load this</p>
        <p className="error-block-message">{message}</p>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          {retryLabel}
        </button>
      )}
    </div>
  );
}

/** Friendly empty state with an icon tile, copy and an optional action. */
export function EmptyState({ icon: Icon = Inbox, title, children, action, tone = 'paper', compact = false }) {
  return (
    <div className={`empty-state ${compact ? 'empty-state-compact' : ''}`.trim()}>
      <span className={`empty-icon tile-${tone}`} aria-hidden="true">
        <Icon size={22} />
      </span>
      <h3 className="empty-title">{title}</h3>
      {children && <div className="empty-copy">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

/** Small inline alert for form-level errors. */
export function FormAlert({ children }) {
  if (!children) return null;
  return (
    <div className="form-alert" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export default EmptyState;
