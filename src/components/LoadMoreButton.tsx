/** "See more" button under a product list. */
export default function LoadMoreButton({ label, loading, failed, onClick }: { label: string; loading: boolean; failed: boolean; onClick: () => void }) {
  return (
    <div className="mt-12 text-center">
      {failed && <p role="alert" className="mb-3 text-sm text-muted">Could not load more. Please check your internet and try again.</p>}
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        className="inline-flex items-center justify-center rounded-2xl bg-surface px-8 py-3.5 text-sm font-semibold text-foreground border border-card-border hover:border-primary/50 hover:text-primary disabled:opacity-50 transition-all shadow-sm active:scale-95"
      >
        {loading ? (
          <>
            <svg aria-hidden="true" className="animate-spin -ml-1 mr-2 h-4 w-4 text-current" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            Loading...
          </>
        ) : (
          label
        )}
      </button>
    </div>
  );
}
