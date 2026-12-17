import React from 'react';

/**
 * @param {object} props
 * @param {string} props.label
 * @param {string} props.htmlFor - id of the control inside.
 * @param {string} [props.hint]
 * @param {string} [props.error]
 * @param {boolean} [props.optional]
 */
export function Field({ label, htmlFor, hint, error, optional = false, className = '', children }) {
  return (
    <div className={`field ${error ? 'has-error' : ''} ${className}`.trim()}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {optional && <span className="field-optional">Optional</span>}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={`${htmlFor}-error`} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint" id={`${htmlFor}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Build aria attributes linking a control to its Field hint/error text. */
export function fieldAria(id, error, hint) {
  return {
    id,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
  };
}

export default Field;
