import { Component, type ReactNode } from "react";

/** Shows a recovery screen instead of a blank page if rendering crashes. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="loading-screen" role="alert">
        <p>Something went wrong on this screen. Check your latest order before ordering again.</p>
        <button className="secondary" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}
