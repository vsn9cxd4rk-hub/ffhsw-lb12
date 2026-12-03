import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unbekannter Fehler' };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
          <div className="max-w-md w-full bg-white rounded-lg border border-gray-200 p-6 shadow-xs space-y-4">
            <h1 className="text-lg font-semibold text-gray-900">Ein Fehler ist aufgetreten</h1>
            <p className="text-sm text-gray-600">
              Die Ansicht konnte nicht dargestellt werden. Bitte laden Sie die Seite neu.
            </p>
            {this.state.message && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2 font-mono break-words">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium rounded-md bg-primary-600 text-white hover:bg-primary-700"
            >
              Seite neu laden
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
