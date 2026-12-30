import { Component, type ReactNode } from 'react'

/** Keeps the header and tabs usable if a view fails to render, so data can still be exported. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="view">
        <div className="panel">
          <h3>This view could not be shown</h3>
          <p className="muted">
            Your data has not been changed. Open Settings to export a backup or restore an earlier one.
          </p>
          <p className="form-error">{this.state.error.message}</p>
        </div>
      </section>
    )
  }
}
