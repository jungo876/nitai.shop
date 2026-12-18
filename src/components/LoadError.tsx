/** Shown when a list could not be loaded (never "No products found": that would be untrue). */
export default function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-dashed border-card-border bg-surface px-4 py-12 text-center">
      <p className="text-sm font-medium text-foreground">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
      >
        Try again
      </button>
    </div>
  );
}
