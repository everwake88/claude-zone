"use client";

import { Notice } from "@/components/Notice";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <Notice title="الصفحة مفتحتش">
      <p>ممكن النت يكون ضعيف. جرب تاني بعد شوية.</p>
      <button type="button" onClick={reset} className="btn btn-gold mt-6">جرب تاني</button>
    </Notice>
  );
}
