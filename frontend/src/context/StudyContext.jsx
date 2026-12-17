import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { dashboardApi } from '../lib/api.js';

const StudyContext = createContext(null);

export function StudyProvider({ children }) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const latestRequest = useRef(0);

  const load = useCallback(async (silent = false) => {
    const requestId = ++latestRequest.current;
    if (!silent) setLoading(true);
    setError('');
    try {
      const data = await dashboardApi.get();
      // Ignore stale responses when several refreshes overlap.
      if (requestId === latestRequest.current) setSnapshot(data);
    } catch (err) {
      if (requestId === latestRequest.current) {
        setError(err instanceof Error ? err.message : 'Could not load your dashboard.');
      }
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Silent background refresh used after creating, moving or deleting study items. */
  const refresh = useCallback(() => load(true), [load]);
  const reload = useCallback(() => load(false), [load]);

  const value = useMemo(
    () => ({ snapshot, loading, error, refresh, reload }),
    [snapshot, loading, error, refresh, reload],
  );

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}

export function useStudy() {
  const context = useContext(StudyContext);
  if (!context) throw new Error('useStudy must be used inside <StudyProvider>.');
  return context;
}

export default StudyContext;
