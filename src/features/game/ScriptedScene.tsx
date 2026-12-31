"use client";
// WeildBuild client, game: scripted scenes.
// One WeLua script = one host (the interpreter), one renderer overlay (what it draws) and one set of
// colliders (what it makes solid). The script's HUD elements go into a layer above the view.
// A script that fails is stopped and reported; it can never take the game down with it.

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { createScriptHost, ScriptError } from "@/engine/scripting/host";
import { createRenderer } from "@/engine/scripting/renderer";
import { ScriptColliders } from "@/engine/scripting/colliders";
import { reportError } from "@/platform/errors";
import type { GameSession } from "@/engine/session/GameSession";
import type { GameInput } from "./GameInput";

let libraryPromise: Promise<string> | null = null;

/** The WeLua standard library (public/welu2/wb.lua), fetched once per page. */
export function useWbLibrary(): string | null {
  const [lib, setLib] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!libraryPromise) libraryPromise = fetch("/welu2/wb.lua").then((r) => (r.ok ? r.text() : Promise.reject(new Error(`welu2/wb.lua: HTTP ${r.status}`))));
    libraryPromise.then(
      (text) => {
        if (alive) setLib(text);
      },
      (e) => reportError("game.wbLibrary", e, "Could not load the script library")
    );
    return () => {
      alive = false;
    };
  }, []);
  return lib;
}

export function ScriptedScene({ session, input, code, lib, origin, hudRoot }: { session: GameSession; input: GameInput; code: string; lib: string; origin: { x: number; y: number; z: number }; hudRoot: HTMLElement }) {
  const group = useRef<THREE.Group>(null);
  const runtime = useRef<{ tick: (dt: number) => void; dispose: () => void } | null>(null);

  useEffect(() => {
    const overlay = group.current;
    if (!overlay) return;
    const hudLayer = document.createElement("div");
    hudLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
    hudRoot.appendChild(hudLayer);
    let host: ReturnType<typeof createScriptHost> | null = null;
    let renderer: ReturnType<typeof createRenderer> | null = null;
    let colliders: ScriptColliders | null = null;
    try {
      host = createScriptHost(code, { wb: lib }, { onLog: (m) => session.log("info", m) });
      renderer = createRenderer(THREE, hudLayer, {}, (id) => host?.emit({ type: "click", id }), overlay);
      colliders = new ScriptColliders(session.physics);
      host.run();
      const ops = host.drain();
      for (const op of ops) renderer.apply(op);
      colliders.apply(ops);
    } catch (e) {
      session.log("error", `Script: ${e instanceof Error ? e.message : String(e)}`);
      host?.dispose();
      renderer?.dispose();
      colliders?.clear();
      hudLayer.remove();
      return;
    }
    const h = host;
    const r = renderer;
    const c = colliders;
    let dead = false;
    runtime.current = {
      tick: (dt) => {
        if (dead) return;
        try {
          const v = session.viewport;
          const p = session.pointer;
          h.setInput({ w: v.w, h: v.h, px: p.x * v.w, py: p.y * v.h, down: p.down, keys: input.pressedKeys() });
          const ops = h.tick(dt, performance.now());
          for (const op of ops) r.apply(op);
          c.apply(ops);
        } catch (e) {
          dead = true;
          const message = e instanceof ScriptError ? `Script stopped: ${e.message}` : `Script stopped: ${e instanceof Error ? e.message : String(e)}`;
          session.log("error", message);
          reportError("game.script", e, message);
        }
      },
      dispose: () => {
        dead = true;
        h.dispose();
        r.dispose();
        c.clear();
        hudLayer.remove();
      },
    };
    return () => {
      runtime.current?.dispose();
      runtime.current = null;
    };
    // The script is created once per code text; session/input are read through their objects each frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, lib, hudRoot]);

  useFrame((_, delta) => runtime.current?.tick(Math.min(delta, 0.1)));

  return <group ref={group} position={[origin.x, origin.y, origin.z]} />;
}
