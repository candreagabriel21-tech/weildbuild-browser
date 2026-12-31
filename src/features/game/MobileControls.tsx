"use client";
// WeildBuild client, game: touch controls.
// A joystick (bottom left) for movement and a jump button (bottom right). Only shown on touch devices.

import { useRef, useState } from "react";

const SIZE = 120;

export function MobileControls({ onChange }: { onChange: (x: number, y: number, jump: boolean) => void }) {
  const stick = useRef<{ x: number; y: number } | null>({ x: 0, y: 0 });
  const jumping = useRef(false);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [jumpHeld, setJumpHeld] = useState(false);

  const update = (next: { x: number; y: number } | null, jump: boolean) => {
    stick.current = next;
    jumping.current = jump;
    const k = next ?? { x: 0, y: 0 };
    setKnob(k);
    setJumpHeld(jump);
    onChange(k.x, -k.y, jump);
  };

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + SIZE / 2;
    const cy = rect.top + SIZE / 2;
    let dx = (e.clientX - cx) / (SIZE / 2);
    let dy = (e.clientY - cy) / (SIZE / 2);
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    update({ x: dx, y: dy }, jumping.current);
  };

  return (
    <>
      <div
        className="pointer-events-auto absolute bottom-6 left-6 rounded-full"
        style={{ width: SIZE, height: SIZE, background: "rgba(255,255,255,0.12)", border: "2px solid rgba(255,255,255,0.35)", touchAction: "none" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons) move(e);
        }}
        onPointerUp={() => update(null, jumping.current)}
        onPointerCancel={() => update(null, jumping.current)}
      >
        <div className="absolute rounded-full" style={{ width: 48, height: 48, left: SIZE / 2 - 24 + knob.x * 36, top: SIZE / 2 - 24 + knob.y * 36, background: "rgba(255,255,255,0.55)" }} />
      </div>
      <div
        className="pointer-events-auto absolute bottom-8 right-8 flex items-center justify-center rounded-full font-bold text-white"
        style={{ width: 76, height: 76, background: jumpHeld ? "#2f6fe4" : "rgba(74,134,232,0.75)", border: "2px solid rgba(255,255,255,0.5)", touchAction: "none", userSelect: "none" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          update(stick.current, true);
        }}
        onPointerUp={() => update(stick.current, false)}
        onPointerCancel={() => update(stick.current, false)}
      >
        JUMP
      </div>
    </>
  );
}
