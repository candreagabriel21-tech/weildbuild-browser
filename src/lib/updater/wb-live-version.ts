"use client";

// ═══════════════════════════════════════════════════════════════════
// WeildBuild - live version hook
// ═══════════════════════════════════════════════════════════════════
// The version shown ANYWHERE in the UI (splash, Settings, studio
// status bar, update banner) comes from here instead of a stale
// hard-coded string: it starts at the build version (package.json)
// and updates in real time the moment the updater applies an update.

import { useEffect, useState } from "react";
import { getInstalledVersion, subscribeInstalledVersion } from "./wb-updater";

/** Live installed version, re-renders when an update is applied. */
export function useWbLiveVersion(): string {
  const [version, setVersion] = useState<string>(getInstalledVersion);
  useEffect(() => subscribeInstalledVersion(setVersion), []);
  return version;
}
