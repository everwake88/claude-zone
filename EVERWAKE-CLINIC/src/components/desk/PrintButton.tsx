"use client";

import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-gold">
      <Printer aria-hidden size={18} /> اطبع الكروت
    </button>
  );
}
