import React, { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar.jsx';
import { Topbar } from './Topbar.jsx';
import { CommandPalette } from './CommandPalette.jsx';

export function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const location = useLocation();

  // Close the mobile drawer and return to the top whenever the page changes.
  useEffect(() => {
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  // Global hotkey: Ctrl/Cmd+K toggles the search palette.
  useEffect(() => {
    function handleKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!drawerOpen) return undefined;
    function handleKeyDown(event) {
      if (event.key === 'Escape') setDrawerOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen]);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <Sidebar open={drawerOpen} onClose={closeDrawer} />
      {drawerOpen && (
        <button type="button" className="shell-scrim" aria-label="Close navigation" onClick={closeDrawer} />
      )}

      <div className="shell-main">
        <Topbar onOpenMenu={openDrawer} onOpenSearch={openPalette} />
        <main id="main-content" className="page" tabIndex={-1} key={location.pathname}>
          <Outlet />
        </main>
        <footer className="shell-footer">
          <span>Kindling - study tracker</span>
          <span className="shell-footer-dot" aria-hidden="true">
            ●
          </span>
          <span>Stats update from your logged activity</span>
        </footer>
      </div>

      {paletteOpen && <CommandPalette onClose={closePalette} />}
    </div>
  );
}

export default AppShell;
