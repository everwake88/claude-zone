export default function Loading() {
  return (
    <div role="status" aria-label="بنجيب المواعيد">
      <div className="h-36 bg-navy" />
      <div className="mx-auto max-w-4xl space-y-4 px-5 pt-6">
        <div className="skeleton h-19" />
        <div className="skeleton h-72" />
        <div className="skeleton h-72" />
      </div>
    </div>
  );
}
