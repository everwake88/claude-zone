/** Sign-in screens: Everwake's navy with one white sheet on it. */
export function AuthPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-navy px-5 py-12">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/everwake-lockup.svg" alt="Everwake" width={192} height={32} />
      <div className="mt-9 w-full max-w-md rounded-panel bg-white p-6 text-[17px] sm:p-8">
        <h1 className="text-[26px] font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}
