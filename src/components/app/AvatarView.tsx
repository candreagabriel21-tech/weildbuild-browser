'use client';

import { useState } from "react";
import { motion } from "framer-motion";
import type { UserData, ItemData, AvatarData } from "@/lib/store";
import { playClickSound } from "@/lib/sounds";
import { SKIN_COLORS } from "./shared";
import { Avatar3DEditor, Item3DPreview, invalidateUserAvatar, AVATAR_PREVIEW_HEIGHT } from "./AvatarComponents";
import { ItemDetailPopup } from "./ItemDetailPopup";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { User, Check, MoreVertical } from "lucide-react";

// ==================== AVATAR VIEW ====================
// SIMPLE MODE: the item picker is now the SAME ITEM VIEW AS THE SHOP.
// 3D snapshot cards with name + creator + "..." details. The old tiny
// swatch buttons for faces/shirts/pants are gone; clicking a card
// wears it. Every account starts owning the whole wardrobe (server
// grants it at signup and backfills it at login), so there's no buy
// flow in here, just Wear / Wearing.
export function AvatarView({ user, items, onUpdate }: { user: UserData; items: ItemData[]; onUpdate: (updates: Partial<UserData>) => Promise<void> }) {
  const [avatarTab, setAvatarTab] = useState<string>("skin");
  const [localAvatar, setLocalAvatar] = useState<AvatarData>({ ...user.avatar });
  const [saving, setSaving] = useState(false);
  const [detailItem, setDetailItem] = useState<ItemData | null>(null);
  const { toast } = useToast();
  const ownedItems = items.filter((i) => user.items_owned.includes(i.id));
  // v1.0 (r12): guests can LOOK at the avatar editor, but changing the
  // avatar is a server-profile change - real accounts only.
  const isGuest = !!user.is_guest;

  const hasChanges = JSON.stringify(localAvatar) !== JSON.stringify(user.avatar);

  const equipItem = (itemId: string, slot: string) => {
    if (isGuest) return; // v1.0 (r12): guests can't change avatars
    const updated = { ...localAvatar };
    if (slot === "face") updated.face = itemId;
    else if (slot === "shirt") updated.shirt = itemId;
    else if (slot === "left_leg" || slot === "right_leg" || slot === "pants") {
      updated.left_leg = itemId; updated.right_leg = itemId;
    }
    setLocalAvatar(updated);
  };

  const handleSave = async () => {
    setSaving(true);
    await onUpdate({ avatar: localAvatar });
    // 1.0.2 AVATAR CACHE FIX: our own cached avatar entry must die NOW -
    // otherwise every UserAvatarIcon of this username (friends list, chat,
    // profile popups...) keeps rendering the OLD look until its TTL expires.
    invalidateUserAvatar(user.username);
    setSaving(false);
    toast({ title: "Avatar saved!" });
  };

  // ─── Shop-style item card grid (shared by Faces / Shirts / Pants) ───
  // Same card as the Item Shop: dark preview header, name, creator,
  // details "..." button, except the action equips instead of buying.
  const itemGrid = (type: "face" | "shirt" | "pants") => {
    const list = ownedItems.filter((i) => i.item_type === type);
    const equippedId =
      type === "face" ? localAvatar.face
      : type === "shirt" ? localAvatar.shirt
      : localAvatar.left_leg;
    if (list.length === 0) {
      return <p className="text-[var(--wb-text-muted)] text-center py-8 text-sm font-semibold">Nothing here yet.</p>;
    }
    return (
      <div className="mt-3 grid grid-cols-2 gap-2.5 overflow-y-auto pr-0.5 wb-scroll flex-1 min-h-0">
        {list.map((item, i) => {
          const isEquipped = equippedId === item.id;
          return (
            <motion.div key={item.id} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
              <Card className={`wb-card overflow-hidden ${isEquipped ? "ring-4 ring-[#ffc93c]" : ""}`}>
                <div className={`flex items-center justify-center relative border-b-2 border-[var(--wb-ink)] wb-thumb-${(i % 6) + 1}`}>
                  <Item3DPreview item={item} />
                  {isEquipped && <span className="wb-tag wb-tag-yellow absolute top-1.5 right-1.5"><Check className="w-3 h-3" /> Worn</span>}
                </div>
                <CardContent className="p-2">
                  <h4 className="font-extrabold text-xs truncate" style={{ fontFamily: "var(--font-display)" }}>{item.display_name}</h4>
                  <p className="text-[10px] text-[var(--wb-text-muted)] mt-0.5 truncate font-semibold">By: {item.creator || "WeildBuild"}</p>
                  <div className="mt-1.5 flex items-center gap-1">
                    <Button size="sm" className={`flex-1 h-7 text-[11px] wb-btn ${isEquipped ? "wb-btn-green" : ""}`}
                      onClick={() => { playClickSound(); equipItem(item.id, type); }} disabled={isGuest}>
                      {isEquipped ? <><Check className="w-3 h-3 mr-1" /> Wearing</> : "Wear"}
                    </Button>
                    <button
                      className="p-1.5 rounded-lg hover:bg-[var(--wb-bg-hover)] text-[var(--wb-text-muted)] hover:text-[var(--wb-text-primary)] transition-colors shrink-0"
                      onClick={() => setDetailItem(item)}
                      title="Item details"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        {/* v1.3 (user request): the icon was removed and "Avatar Editor"
            became "Your Avatar". */}
        <h2 className="wb-title text-2xl">Your Avatar</h2>
        <Button className="wb-btn wb-btn-green" onClick={() => { playClickSound(); handleSave(); }} disabled={isGuest || !hasChanges || saving}
          title={isGuest ? "Create a free account to customize your avatar" : undefined}>
          {saving ? "Saving..." : "Save Changes"}
        </Button>
      </div>
      {isGuest && (
        <div className="flex items-center gap-2.5 wb-card-2 px-4 py-3" data-testid="wb-guest-avatar-banner">
          <User className="w-4 h-4 text-[#2eb356] shrink-0" />
          <p className="text-sm font-semibold text-[var(--wb-text-secondary)]">You are browsing as a guest. <span className="text-[var(--wb-text-muted)]">Create a free account to customize your avatar.</span></p>
        </div>
      )}
      {/* v1.3 (user request): the avatar preview is a little thinner now
          (2 of 5 grid columns on desktop instead of a 50/50 split), and the
          skin/item card matches the avatar preview's height (the grid rows
          stretch, and the item list scrolls INSIDE the card instead of
          making the card huge).
          v6.4 FIX (user report): the previous version removed the card's
          height cap, so the Faces/Shirts/Pants card grew as tall as its
          whole item list (gigantic). The card now has the EXACT SAME
          height as the avatar preview (the shared AVATAR_PREVIEW_HEIGHT
          clamp), and only the list INSIDE it scrolls - both cards line up
          perfectly on every screen, and the preview itself got a bit
          taller. */}
      {/* v7.1 pass 9 (owner's spec): the avatar tab now lays out the same
          on mobile as on desktop - the 3D preview sits BESIDE the items
          list, not stacked on top of it. The app forces landscape on
          phones, so there is enough width for the two-column split at
          every size. grid-cols-1 (single column) is gone; col-span-2/3
          apply unconditionally instead of only at lg. */}
      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-2">
          <Avatar3DEditor avatar={user.avatar} previewAvatar={localAvatar} />
        </div>
        <Card
          className={`wb-card col-span-3 flex flex-col overflow-hidden ${isGuest ? "opacity-60 pointer-events-none" : ""}`}
          style={{ height: AVATAR_PREVIEW_HEIGHT }}
          data-testid="wb-avatar-items-card"
        >
          <CardContent className="p-3 flex flex-col flex-1 min-h-0">
            {isGuest && <p className="text-[11px] text-[var(--wb-text-muted)] mb-2 font-semibold">Preview only.</p>}
            <Tabs value={avatarTab} onValueChange={setAvatarTab}>
              <TabsList className="wb-tabs w-full h-9">
                <TabsTrigger value="skin" className="flex-1 text-xs font-bold">Skin</TabsTrigger>
                <TabsTrigger value="face" className="flex-1 text-xs font-bold">Faces</TabsTrigger>
                <TabsTrigger value="shirt" className="flex-1 text-xs font-bold">Shirts</TabsTrigger>
                <TabsTrigger value="pants" className="flex-1 text-xs font-bold">Pants</TabsTrigger>
              </TabsList>
            </Tabs>
            {avatarTab === "skin" && (
              <div className="mt-3 flex-1 min-h-0 overflow-y-auto wb-scroll">
                <div className="grid grid-cols-5 gap-2">
                  {SKIN_COLORS.map(({ name, color }) => (
                    <button key={color} onClick={() => { playClickSound(); setLocalAvatar({ ...localAvatar, skin: color }); }}
                      className={`flex flex-col items-center p-1.5 rounded-lg transition-all border-2 ${localAvatar.skin === color ? "border-[#241e63] bg-[#ffc93c] shadow-[0_2px_0_#241e63]" : "border-transparent hover:border-[#d9d2f5] hover:bg-[var(--wb-card-2)]"}`}>
                      <div className="w-8 h-8 rounded-md border-2 border-[#241e63]" style={{ backgroundColor: color }} />
                      <span className="text-[11px] font-bold text-[var(--wb-text-secondary)] mt-1 truncate w-full text-center leading-tight">{name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* SIMPLE MODE: shop-style item cards (see component comment) */}
            {avatarTab === "face" && itemGrid("face")}
            {avatarTab === "shirt" && itemGrid("shirt")}
            {avatarTab === "pants" && itemGrid("pants")}
          </CardContent>
        </Card>
      </div>
      {detailItem && (
        <ItemDetailPopup
          item={detailItem}
          onClose={() => setDetailItem(null)}
          owned={user.items_owned.includes(detailItem.id)}
          canAfford
        />
      )}
    </div>
  );
}
