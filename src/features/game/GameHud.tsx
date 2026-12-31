"use client";
// WeildBuild client, game: HUD.
// Everything drawn over the view: the game name and players, the chat, script messages, touch controls
// and the "click to look" hint. Pointer events reach the HUD only where it has something to click.

import { useEffect, useRef, useState } from "react";
import { Button } from "@/features/shared/ui";
import type { GameInput } from "./GameInput";
import { MobileControls } from "./MobileControls";

export interface HudState {
  players: Array<{ id: string; username: string; isAuthority: boolean }>;
  chat: Array<{ id: string; username: string; message: string }>;
  logs: Array<{ id: string; kind: "info" | "warn" | "error"; text: string }>;
  grounded: boolean;
  inWater: boolean;
  occluded: boolean;
}

interface Props {
  name: string;
  state: HudState;
  chatOpen: boolean;
  onChatOpen(open: boolean): void;
  onChatSend(text: string): void;
  onLeave(): void;
  input: GameInput;
  onTouch(x: number, y: number, jump: boolean): void;
}

const LOG_COLOR = { info: "#dfe6f2", warn: "#ffd166", error: "#ff6b6b" } as const;

export function GameHud({ name, state, chatOpen, onChatOpen, onChatSend, onLeave, input, onTouch }: Props) {
  const [locked, setLocked] = useState(false);
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState("");
  const chatBox = useRef<HTMLInputElement>(null);
  const hasTouch = typeof window !== "undefined" && "ontouchstart" in window;

  useEffect(() => {
    const check = () => {
      const l = document.pointerLockElement !== null;
      setLocked(l);
      if (!l) input.clear();
    };
    document.addEventListener("pointerlockchange", check);
    return () => document.removeEventListener("pointerlockchange", check);
  }, [input]);

  useEffect(() => {
    if (chatOpen) chatBox.current?.focus();
  }, [chatOpen]);

  const submit = () => {
    const text = draft.trim();
    if (text) onChatSend(text);
    setDraft("");
    onChatOpen(false);
  };

  return (
    <div className="pointer-events-none absolute inset-0 font-[Arial] text-[13px] text-white">
      {/* Top bar */}
      <div className="absolute left-0 right-0 top-0 flex items-center gap-3 px-3 py-2" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.55), rgba(0,0,0,0))" }}>
        <span className="truncate text-[14px] font-bold" style={{ textShadow: "0 1px 2px #000" }}>{name}</span>
        <span className="text-[12px]" style={{ color: "#cfd8e6", textShadow: "0 1px 2px #000" }}>
          {state.players.length + 1} player{state.players.length === 0 ? "" : "s"}
          {state.players.length > 0 && ` · ${state.players.map((p) => p.username).join(", ")}`}
        </span>
        <div className="pointer-events-auto ml-auto flex gap-1">
          {!locked && !hasTouch && <Button variant="blue" className="wb-btn-sm" onClick={() => input && document.querySelector("canvas")?.requestPointerLock()}>Click to look</Button>}
          <Button variant="gray" className="wb-btn-sm" onClick={() => { if (document.pointerLockElement) document.exitPointerLock(); setMenu(true); }}>Menu</Button>
        </div>
      </div>

      {/* Status line */}
      <div className="absolute left-3 top-11 text-[11px]" style={{ color: "#cfd8e6", textShadow: "0 1px 2px #000" }}>
        {state.inWater ? "Swimming · hold Space to swim up" : !state.grounded ? "" : "WASD move · Space jump · Shift sprint · Enter chat · Esc menu"}
      </div>

      {/* Script messages */}
      {state.logs.length > 0 && (
        <div className="absolute right-3 top-11 flex max-w-[360px] flex-col gap-[2px] text-[11px]">
          {state.logs.slice(-6).map((l) => (
            <div key={l.id} className="px-2 py-[2px]" style={{ background: "rgba(0,0,0,0.5)", color: LOG_COLOR[l.kind] }}>{l.text}</div>
          ))}
        </div>
      )}

      {/* Chat */}
      <div className="absolute bottom-3 left-3 flex max-w-[46%] flex-col gap-[2px]">
        {state.chat.slice(-8).map((c) => (
          <div key={c.id} className="text-[12px]" style={{ textShadow: "0 1px 2px #000" }}>
            <span style={{ color: "#8ab4f8" }}>{c.username}:</span> {c.message}
          </div>
        ))}
        {chatOpen && (
          <input
            ref={chatBox}
            className="pointer-events-auto wb-input mt-1 w-[320px] px-2 py-1 text-[12px]"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => onChatOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") {
                setDraft("");
                onChatOpen(false);
              }
            }}
            placeholder="Say something…"
            maxLength={200}
          />
        )}
        {!chatOpen && <span className="text-[11px]" style={{ color: "#cfd8e6", textShadow: "0 1px 2px #000" }}>Press Enter to chat</span>}
      </div>

      {/* Touch controls */}
      {hasTouch && <MobileControls onChange={onTouch} />}

      {/* Menu (mouse released) */}
      {menu && (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.45)" }} onClick={() => setMenu(false)}>
          <div className="wb-card-2 flex flex-col gap-2 p-4" style={{ width: 300, background: "#1f232b", borderColor: "#3a3f4a" }} onClick={(e) => e.stopPropagation()}>
            <div className="text-[14px] font-bold">Paused</div>
            <div className="text-[12px]" style={{ color: "#9aa3b2" }}>The game keeps running for everyone else while this is open.</div>
            <Button variant="blue" onClick={() => setMenu(false)}>Resume</Button>
            <Button variant="red" onClick={onLeave}>Leave game</Button>
          </div>
        </div>
      )}
    </div>
  );
}
