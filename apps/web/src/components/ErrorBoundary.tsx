import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { console.error('[OFE_RENDERER] The interface could not render.'); }
  render() {
    if (this.state.failed) return <div className="startup-screen"><h1>The interface could not render</h1><p role="alert">Your saved workspace is still on this device. Reload the app to reconnect.</p><button className="button" type="button" onClick={() => window.location.reload()}>Reload app</button></div>;
    return this.props.children;
  }
}
