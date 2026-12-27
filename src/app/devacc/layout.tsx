import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Developer Account",
  description: "Create a local-only WeildBuild developer account. Works without touching the platform servers.",
  robots: { index: false },
};

export default function DevAccountLayout({ children }: { children: ReactNode }) {
  return children;
}
