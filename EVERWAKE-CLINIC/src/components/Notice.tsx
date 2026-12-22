/** A whole page with one thing to say. */
export function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-16 text-[17px]">
      <h1 className="text-[28px] font-bold">{title}</h1>
      <div className="mt-3 text-muted">{children}</div>
    </main>
  );
}
