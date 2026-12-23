"use client";

import { Printer } from "lucide-react";

export function PrintButton({ children }: { children: React.ReactNode }) {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-gold">
      <Printer aria-hidden size={18} /> {children}
    </button>
  );
}
