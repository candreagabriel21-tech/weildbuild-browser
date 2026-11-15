'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - SOCIAL page (user request)
// ═══════════════════════════════════════════════════════════
// One page holding the Profile and the Friends views as two
// different categories (tabs). Both render the exact same
// components the standalone Profile / Friends pages use, so
// nothing about them changes - the Social page is just a
// second way to reach them.

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type { Socket } from "socket.io-client";
import type { UserData, View } from "@/lib/store";
import { playClickSound } from "@/lib/sounds";
import { User, Users } from "lucide-react";
import { ProfileView } from "./ProfileView";
import { FriendsView } from "./FriendsView";

type SocialTab = "profile" | "friends";

export function SocialView({ user, socket, onNavigate, onUpdate }: {
  user: UserData;
  socket: Socket | null;
  onNavigate: (v: View) => void;
  /** writes user updates (profile description, friend add/remove, ...). */
  onUpdate: (updates: Partial<UserData>) => Promise<void>;
}) {
  const [tab, setTab] = useState<SocialTab>("profile");

  const tabs: { key: SocialTab; icon: any; label: string }[] = [
    { key: "profile", icon: User, label: "Profile" },
    { key: "friends", icon: Users, label: "Friends" },
  ];

  return (
    <div className="space-y-6">
      <h2 className="wb-title text-2xl flex items-center gap-2">
        <Users className="w-6 h-6 text-[#4a86e8]" /> Social
      </h2>

      {/* The two categories: Profile and Friends. */}
      <div className="flex gap-2">
        {tabs.map(({ key, icon: Icon, label }) => (
          <button
            key={key}
            onClick={() => { playClickSound(); setTab(key); }}
            className={`wb-btn inline-flex items-center gap-2 px-4 h-10 ${tab === key ? "wb-btn-blue" : "wb-btn-ghost"}`}
            data-testid={`wb-social-tab-${key}`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.15 }}>
          {tab === "profile" && (
            <ProfileView user={user} onNavigate={onNavigate} onUpdate={onUpdate} />
          )}
          {tab === "friends" && (
            <FriendsView user={user} socket={socket} onUpdate={onUpdate} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
