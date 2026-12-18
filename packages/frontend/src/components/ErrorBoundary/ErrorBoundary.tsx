import { Component, ReactNode } from 'react';

interface ErrorBoundaryProps {
    children: ReactNode;
    fallback?: (error: Error, reset: () => void) => ReactNode;
    componentName?: string;
}

interface ErrorBoundaryState {
    hasError: boolean;
    error: Error | null;
}

/**
 * Error Boundary component that catches JavaScript errors in child components,
 * logs error information, and displays a fallback UI instead of crashing the whole app.
 *
 * Usage:
 * ```tsx
 * <ErrorBoundary componentName="Editor" fallback={(error, reset) => (
 *   <div>
 *     <p>Error: {error.message}</p>
 *     <button onClick={reset}>Retry</button>
 *   </div>
 * )}>
 *   <YourComponent />
 * </ErrorBoundary>
 * ```
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props);
        this.state = {
            hasError: false,
            error: null,
        };
    }

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return {
            hasError: true,
            error,
        };
    }

    componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
        const componentName = this.props.componentName || 'Component';

        console.error(`[ErrorBoundary] Error in ${componentName}:`, error);
        console.error('[ErrorBoundary] Component stack:', errorInfo.componentStack);
    }

    /** Render the children again; they may work this time. */
    resetError = (): void => {
        this.setState({
            hasError: false,
            error: null,
        });
    };

    render(): ReactNode {
        if (this.state.hasError && this.state.error) {
            if (this.props.fallback) {
                return this.props.fallback(this.state.error, this.resetError);
            }

            const componentName = this.props.componentName || 'Component';
            return (
                <div className="error-boundary">
                    <h3 className="error-boundary__title">⚠️ {componentName} Error</h3>
                    <p className="error-boundary__message">
                        <strong>Error:</strong> {this.state.error.message}
                    </p>
                    <button onClick={this.resetError} className="error-boundary__retry">
                        Retry
                    </button>
                </div>
            );
        }

        return this.props.children;
    }
}
