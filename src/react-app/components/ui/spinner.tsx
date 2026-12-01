export function Spinner() {
  return (
    <span
      aria-hidden="true"
      data-slot="spinner"
      data-icon="inline-start"
      className="inline-block size-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:[animation-duration:2s]"
    />
  );
}
