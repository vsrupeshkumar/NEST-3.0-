import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Keeps one broken view from blanking the whole app. Shows what failed and
 * offers a retry (re-mounts the view; a failed lazy chunk is re-requested).
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; label: string; resetKey?: string },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    // Surfaced to the console for diagnosis; never swallowed silently.
    console.error(`ContextCourt: ${this.props.label} failed`, error, info.componentStack);
  }

  override componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="view">
        <div className="alert error" role="alert">
          <strong>{this.props.label} could not be shown.</strong> {this.state.error.message}{' '}
          <button className="button subtle" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}
