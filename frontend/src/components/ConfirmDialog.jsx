import React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';

/**
 * @param {object} props
 * @param {string} props.title
 * @param {React.ReactNode} props.message
 * @param {string} [props.confirmLabel]
 * @param {boolean} [props.busy]
 * @param {() => void} props.onConfirm
 * @param {() => void} props.onClose
 */
export function ConfirmDialog({ title, message, confirmLabel = 'Delete', busy = false, onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      eyebrow="Please confirm"
      size="sm"
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Keep it
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
            {busy ? 'Removing...' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-message">{message}</div>
    </Modal>
  );
}

export default ConfirmDialog;
