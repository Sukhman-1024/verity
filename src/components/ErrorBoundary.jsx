import React from 'react';
import { RotateCcw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[Verity ErrorBoundary]', error, errorInfo?.componentStack || '');
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="mx-auto my-8 w-full max-w-xl rounded-2xl border border-zinc-900/[0.1] bg-[#FAF8F4] p-6 text-[#111318] shadow-[0_12px_32px_rgba(17,19,24,0.06)]"
        >
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            VIEW INTERRUPTED
          </p>
          <h2 className="mt-1.5 font-serif text-[22px] font-normal leading-snug tracking-[-0.015em] text-[#111318]">
            Something interrupted this view.
          </h2>
          <p className="mt-1.5 font-inter text-[13px] leading-relaxed text-zinc-600">
            Verity caught a display error before it could blank the page. Resetting clears the interrupted state safely.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111318] px-4 py-2 font-inter text-[12.5px] font-medium text-white transition-colors hover:bg-zinc-800"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset View</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
