import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Flame, Menu, Plus, Search } from 'lucide-react';
import { useStudy } from '../context/StudyContext.jsx';
import { PAGE_META } from '../lib/constants.js';
import { pluralize } from '../lib/format.js';

export function Topbar({ onOpenMenu, onOpenSearch }) {
  const location = useLocation();
  const { snapshot } = useStudy();
  const meta = PAGE_META[location.pathname] || { eyebrow: 'Kindling', title: 'Study' };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="icon-btn topbar-menu" onClick={onOpenMenu} aria-label="Open navigation">
          <Menu size={20} aria-hidden="true" />
        </button>
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <span className="breadcrumb-root">Kindling</span>
          <span className="breadcrumb-sep" aria-hidden="true">
            /
          </span>
          <span className="breadcrumb-page" aria-current="page">
            {meta.title}
          </span>
        </nav>
      </div>

      <div className="topbar-right">
        <button type="button" className="search-trigger" onClick={onOpenSearch} aria-label="Search Kindling - shortcut Ctrl+K">
          <Search size={16} aria-hidden="true" />
          <span className="search-trigger-text">Search notes, tasks, papers...</span>
          <kbd>Ctrl K</kbd>
        </button>

        {snapshot && (
          <span
            className={`streak-chip ${snapshot.streak_days > 0 ? 'is-lit' : ''}`}
            title={snapshot.streak_days > 0 ? 'Current study streak' : 'Log a session to start a streak'}
          >
            <Flame size={15} aria-hidden="true" fill={snapshot.streak_days > 0 ? 'currentColor' : 'none'} />
            <span>{pluralize(snapshot.streak_days, 'day')}</span>
          </span>
        )}

        <Link to="/focus?log=1" className="btn btn-primary btn-sm topbar-cta">
          <Plus size={16} aria-hidden="true" />
          <span>Log session</span>
        </Link>
      </div>
    </header>
  );
}

export default Topbar;
