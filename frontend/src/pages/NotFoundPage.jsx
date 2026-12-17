import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Flame } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function NotFoundPage() {
  const { user } = useAuth();

  return (
    <main className="fatal-screen">
      <div className="fatal-card">
        <span className="logo-mark logo-mark-lg" aria-hidden="true">
          <Flame size={26} />
        </span>
        <p className="eyebrow">Error 404</p>
        <h1>Page not found</h1>
        <p>The page you were looking for doesn&apos;t exist or may have moved.</p>
        <Link to={user ? '/' : '/login'} className="btn btn-primary">
          <ArrowLeft size={16} aria-hidden="true" />
          {user ? 'Back to dashboard' : 'Go to sign in'}
        </Link>
      </div>
    </main>
  );
}
