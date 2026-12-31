"use client";
// WeildBuild client, root page: the whole application (landing, lobby, views, studio, player).

import { AppShell } from "@/features/shell/AppShell";
import { installGlobalErrorHandlers } from "@/platform/errors";

export default function Page() {
  installGlobalErrorHandlers();
  return <AppShell />;
}
