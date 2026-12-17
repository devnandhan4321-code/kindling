import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  BookMarked,
  Flame,
  Library,
  ListTodo,
  LogOut,
  Settings2,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { initialsOf } from '../lib/format.js';
import { Logo } from './Logo.jsx';
import { ProfileModal } from './ProfileModal.jsx';

const NAV_GROUPS = [
  {
    label: 'Study',
    items: [
      { to: '/', end: true, label: 'Dashboard', icon: Flame },
      { to: '/focus', label: 'Focus room', icon: Timer },
      { to: '/subjects', label: 'Subjects', icon: BookMarked },
      { to: '/tasks', label: 'Tasks', icon: ListTodo },
    ],
  },
  {
    label: 'Knowledge',
    items: [
      { to: '/library', label: 'Library', icon: Library },
      { to: '/coach', label: 'Study coach', icon: Sparkles },
    ],
  },
];

export function Sidebar({ open, onClose }) {
  const { user, logout } = useAuth();
  const { snapshot } = useStudy();
  const { push } = useToast();
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const name = user?.display_name?.trim() || user?.username || 'Learner';
  const pendingTasks = snapshot?.tasks?.pending ?? 0;
  const libraryCount = snapshot ? (snapshot.library?.notes ?? 0) + (snapshot.library?.papers ?? 0) : 0;

  async function handleLogout() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
      push('Signed out. Rest well.', 'info');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <aside className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-top">
          <NavLink to="/" className="sidebar-brand" aria-label="Kindling - go to dashboard" onClick={onClose}>
            <Logo variant="light" />
          </NavLink>
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Close navigation">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-group-label">{group.label}</p>
              <ul>
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onClose}
                      className={({ isActive }) => `nav-item ${isActive ? 'is-active' : ''}`}
                    >
                      <item.icon size={18} strokeWidth={1.9} aria-hidden="true" />
                      <span className="nav-label">{item.label}</span>
                      {item.to === '/tasks' && pendingTasks > 0 && (
                        <span className="nav-count" aria-label={`${pendingTasks} open tasks`}>
                          {pendingTasks}
                        </span>
                      )}
                      {item.to === '/library' && libraryCount > 0 && (
                        <span className="nav-count nav-count-soft" aria-label={`${libraryCount} saved items`}>
                          {libraryCount}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          {snapshot ? (
            <div className="side-level">
              <div className="side-level-top">
                <span className="side-level-badge" aria-hidden="true">
                  <Flame size={15} fill="currentColor" />
                </span>
                <div>
                  <p className="side-level-title">
                    Level {snapshot.level} · {snapshot.level_title}
                  </p>
                  <p className="side-level-xp">{snapshot.xp.toLocaleString()} XP earned</p>
                </div>
              </div>
              <div
                className="progress progress-on-dusk"
                role="progressbar"
                aria-label="Progress to next level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={snapshot.level_progress_percent}
              >
                <span style={{ width: `${snapshot.level_progress_percent}%` }} />
              </div>
              <p className="side-level-next">
                {Math.max(0, snapshot.xp_for_next_level - snapshot.xp_into_level)} XP to level {snapshot.level + 1}
              </p>
            </div>
          ) : (
            <div className="side-level side-level-skeleton" aria-hidden="true">
              <span className="skeleton-line skeleton-on-dusk" style={{ width: '60%' }} />
              <span className="skeleton-line skeleton-on-dusk" style={{ width: '90%' }} />
            </div>
          )}

          <div className="side-user">
            <span className="avatar avatar-on-dusk" aria-hidden="true">
              {initialsOf(name)}
            </span>
            <div className="side-user-text">
              <p className="side-user-name">{name}</p>
              <p className="side-user-handle">@{user?.username}</p>
            </div>
            <button
              type="button"
              className="icon-btn icon-btn-on-dusk"
              onClick={() => setProfileOpen(true)}
              aria-label="Profile and daily goal settings"
              title="Profile & goals"
            >
              <Settings2 size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-on-dusk"
              onClick={handleLogout}
              disabled={signingOut}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {profileOpen && <ProfileModal onClose={() => setProfileOpen(false)} />}
    </>
  );
}

export default Sidebar;
