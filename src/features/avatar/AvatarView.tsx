"use client";
// WeildBuild client, feature: avatar (view). Try items on a live 3D preview, then save.

import { useEffect, useState } from "react";
import { useAvatar, SKIN_TONES, faceUrl, itemColor } from "./avatarStore";
import { useAuth } from "@/features/auth/authStore";
import { Card, Button, Tag, Loading } from "@/features/shared/ui";
import { CharacterPreview } from "@/features/shared/Character";
import { usePlatform } from "@/platform/errors";

type Tab = "skin" | "faces" | "shirts" | "pants";

export function AvatarView() {
  const user = useAuth((s) => s.user);
  const items = useAvatar((s) => s.items);
  const loaded = useAvatar((s) => s.loaded);
  const draft = useAvatar((s) => s.draft);
  const setDraft = useAvatar((s) => s.setDraft);
  const resetDraft = useAvatar((s) => s.resetDraft);
  const save = useAvatar((s) => s.save);
  const load = useAvatar((s) => s.load);
  const toast = usePlatform((s) => s.toast);
  const [tab, setTab] = useState<Tab>("skin");

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    resetDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.username]);

  if (!user) return null;
  const owned = new Set(user.items_owned);
  const dirty = JSON.stringify(draft) !== JSON.stringify({ skin: user.avatar.skin, face: user.avatar.face, shirt: user.avatar.shirt, left_leg: user.avatar.left_leg, right_leg: user.avatar.right_leg });

  const list = items.filter((i) => (tab === "faces" ? i.item_type === "face" : tab === "shirts" ? i.item_type === "shirt" : tab === "pants" ? i.item_type === "pants" : false));

  return (
    <div className="grid gap-3 md:grid-cols-[320px_1fr]">
      <Card title="Your Avatar">
        <div className="p-2">
          <CharacterPreview avatar={draft} height={360} />
          <div className="mt-2 flex gap-2">
            <Button variant="green" className="flex-1" disabled={user.is_guest || !dirty} onClick={() => void save().then((e) => (e ? null : toast("success", "Avatar saved")))}>Save Changes</Button>
            <Button variant="gray" onClick={resetDraft} disabled={!dirty}>Revert</Button>
          </div>
          {user.is_guest && <p className="mt-2 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Guests can&apos;t change their avatar.</p>}
        </div>
      </Card>
      <div className="flex flex-col gap-3">
        <div className="wb-tabs grid grid-cols-4">
          {(["skin", "faces", "shirts", "pants"] as Tab[]).map((t) => (
            <button key={t} type="button" className={`wb-nav-btn ${tab === t ? "wb-active" : ""}`} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
        <Card>
          {!loaded ? <Loading /> : tab === "skin" ? (
            <div className="flex flex-wrap gap-2 p-2">
              {SKIN_TONES.map((c) => (
                <button key={c} type="button" title={c} onClick={() => setDraft({ skin: c })} className="h-10 w-10" style={{ background: c, border: draft.skin === c ? "3px solid var(--wb-blue)" : "1px solid var(--wb-border)" }} aria-label={`Skin ${c}`} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2 p-2 sm:grid-cols-4 lg:grid-cols-6">
              {list.map((i) => {
                const wearing = (tab === "faces" && draft.face === i.id) || (tab === "shirts" && draft.shirt === i.id) || (tab === "pants" && (draft.left_leg === i.id || draft.right_leg === i.id));
                const isOwned = owned.has(i.id) || i.price === 0;
                const url = faceUrl(i.data ? i.id : null);
                return (
                  <button key={i.id} type="button" className={`wb-card-2 flex flex-col items-center gap-1 p-2 ${isOwned ? "" : "opacity-60"}`} onClick={() => (tab === "faces" ? setDraft({ face: i.id }) : tab === "shirts" ? setDraft({ shirt: i.id }) : setDraft({ left_leg: i.id, right_leg: i.id }))} disabled={!isOwned} title={i.description}>
                    {url ? <img src={url} alt="" width={48} height={48} /> : <div className="h-12 w-12" style={{ background: itemColor(i.id, i.color) }} />}
                    <span className="text-[11px] leading-tight">{i.display_name}</span>
                    {wearing ? <Tag tone="green">Wearing</Tag> : !isOwned ? <Tag tone="yellow">{i.price} WeBuy</Tag> : null}
                  </button>
                );
              })}
            </div>
          )}
        </Card>
        <p className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Faces: {items.filter((i) => i.item_type === "face").length} · Shirts: {items.filter((i) => i.item_type === "shirt").length} · Pants: {items.filter((i) => i.item_type === "pants").length}</p>
      </div>
    </div>
  );
}
