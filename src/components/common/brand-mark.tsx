export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand-lockup" aria-label="OpenReview Chess">
      <span className="brand-mark" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </span>
      {!compact && (
        <span className="brand-name">
          OpenReview <strong>Chess</strong>
        </span>
      )}
    </span>
  );
}
