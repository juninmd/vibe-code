import { Component, cloneElement, type ReactElement, type ReactNode } from "react";

interface FallbackProps {
  error: Error;
  resetError: () => void;
}

interface Props {
  children: ReactNode;
  fallback?: ReactElement<FallbackProps> | null;
  onError?: (error: Error, info: React.ErrorInfo) => void;
}

interface State {
  error: Error | null;
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null, hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { error, hasError: true };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  resetError = (): void => {
    this.setState({ error: null, hasError: false });
  };

  override render(): ReactNode {
    if (this.state.hasError && this.state.error) {
      if (this.props.fallback) {
        return cloneElement(this.props.fallback, {
          error: this.state.error,
          resetError: this.resetError,
        });
      }

      return (
        <div className="flex flex-col items-center justify-center h-full gap-6 p-8">
          <div className="flex flex-col items-center gap-4 text-center max-w-md">
            <div className="w-14 h-14 rounded-xl bg-[#2a1b19] flex items-center justify-center">
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-[#e1a19a]"
                aria-label="Error icon"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>

            <div className="flex flex-col gap-2">
              <h2 className="text-base font-semibold text-[#e9e6df]">Algo deu errado</h2>
              <p className="text-sm text-[#b7b3aa]">
                Ocorreu um erro inesperado. Você pode tentar novamente ou reportar o problema.
              </p>
            </div>

            <div className="w-full p-3 rounded-lg bg-[#101010] text-[13px] font-mono text-[#969187] overflow-auto max-h-24">
              {this.state.error.message}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={this.resetError}
              className="px-4 py-2 rounded-lg bg-[#7fdcc0] text-[#0f1a16] text-sm font-medium hover:bg-[#9ae6cf] transition-colors cursor-pointer"
            >
              Tentar novamente
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg text-[#b7b3aa] text-sm font-medium hover:bg-[#2f2f2c] hover:text-[#e9e6df] transition-colors cursor-pointer"
            >
              Recarregar página
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
