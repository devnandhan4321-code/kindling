import React from 'react';
import { Flame, RotateCcw } from 'lucide-react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Keep the details in the console for debugging; the UI stays friendly.
    console.error('Kindling UI error:', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="fatal-screen">
        <div className="fatal-card">
          <span className="logo-mark logo-mark-lg" aria-hidden="true">
            <Flame size={26} />
          </span>
          <h1>Something went wrong.</h1>
          <p>An unexpected error occurred while loading this page. Reload to try again.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            <RotateCcw size={16} aria-hidden="true" />
            Reload page
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
