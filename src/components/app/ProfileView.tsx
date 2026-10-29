'use client';

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import type { UserData } from "@/lib/store";
import type { View } from "@/lib/store";
import { moderateText, isTextClean } from "./shared";
import { AvatarIcon3D } from "./AvatarComponents";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { SIMPLE_MODE } from "@/lib/simple-mode";
import { Coins, Palette, Users, Shield, Gamepad2, Pencil, User } from "lucide-react";

// ==================== PROFILE VIEW ====================
export function ProfileView({ user, onUpdate }: { user: UserData; onNavigate: (v: View) => void; onUpdate: (updates: Partial<UserData>) => Promise<void> }) {
  const [editingDesc, setEditingDesc] = useState(false);
  const [descText, setDescText] = useState(user.description || "");
  const [savingDesc, setSavingDesc] = useState(false);
  const { toast } = useToast();

  useEffect(() => { setDescText(user.description || ""); }, [user.description]); // eslint-disable-line react-hooks/set-state-in-effect

  const handleSaveDesc = async () => {
    if (savingDesc) return;
    if (!isTextClean(descText)) { toast({ title: "Inappropriate content", variant: "destructive" }); return; }
    // v1.0: nothing typed / nothing changed? Then do NOT hit the server at
    // all - just close the editor. (Before, pressing Save with an unchanged
    // description still fired a full profile update request.)
    if (descText === (user.description || "")) {
      setEditingDesc(false);
      toast({ title: "No changes to save" });
      return;
    }
    setSavingDesc(true);
    try {
      await onUpdate({ description: moderateText(descText) });
      setEditingDesc(false);
      toast({ title: "Description updated!" });
    } catch {
      toast({ title: "Failed to update description", variant: "destructive" });
    } finally {
      setSavingDesc(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Profile Header - chunky player card */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
        className="wb-card relative overflow-hidden p-6 sm:p-8">
        <div className="absolute -top-12 -right-12 w-44 h-44 rounded-full bg-gradient-to-br from-[#8b94ff] to-[#5865f2] opacity-20 pointer-events-none" />
        <div className="absolute -bottom-16 -left-12 w-48 h-48 rounded-full bg-gradient-to-br from-[#ffda7a] to-[#ffc93c] opacity-20 pointer-events-none" />
        <div className="relative flex items-center gap-6 flex-wrap">
          <div className="w-28 h-28 shrink-0">
            <AvatarIcon3D avatar={user.avatar} size={112} />
          </div>
          <div className="flex-1 min-w-[220px]">
            <div className="wb-sticker text-[11px] mb-2"><User className="w-3.5 h-3.5" /> PLAYER CARD</div>
            <h2 className="wb-title text-3xl">{moderateText(user.username)}</h2>
            {editingDesc ? (
              <div className="mt-1 flex gap-2">
                <div className="flex-1">
                  <Input value={descText} onChange={(e) => setDescText(e.target.value)} maxLength={200} className="wb-input text-sm h-8" />
                  <p className="text-[11px] text-[var(--wb-text-muted)] mt-0.5">{descText.length}/200</p>
                </div>
                <Button size="sm" className="wb-btn wb-btn-green" loading={savingDesc} onClick={handleSaveDesc}>{savingDesc ? "Saving..." : "Save"}</Button>
                <Button size="sm" variant="outline" className="wb-btn wb-btn-ghost" onClick={() => { setEditingDesc(false); setDescText(user.description || ""); }}>Cancel</Button>
              </div>
            ) : (
              <div className="flex items-start gap-2 mt-1">
                <p className="text-[var(--wb-text-secondary)] text-sm line-clamp-2 flex-1 font-semibold">{user.description || "No description yet"}</p>
                <button onClick={() => setEditingDesc(true)} className="p-1 rounded hover:bg-[var(--wb-bg-hover)] text-[var(--wb-text-muted)] hover:text-[var(--wb-text-primary)] transition-colors shrink-0"><Pencil className="w-3.5 h-3.5" /></button>
              </div>
            )}
          </div>
        </div>
      </motion.div>

      {/* Stats — SIMPLE MODE drops the WeBuy card (currency hidden) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Games", value: (user as any).games_created?.length || 0, icon: Gamepad2, chip: "from-[#8b94ff] to-[#5865f2]" },
          { label: "Items", value: user.items_owned.length, icon: Palette, chip: "from-[#ff9bc8] to-[#ff5c9e]" },
          { label: "Friends", value: user.friends.length, icon: Users, chip: "from-[#7be3a0] to-[#3ecf6a]" },
          ...(SIMPLE_MODE ? [] : [
            { label: "WeBuy", value: user.webuy, icon: Coins, chip: "from-[#ffda7a] to-[#ffc93c]" },
          ] as { label: string; value: any; icon: any; chip: string }[]),
        ].map((stat) => (
          <Card key={stat.label} className="wb-card">
            <CardContent className="p-4 flex items-center gap-3">
              <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${stat.chip} border-2 border-[var(--wb-ink)] flex items-center justify-center text-white shadow-[0_2px_0_var(--wb-ink)]`}>
                <stat.icon className="w-5 h-5" />
              </div>
              <div><p className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-display)" }}>{stat.value}</p><p className="text-xs text-[var(--wb-text-muted)] font-bold uppercase tracking-wide">{stat.label}</p></div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Info Cards — SIMPLE MODE hides the Badges card (declutter) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="wb-card overflow-hidden">
          <div className="wb-panel-head px-4 py-2.5 text-sm flex items-center gap-2"><User className="w-4 h-4" /> Account Info</div>
          <CardContent className="space-y-2 text-sm p-4">
            <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Username</span><span className="font-bold">{moderateText(user.username)}</span></div>
            <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Role</span><span className="text-[#5865f2] font-bold capitalize">{user.admin_role || "player"}</span></div>
            <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Joined</span><span className="font-semibold">{user.created ? new Date(user.created).toLocaleDateString() : "Unknown"}</span></div>
            <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Status</span><span className="wb-tag wb-tag-green">Online</span></div>
          </CardContent>
        </Card>
        {!SIMPLE_MODE && (
        <Card className="wb-card overflow-hidden">
          <div className="wb-panel-head px-4 py-2.5 text-sm flex items-center gap-2"><Shield className="w-4 h-4" /> Badges</div>
          <CardContent className="p-4">
            <div className="flex flex-wrap gap-2">
              {user.admin_role === "admin" || user.admin_role === "top_admin" ? <span className="wb-tag wb-tag-red">Admin</span> : null}
              {user.items_owned.length > 0 && <span className="wb-tag wb-tag-pink">Collector</span>}
              {user.friends.length >= 5 && <span className="wb-tag wb-tag-cyan">Social</span>}
              <span className="wb-tag">Member</span>
            </div>
          </CardContent>
        </Card>
        )}
      </div>
    </div>
  );
}
