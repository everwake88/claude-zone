"use client";

import { ChevronLeft, Search, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { matchesQuery } from "@/lib/arabic";

type Nearest = { day: string; time: string } | null;
export type Entry = {
  href: string;
  name: string;
  search: string;
  nearest: Nearest;
  doctors: { id: string; name: string; title: string; photo: string | null; nearest: Nearest; href: string }[];
};

/** Search as you type over specialties, the words patients use for them, and doctors' names. */
export function SpecialtyFinder({ entries, children }: { entries: Entry[]; children: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const searching = query.trim() !== "";
  const specialties = searching ? entries.filter((e) => matchesQuery(e.search, query)) : entries;
  const doctors = searching ? entries.flatMap((e) => e.doctors).filter((d) => matchesQuery(`${d.name} ${d.title}`, query)) : [];
  const nothing = searching && specialties.length + doctors.length === 0;

  return (
    <>
      <header className="bg-navy pt-6 pb-20 text-white">
        <div className="mx-auto max-w-2xl px-5">
          {children}
          <h1 className="mt-9 text-[32px] font-bold sm:text-[40px]">محتاج دكتور إيه؟</h1>
        </div>
      </header>

      <main className="mx-auto -mt-13 w-full max-w-2xl px-5">
        <div className="relative" hidden={entries.length === 0}>
          <Search aria-hidden size={22} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="ابحث بالتخصص أو الأعراض أو اسم الدكتور"
            placeholder="قلب، ضغط، ركبة، أو اسم الدكتور"
            className="field h-15 px-12 shadow-[0_6px_20px_rgb(7_24_34/0.16)] [&::-webkit-search-cancel-button]:hidden"
          />
          {searching && (
            <button type="button" aria-label="امسح البحث" onClick={() => { setQuery(""); input.current?.focus(); }}
              className="absolute end-1.5 top-1/2 flex size-12 -translate-y-1/2 items-center justify-center text-muted">
              <X aria-hidden size={20} />
            </button>
          )}
        </div>
        <p aria-live="polite" className="sr-only">
          {searching && (nothing ? "مفيش نتايج" : `النتايج: ${specialties.length + doctors.length}`)}
        </p>

        {entries.length === 0 && (
          <div className="mt-24">
            <h2 className="text-[20px] font-bold">الحجز من هنا لسه مفتحش</h2>
            <p className="mt-1 text-muted">بنجهّز مواعيد الدكاترة. جرب تاني قريب.</p>
          </div>
        )}
        {nothing && entries.length > 0 && (
          <div className="mt-10">
            <h2 className="text-[20px] font-bold">ملقيناش «{query.trim()}»</h2>
            <p className="mt-1 text-muted">جرب كلمة تانية زي «ضغط» أو «ركبة»، أو شوف كل التخصصات.</p>
            <button type="button" onClick={() => setQuery("")} className="btn btn-plain mt-4">كل التخصصات</button>
          </div>
        )}

        {doctors.length > 0 && (
          <Results title="الدكاترة">
            {doctors.map((d) => (
              <Row key={d.id} href={d.href} nearest={d.nearest} name={d.name} detail={d.title}
                lead={<Avatar name={d.name} photo={d.photo} size={48} />} />
            ))}
          </Results>
        )}

        {specialties.length > 0 && (
          <Results title="التخصصات">
            {specialties.map((e) => (
              <Row key={e.href} href={e.href} nearest={e.nearest} name={e.name} detail={e.doctors.map((d) => d.name).join("، ")} />
            ))}
          </Results>
        )}
      </main>
    </>
  );
}

function Results({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between gap-4 px-4">
        <h2 className="text-[20px] font-bold">{title}</h2>
        <p aria-hidden className="pe-8 text-[14px] text-muted">أقرب ميعاد</p>
      </div>
      <ul className="mt-3 divide-y divide-line overflow-hidden rounded-panel bg-white">{children}</ul>
    </section>
  );
}

function Row({ href, name, detail, nearest, lead }: {
  href: string; name: string; detail: string; nearest: Nearest; lead?: React.ReactNode;
}) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 px-4 py-4 outline-offset-[-3px] transition-colors active:bg-gold-wash [@media(hover:hover)]:hover:bg-gold-wash">
        {lead}
        <span className="min-w-0 flex-1">
          <span className="block text-[19px] font-semibold">{name}</span>
          <span className="line-clamp-2 text-[15px] text-muted">{detail}</span>
        </span>
        <span className="shrink-0 text-end text-[15px] leading-snug">
          {nearest ? (
            <>
              <span className="sr-only">أقرب ميعاد </span>
              <span className="block text-muted">{nearest.day}</span>
              <span className="block font-semibold">{nearest.time}</span>
            </>
          ) : <span className="text-muted">كامل</span>}
        </span>
        <ChevronLeft aria-hidden size={20} className="shrink-0 text-control" />
      </Link>
    </li>
  );
}
