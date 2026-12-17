import React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { StudyProvider } from './context/StudyContext.jsx';
import { AppShell } from './components/AppShell.jsx';
import { Logo } from './components/Logo.jsx';
import AuthPage from './pages/AuthPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import FocusPage from './pages/FocusPage.jsx';
import SubjectsPage from './pages/SubjectsPage.jsx';
import TasksPage from './pages/TasksPage.jsx';
import LibraryPage from './pages/LibraryPage.jsx';
import CoachPage from './pages/CoachPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function BootSplash() {
  return (
    <div className="boot-splash" role="status" aria-live="polite">
      <Logo variant="dark" />
      <div className="boot-bar" aria-hidden="true">
        <span />
      </div>
      <p>Loading...</p>
    </div>
  );
}

/** Signed-in layout: loads the shared study snapshot, then renders the shell + page outlet. */
function ProtectedLayout() {
  const { user, initializing } = useAuth();
  const location = useLocation();

  if (initializing) return <BootSplash />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }

  return (
    <StudyProvider>
      <AppShell />
    </StudyProvider>
  );
}

/** Auth pages redirect signed-in visitors back to where they were headed. */
function GuestOnly({ children }) {
  const { user, initializing } = useAuth();
  const location = useLocation();

  if (initializing) return <BootSplash />;
  if (user) {
    const from = location.state?.from;
    const target = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
    return <Navigate to={target} replace />;
  }
  return children;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestOnly>
                <AuthPage mode="login" />
              </GuestOnly>
            }
          />
          <Route
            path="/register"
            element={
              <GuestOnly>
                <AuthPage mode="register" />
              </GuestOnly>
            }
          />
          <Route element={<ProtectedLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/focus" element={<FocusPage />} />
            <Route path="/subjects" element={<SubjectsPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/coach" element={<CoachPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </AuthProvider>
    </ToastProvider>
  );
}
