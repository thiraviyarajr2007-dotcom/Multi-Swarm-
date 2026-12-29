import { Component, ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally silent in production UI; recovery view surfaces safely
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A0A0A] text-[#F5F5F5] flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#262626] bg-[#141414] p-6 space-y-4 text-center">
            <div className="mx-auto h-3 w-3 rounded-full bg-[#D97757]" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="text-base font-semibold">Something interrupted the screen</h1>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">{this.state.message}</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-[#D97757] px-4 py-2 text-xs font-semibold text-[#0A0A0A] hover:bg-[#E28567] transition-colors cursor-pointer"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
