import { Component, type ReactNode } from "react";

/** Keeps a crash in one panel from blanking the whole app. Resets when `resetKey` changes. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; resetKey?: unknown; fullScreen?: boolean }, { err: Error | null; key: unknown }> {
  state = { err: null as Error | null, key: this.props.resetKey };
  static getDerivedStateFromError(err: Error) { return { err }; }
  static getDerivedStateFromProps(p: { resetKey?: unknown }, s: { err: Error | null; key: unknown }) {
    return p.resetKey !== s.key ? { err: null, key: p.resetKey } : null;
  }
  componentDidCatch(err: Error) { console.error(`[${this.props.label ?? "panel"}]`, err); }
  render() {
    if (!this.state.err) return this.props.children;
    return <div className="note" style={this.props.fullScreen ? { padding: 24 } : undefined}>
      Something went wrong in {this.props.label ?? "this panel"}: {this.state.err.message}
      {this.props.fullScreen && <p><button onClick={() => location.reload()}>Reload</button></p>}
    </div>;
  }
}
