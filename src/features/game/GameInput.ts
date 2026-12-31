"use client";
// WeildBuild client, game: input.
// Turns keyboard, mouse and touch into the session's input each frame. Pointer lock (click the view)
// orbits the camera; while chat is open movement is suspended; keys are tracked by code so keyboard
// layouts do not matter. Plain class: the game loop owns one and calls sample() every frame.

import { useCallback, useEffect, useState, type RefObject } from "react";
import type { SessionInput } from "@/engine/session/GameSession";

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

export class GameInput {
  private keys = new Set<string>();
  private touch = { x: 0, y: 0, jump: false };
  private lookDx = 0;
  private lookDy = 0;
  private zoomPixels = 0;
  /** True while a text field has focus (chat): keys go to the field, not to the character. */
  suspended = false;

  /** Start listening on window. Returns the function that stops. */
  attach(): () => void {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      this.keys.add(e.code);
    };
    const up = (e: KeyboardEvent) => this.keys.delete(e.code);
    const blur = () => this.keys.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      this.keys.clear();
    };
  }

  /** Mouse movement while the pointer is locked. */
  addLook(dx: number, dy: number): void {
    this.lookDx += dx;
    this.lookDy += dy;
  }

  addZoom(pixels: number): void {
    this.zoomPixels += pixels;
  }

  setTouch(x: number, y: number, jump: boolean): void {
    this.touch = { x: clamp(x), y: clamp(y), jump };
  }

  /** Codes of the keys currently held (for scripts). */
  pressedKeys(): string[] {
    return [...this.keys];
  }

  /** Forget every held key (after an error, a dialog, or opening chat). */
  clear(): void {
    this.keys.clear();
    this.touch = { x: 0, y: 0, jump: false };
  }

  /** The input for this frame. Look and zoom deltas are handed over (reset to zero). */
  sample(): SessionInput {
    const k = this.keys;
    const t = this.touch;
    const input: SessionInput = this.suspended
      ? { forward: 0, strafe: 0, jump: false, sprint: false, lookDx: 0, lookDy: 0, zoom: 0 }
      : {
          forward: clamp((k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0) + t.y),
          strafe: clamp((k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) + t.x),
          jump: k.has("Space") || t.jump,
          sprint: k.has("ShiftLeft") || k.has("ShiftRight"),
          lookDx: this.lookDx,
          lookDy: this.lookDy,
          zoom: this.zoomPixels,
        };
    this.lookDx = 0;
    this.lookDy = 0;
    this.zoomPixels = 0;
    return input;
  }
}

/** Pointer lock for a view element: `locked` tells the HUD whether to show "click to look". */
export function usePointerLock(ref: RefObject<HTMLElement | null>): { locked: boolean; request: () => void; release: () => void } {
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    const check = () => setLocked(document.pointerLockElement === ref.current);
    document.addEventListener("pointerlockchange", check);
    return () => document.removeEventListener("pointerlockchange", check);
  }, [ref]);
  const request = useCallback(() => {
    ref.current?.requestPointerLock?.();
  }, [ref]);
  const release = useCallback(() => {
    if (document.pointerLockElement) document.exitPointerLock();
  }, []);
  return { locked, request, release };
}
