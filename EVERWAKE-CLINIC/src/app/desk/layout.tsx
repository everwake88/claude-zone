import type { Metadata } from "next";
import { SetupNeeded } from "@/components/SetupNeeded";
import { missingEnv } from "@/lib/env";

export const metadata: Metadata = { title: "ديسك العيادة | Everwake", robots: { index: false } };

export default function DeskRoot({ children }: { children: React.ReactNode }) {
  return missingEnv().length ? <SetupNeeded /> : children;
}
