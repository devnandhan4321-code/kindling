import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Flame,
  Loader2,
  MessageSquarePlus,
  MessagesSquare,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { coachApi } from '../lib/api.js';
import { COACH_PROMPTS, MAX_MESSAGE_LENGTH } from '../lib/constants.js';
import { formatClock, pluralize, relativeTime } from '../lib/format.js';
import { RichText } from '../lib/markdown.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { EmptyState, ErrorBlock, LoadingBlock } from '../components/States.jsx';

/* -------------------------------------------------------------------------------------------
 * Presentational pieces
 * ----------------------------------------------------------------------------------------- */

function MessageBubble({ message, pending = false }) {
  const isUser = message.role === 'user';
  const meta = message.metadata || {};
  const isAi = meta.source === 'ai';

  return (
    <div className={`msg ${isUser ? 'msg-user' : 'msg-assistant'} ${pending ? 'is-pending' : ''}`}>
      {!isUser && (
        <span className="msg-avatar" aria-hidden="true">
          <Flame size={15} fill="currentColor" />
        </span>
      )}
      <div className="msg-body">
        <div className="msg-bubble">
          {isUser ? (
            <p className="msg-text">{message.content}</p>
          ) : (
            <RichText text={message.content} className="msg-rich" />
          )}
        </div>
        <div className="msg-meta">
          {isUser ? (
            <span className="msg-author">You</span>
          ) : (
            <span className={`msg-source ${isAi ? 'is-ai' : ''}`}>
              {isAi ? <Sparkles size={12} aria-hidden="true" /> : <Cpu size={12} aria-hidden="true" />}
              {isAi ? meta.provider || 'AI' : 'Local coach'}
            </span>
          )}
          <span className="msg-time">{pending ? 'Sending...' : formatClock(message.created_at)}</span>
        </div>
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="msg msg-assistant msg-typing" role="status" aria-live="polite">
      <span className="msg-avatar" aria-hidden="true">
        <Flame size={15} fill="currentColor" />
      </span>
      <div className="msg-body">
        <div className="msg-bubble msg-typing-bubble">
          <span className="typing-dot" aria-hidden="true" />
          <span className="typing-dot" aria-hidden="true" />
          <span className="typing-dot" aria-hidden="true" />
        </div>
        <div className="msg-meta">
          <span className="msg-author">Coach is thinking...</span>
        </div>
      </div>
    </div>
  );
}

function WelcomePanel({ onPrompt, disabled }) {
  return (
    <div className="coach-welcome">
      <span className="coach-welcome-mark" aria-hidden="true">
        <Sparkles size={22} />
      </span>
      <p className="eyebrow">Study coach</p>
      <h2 className="coach-welcome-title">What should we work through?</h2>
      <p className="coach-welcome-copy">
        I can see your logged sessions, subjects, deadlines, notes and papers. Ask for a plan, a suggestion,
        or help getting started.
      </p>
      <div className="coach-prompts" role="group" aria-label="Suggested prompts">
        {COACH_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="prompt-chip"
            onClick={() => onPrompt(prompt)}
            disabled={disabled}
          >
            {prompt}
          </button>
        ))}
      </div>
      <p className="coach-welcome-foot">
        Replies are saved to your threads and based on your logged sessions and library.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------
 * Page
 * ----------------------------------------------------------------------------------------- */

export default function CoachPage() {
  const { push } = useToast();

  const [status, setStatus] = useState(null);
  const [conversations, setConversations] = useState(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [activeId, setActiveId] = useState(null);
  const [active, setActive] = useState(null);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [conversationError, setConversationError] = useState('');
  const [activeReload, setActiveReload] = useState(0);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingUser, setPendingUser] = useState(null); // { content }

  const [threadToDelete, setThreadToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const hydratedIdRef = useRef(null);
  const bodyRef = useRef(null);
  const inputRef = useRef(null);

  /* --- Provider status (never leaks keys) ---------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;
    coachApi
      .status()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch(() => {
        /* Status is only a badge; chat still works through the local coach. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* --- Thread list -------------------------------------------------------------------------- */
  const loadConversations = useCallback(async ({ autoSelect = false } = {}) => {
    setListLoading(true);
    setListError('');
    try {
      const data = await coachApi.conversations();
      const list = Array.isArray(data) ? data : [];
      setConversations(list);
      if (autoSelect && list.length > 0) {
        setActiveId((current) => (current === null ? list[0].id : current));
      }
    } catch (err) {
      setListError(err.message || 'Could not load your conversations.');
      setConversations((current) => current ?? []);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConversations({ autoSelect: true });
  }, [loadConversations]);

  /* --- Active thread detail ----------------------------------------------------------------- */
  useEffect(() => {
    if (!activeId) {
      setActive(null);
      setConversationError('');
      setLoadingConversation(false);
      return undefined;
    }
    if (hydratedIdRef.current === activeId) {
      setLoadingConversation(false);
      return undefined;
    }

    let cancelled = false;
    setActive(null);
    setConversationError('');
    setLoadingConversation(true);
    coachApi
      .conversation(activeId)
      .then((data) => {
        if (cancelled) return;
        hydratedIdRef.current = data.id;
        setActive(data);
      })
      .catch((err) => {
        if (!cancelled) setConversationError(err.message || 'Could not open that conversation.');
      })
      .finally(() => {
        if (!cancelled) setLoadingConversation(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, activeReload]);

  const messages = active?.messages || [];
  const showThread = Boolean(active) || Boolean(pendingUser);

  /* --- Keep the newest message in view ------------------------------------------------------ */
  useEffect(() => {
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages.length, active?.id, pendingUser, loadingConversation]);

  /* --- Actions ------------------------------------------------------------------------------ */
  function selectConversation(id) {
    if (sending || id === activeId) return;
    hydratedIdRef.current = null;
    setActiveId(id);
  }

  function startNewConversation() {
    if (sending) return;
    hydratedIdRef.current = null;
    setActiveId(null);
    setActive(null);
    setConversationError('');
    setInput('');
    window.setTimeout(() => inputRef.current?.focus(), 40);
  }

  function retryActive() {
    hydratedIdRef.current = null;
    setActiveReload((value) => value + 1);
  }

  async function refreshList() {
    try {
      const list = await coachApi.conversations();
      setConversations(Array.isArray(list) ? list : []);
    } catch {
      /* The thread itself is still correct; the sidebar will catch up next time. */
    }
  }

  async function sendMessage(preset) {
    const fromInput = preset === undefined;
    const content = (fromInput ? input : preset).trim();
    if (!content || sending) return;
    if (content.length > MAX_MESSAGE_LENGTH) {
      push(`Keep messages to ${MAX_MESSAGE_LENGTH} characters or fewer.`, 'error');
      return;
    }

    setSending(true);
    if (fromInput) setInput('');
    setPendingUser({ content });

    let conversationId = activeId;
    try {
      if (!conversationId) {
        const created = await coachApi.createConversation('');
        conversationId = created.id;
        hydratedIdRef.current = conversationId;
        setActive({ ...created, messages: [] });
        setActiveId(conversationId);
      }

      const result = await coachApi.sendMessage(conversationId, content);
      hydratedIdRef.current = conversationId;
      setActive((current) => {
        const base = current && current.id === conversationId ? current : { ...result.conversation, messages: [] };
        const existing = base.messages || [];
        const seen = new Set(existing.map((message) => message.id));
        const additions = [result.user_message, result.assistant_message].filter(
          (message) => message && !seen.has(message.id),
        );
        return { ...base, ...result.conversation, messages: [...existing, ...additions] };
      });
      setPendingUser(null);
      await refreshList();
    } catch (err) {
      setPendingUser(null);
      if (fromInput) setInput(content);
      push(err.message || 'The coach could not reply right now. Please try again.', 'error');
      refreshList();
    } finally {
      setSending(false);
    }
  }

  async function confirmDeleteThread() {
    if (!threadToDelete || deleting) return;
    setDeleting(true);
    const target = threadToDelete;
    try {
      await coachApi.removeConversation(target.id);
      setConversations((current) => (current || []).filter((item) => item.id !== target.id));
      if (activeId === target.id) {
        hydratedIdRef.current = null;
        setActiveId(null);
        setActive(null);
        setConversationError('');
      }
      push('Conversation deleted.', 'success');
      setThreadToDelete(null);
    } catch (err) {
      push(err.message || 'Could not delete that conversation.', 'error');
      setThreadToDelete(null);
      refreshList();
    } finally {
      setDeleting(false);
    }
  }

  function handleComposerSubmit(event) {
    event.preventDefault();
    sendMessage();
  }

  function handleComposerKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }

  /* --- Render ------------------------------------------------------------------------------- */
  const isAi = Boolean(status?.configured);
  const list = conversations || [];

  return (
    <div className="page-wrap coach-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Study coach</p>
          <h1>Coach</h1>
          <p className="page-sub">
            Chat about your study week. Replies use your logged sessions, deadlines, subjects and library.
          </p>
        </div>
        <div className="page-head-actions">
          <span
            className={`coach-status coach-status-lg ${isAi ? 'is-ai' : ''}`}
            title={status?.detail || 'Using the built-in local coach.'}
          >
            {isAi ? <Sparkles size={14} aria-hidden="true" /> : <Cpu size={14} aria-hidden="true" />}
            {isAi ? status.label : 'Local coach'}
          </span>
        </div>
      </header>

      <div className="coach-layout">
        {/* --- Conversation sidebar ---------------------------------------------------------- */}
        <aside className="coach-sidebar card" aria-label="Conversations">
          <header className="coach-sidebar-head">
            <div>
              <p className="eyebrow">Threads</p>
              <h2 className="coach-sidebar-title">Your conversations</h2>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={startNewConversation}
              disabled={sending}
              aria-label="Start a new conversation"
            >
              <MessageSquarePlus size={15} aria-hidden="true" /> New chat
            </button>
          </header>

          {listLoading && conversations === null ? (
            <LoadingBlock rows={4} label="Loading conversations" />
          ) : listError ? (
            <ErrorBlock
              message={listError}
              onRetry={() => loadConversations()}
              retryLabel="Reload"
              className="coach-sidebar-error"
            />
          ) : list.length === 0 ? (
            <EmptyState icon={MessagesSquare} title="No conversations yet" tone="paper" compact>
              <p>Start a chat and it will be saved here so you can pick the thread up later.</p>
            </EmptyState>
          ) : (
            <ul className="thread-list">
              {list.map((conversation) => {
                const isActive = conversation.id === activeId;
                return (
                  <li key={conversation.id}>
                    <div className={`thread-item ${isActive ? 'is-active' : ''}`}>
                      <button
                        type="button"
                        className="thread-open"
                        onClick={() => selectConversation(conversation.id)}
                        aria-current={isActive ? 'true' : undefined}
                        disabled={sending}
                      >
                        <span className="thread-title">{conversation.title}</span>
                        <span className="thread-preview">{conversation.last_message || 'No messages yet'}</span>
                        <span className="thread-meta">
                          {pluralize(conversation.message_count || 0, 'message')} · {relativeTime(conversation.updated_at)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-xs icon-btn-danger thread-delete"
                        onClick={() => setThreadToDelete(conversation)}
                        aria-label={`Delete conversation “${conversation.title}”`}
                        title="Delete conversation"
                        disabled={deleting}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {status && (
            <footer className="coach-sidebar-foot">
              <p>
                <strong>{isAi ? status.label : 'Local coach'}</strong>
                {isAi
                  ? ' rewrites replies from your study data.'
                  : ' uses built-in rules over your study data. Add a Gemini API key in backend/.env to enable AI replies.'}
              </p>
            </footer>
          )}
        </aside>

        {/* --- Chat panel -------------------------------------------------------------------- */}
        <section className="coach-panel card" aria-label="Chat with your study coach">
          {showThread && (
            <header className="coach-panel-head">
              <div className="coach-panel-title-wrap">
                <span className="coach-avatar-lg" aria-hidden="true">
                  <Flame size={17} fill="currentColor" />
                </span>
                <div className="coach-panel-title-text">
                  <h2 className="coach-panel-title">{active?.title || 'New conversation'}</h2>
                  <p className="coach-panel-sub">
                    {active
                      ? `${pluralize(active.message_count ?? messages.length, 'message')}`
                      : 'Starting a new thread...'}
                  </p>
                </div>
              </div>
              <span
                className={`coach-status ${isAi ? 'is-ai' : ''}`}
                title={status?.detail || 'Using the built-in local coach.'}
              >
                {isAi ? <Sparkles size={13} aria-hidden="true" /> : <Cpu size={13} aria-hidden="true" />}
                {isAi ? status.label : 'Local coach'}
              </span>
            </header>
          )}

          <div
            className={`coach-body ${
              showThread ? 'coach-body-thread' : loadingConversation || (activeId && !conversationError) ? 'coach-body-loading' : ''
            }`}
            ref={bodyRef}
            role={showThread ? 'log' : undefined}
            aria-live={showThread ? 'polite' : undefined}
            aria-label={showThread ? 'Conversation messages' : undefined}
          >
            {loadingConversation && !showThread ? (
              <LoadingBlock rows={5} label="Opening conversation" />
            ) : conversationError && !showThread ? (
              <ErrorBlock
                message={conversationError}
                onRetry={retryActive}
                retryLabel="Try again"
              />
            ) : showThread ? (
              <>
                {messages.map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))}
                {pendingUser && (
                  <>
                    <MessageBubble
                      message={{ id: 'pending', role: 'user', content: pendingUser.content, created_at: null }}
                      pending
                    />
                    <TypingIndicator />
                  </>
                )}
              </>
            ) : activeId && !conversationError ? (
              <LoadingBlock rows={4} label="Opening conversation" />
            ) : (
              <WelcomePanel onPrompt={(prompt) => sendMessage(prompt)} disabled={sending} />
            )}
          </div>

          <form className="coach-composer" onSubmit={handleComposerSubmit}>
            <label className="sr-only" htmlFor="coach-input">
              Message the study coach
            </label>
            <textarea
              id="coach-input"
              ref={inputRef}
              className="coach-input"
              rows={2}
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder={
                activeId
                  ? 'Ask about your plan, a subject, or how to start today...'
                  : 'Ask your study coach anything about your week...'
              }
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={sending || loadingConversation}
              aria-describedby="coach-input-hint"
            />
            <div className="coach-composer-foot">
              <span className="coach-input-hint" id="coach-input-hint">
                {input.length > 1600
                  ? `${input.length} / ${MAX_MESSAGE_LENGTH} characters`
                  : 'Enter to send · Shift + Enter for a new line'}
              </span>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={sending || loadingConversation || !input.trim()}
              >
                {sending ? (
                  <Loader2 size={16} className="spin" aria-hidden="true" />
                ) : (
                  <Send size={16} aria-hidden="true" />
                )}
                {sending ? 'Thinking...' : 'Send'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {threadToDelete && (
        <ConfirmDialog
          title="Delete this conversation?"
          message={
            <>
              <strong>{threadToDelete.title}</strong> and all {pluralize(threadToDelete.message_count || 0, 'message')}{' '}
              in it will be removed. Your sessions, tasks and notes are not affected.
            </>
          }
          confirmLabel="Delete conversation"
          busy={deleting}
          onConfirm={confirmDeleteThread}
          onClose={() => setThreadToDelete(null)}
        />
      )}
    </div>
  );
}
