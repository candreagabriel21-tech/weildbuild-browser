// MobileControls - the on-screen joystick / D-pad + action buttons shown on
// touch devices during play (rendered by GamePlayer, re-exported by
// StudioPlayViewport).
//
// This file used to hold the legacy GameWorld renderer with its own camera,
// physics and player avatars. None of that was rendered any more (the studio
// play viewport is the one game renderer), so it is gone: the platform has
// exactly one camera system (lib/game-engine/camera-rig.ts) and one world
// renderer.

import { useEffect, useState, useRef } from "react";
import { mobileInputRef, DPAD_BTN_SIZE, DPAD_GAP } from "./shared";
import { loadMobileControlStyle, VISUAL_SETTINGS_CHANGED } from "@/lib/visual-settings";

// ==================== MOBILE CONTROLS ====================
function useMobileControlStyle(): "joystick" | "dpad" {
  const [style, setStyle] = useState<"joystick" | "dpad">(() => loadMobileControlStyle());
  useEffect(() => {
    const onChanged = () => setStyle(loadMobileControlStyle());
    window.addEventListener(VISUAL_SETTINGS_CHANGED, onChanged);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, onChanged);
  }, []);
  return style;
}

/** Big round action button (JUMP / SPRINT) with a press state. */
function MobileActionButton({
  label, icon, color, onHoldStart, onHoldEnd, testId, size = 78,
}: {
  label: string;
  icon: React.ReactNode;
  color: string;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  testId: string;
  size?: number;
}) {
  const [pressed, setPressed] = useState(false);
  const press = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    if ((e as React.TouchEvent).cancelable !== false) e.preventDefault();
    setPressed(true);
    onHoldStart();
  };
  const release = (e?: React.SyntheticEvent) => {
    if (e) e.stopPropagation();
    if (!pressed) return;
    setPressed(false);
    onHoldEnd();
  };
  return (
    <div
      data-testid={testId}
      className="absolute pointer-events-auto flex flex-col items-center justify-center select-none"
      style={{
        // 1.0.3: clears the Android gesture bar on edge-to-edge phones
        bottom: label === "JUMP" ? "calc(30px + env(safe-area-inset-bottom, 0px))" : "calc(120px + env(safe-area-inset-bottom, 0px))",
        right: "16px",
        width: size,
        height: size,
        borderRadius: "50%",
        // v2.0 retro: candy fill + chunky ink ring + hard offset shadow
        background: pressed
          ? `radial-gradient(circle, ${color} 0%, ${color}aa 100%)`
          : `radial-gradient(circle, ${color}cc 0%, ${color}77 100%)`,
        border: `3px solid #1a1a1a`,
        boxShadow: pressed
          ? `0 2px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.3)`
          : `0 5px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.22)`,
        transform: pressed ? "scale(0.92) translateY(2px)" : "scale(1)",
        transition: "transform 0.08s, background 0.12s, box-shadow 0.12s",
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        cursor: "pointer",
      }}
      onTouchStart={press}
      onTouchEnd={release}
      onTouchCancel={release}
      onMouseDown={press}
      onMouseUp={release}
      onMouseLeave={release}
    >
      {icon}
      <span className="text-[9px] font-bold mt-0.5" style={{ color: `${color}`, fontFamily: 'var(--font-display), "Trebuchet MS", sans-serif', letterSpacing: '.5px' }}>{label}</span>
    </div>
  );
}

/** Analog thumb stick. Writes normalized (-1..1) moveX / moveZ into mobileInputRef. */
function TouchJoystick() {
  const baseRef = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  const touchIdRef = useRef<number | null>(null);
  const centerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const RADIUS = 52; // max knob travel (px) - the stick itself is 130px wide

  const setMove = (dx: number, dy: number) => {
    mobileInputRef.moveX = dx;   // screen right  = move right
    mobileInputRef.moveZ = -dy;  // screen up     = move forward
  };

  const begin = (clientX: number, clientY: number, id: number | "mouse") => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    centerRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    touchIdRef.current = id === "mouse" ? -1 : id;
    setActive(true);
    move(clientX, clientY);
  };

  const move = (clientX: number, clientY: number) => {
    let dx = clientX - centerRef.current.x;
    let dy = clientY - centerRef.current.y;
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) { dx = (dx / len) * RADIUS; dy = (dy / len) * RADIUS; }
    setKnob({ x: dx, y: dy });
    setMove(dx / RADIUS, dy / RADIUS);
  };

  const end = () => {
    touchIdRef.current = null;
    setActive(false);
    setKnob({ x: 0, y: 0 });
    setMove(0, 0);
  };

  // window-level listeners while dragging so the finger can leave the base
  useEffect(() => {
    if (!active) return;
    const onTouchMove = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === touchIdRef.current) { move(t.clientX, t.clientY); }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === touchIdRef.current) end();
      }
    };
    const onMouseMove = (e: MouseEvent) => move(e.clientX, e.clientY);
    const onMouseUp = () => end();
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    window.addEventListener("touchcancel", onTouchEnd);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [active]);

  return (
    <div
      ref={baseRef}
      data-testid="wb-mobile-joystick"
      className="absolute pointer-events-auto select-none"
      style={{
        // 1.0.3: clears the Android gesture bar on edge-to-edge phones
        bottom: "calc(24px + env(safe-area-inset-bottom, 0px))",
        left: "18px",
        width: 130,
        height: 130,
        borderRadius: "50%",
        background: active
          ? "radial-gradient(circle, rgba(123,132,255,0.35) 0%, rgba(88,101,242,0.14) 78%)"
          : "radial-gradient(circle, rgba(36,30,99,0.55) 0%, rgba(24,19,68,0.45) 78%)",
        border: `2.5px solid ${active ? "#f0ad4e" : "#1a1a1a"}`,
        backdropFilter: "blur(8px)",
        boxShadow: active ? "0 4px 0 #1a1a1a, 0 0 18px rgba(123,132,255,0.35)" : "0 4px 0 #1a1a1a",
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        transition: "border-color 0.15s, background 0.15s",
      }}
      onTouchStart={(e) => {
        // v7.1 pass 9 (multi-touch): do NOT preventDefault here. touch-action:
        // none on the base already stops panning/zoom for the joystick, and
        // preventDefault on a touchstart suppresses click synthesis for the
        // WHOLE multi-touch sequence on several mobile browsers - which is
        // why tool/action buttons stopped firing while the joystick was held.
        // stopPropagation alone is enough to keep the canvas from also seeing
        // this touch.
        e.stopPropagation();
        if (touchIdRef.current === null) {
          const t = e.changedTouches[0];
          begin(t.clientX, t.clientY, t.identifier);
        }
      }}
      onMouseDown={(e) => { e.stopPropagation(); begin(e.clientX, e.clientY, "mouse"); }}
    >
      {/* direction hints */}
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" style={{ position: "absolute", top: 8, left: "50%", transform: "translateX(-50%)" }}><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></svg>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" style={{ position: "absolute", bottom: 8, left: "50%", transform: "translateX(-50%)" }}><path d="M12 5v14" /><path d="M19 12l-7 7-7-7" /></svg>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)" }}><path d="M19 12H5" /><path d="M12 19l-7-7 7-7" /></svg>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)" }}><path d="M5 12h14" /><path d="M12 5l7 7-7 7" /></svg>
      {/* the knob */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: 56,
          height: 56,
          borderRadius: "50%",
          transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))`,
          background: active
            ? "linear-gradient(135deg, #f0ad4e 0%, #f0ad4e 100%)"
            : "linear-gradient(135deg, rgba(123,132,255,0.95) 0%, rgba(88,101,242,0.8) 100%)",
          border: "2.5px solid #1a1a1a",
          boxShadow: active ? "0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.3)" : "0 4px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.2)",
          transition: active ? "none" : "transform 0.18s ease, background 0.18s",
          touchAction: "none",
        }}
      />
    </div>
  );
}

export function MobileControls() {
  const style = useMobileControlStyle();

  // D-pad state (direction buttons held)
  const [pressedDirs, setPressedDirs] = useState<Set<string>>(new Set());

  const setDir = (dir: string, mx: number, mz: number) => {
    mobileInputRef.moveX = mx;
    mobileInputRef.moveZ = mz;
    setPressedDirs(prev => new Set(prev).add(dir));
  };

  const clearDir = (dir: string) => {
    setPressedDirs(prev => {
      const next = new Set(prev);
      next.delete(dir);
      if (next.has('up')) { mobileInputRef.moveZ = 1; }
      else if (next.has('down')) { mobileInputRef.moveZ = -1; }
      else { mobileInputRef.moveZ = 0; }
      if (next.has('left')) { mobileInputRef.moveX = -1; }
      else if (next.has('right')) { mobileInputRef.moveX = 1; }
      else { mobileInputRef.moveX = 0; }
      return next;
    });
  };

  const handleJump = () => {
    mobileInputRef.jump = true;
    setTimeout(() => { mobileInputRef.jump = false; }, 100);
  };

  const dpadBtnStyle = (dir: string): React.CSSProperties => ({
    width: DPAD_BTN_SIZE,
    height: DPAD_BTN_SIZE,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: dir === 'center' ? 8 : 10,
    // v2.0 retro: chunky ink borders + candy press state
    background: pressedDirs.has(dir)
      ? 'linear-gradient(180deg, rgba(123,132,255,0.9) 0%, rgba(88,101,242,0.7) 100%)'
      : 'linear-gradient(180deg, rgba(36,30,99,0.85) 0%, rgba(24,19,68,0.85) 100%)',
    border: '2.5px solid #1a1a1a',
    boxShadow: pressedDirs.has(dir)
      ? '0 1px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.25)'
      : '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,0.1)',
    touchAction: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    cursor: 'pointer',
    transition: 'background 0.1s, border-color 0.1s, box-shadow 0.1s, transform 0.1s',
    transform: pressedDirs.has(dir) ? 'translateY(2px)' : 'translateY(0)',
  });

  return (
    <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 20 }}>
      {/* Movement: joystick (default) or d-pad */}
      {style === "joystick" ? (
        <TouchJoystick />
      ) : (
        <div
          data-testid="wb-mobile-dpad"
          className="absolute pointer-events-auto"
          style={{
            // 1.0.3: clears the Android gesture bar on edge-to-edge phones
            bottom: 'calc(20px + env(safe-area-inset-bottom, 0px))',
            left: '12px',
            display: 'grid',
            gridTemplateColumns: `${DPAD_BTN_SIZE}px ${DPAD_BTN_SIZE}px ${DPAD_BTN_SIZE}px`,
            gridTemplateRows: `${DPAD_BTN_SIZE}px ${DPAD_BTN_SIZE}px ${DPAD_BTN_SIZE}px`,
            gap: DPAD_GAP,
            padding: '6px',
            borderRadius: 16,
            background: 'rgba(24, 19, 68, 0.6)',
            backdropFilter: 'blur(8px)',
            border: '2.5px solid #1a1a1a',
            boxShadow: '0 4px 0 rgba(6,4,23,.6)',
          }}
        >
          {/* Row 1: empty, UP, empty */}
          <div />
          <div
            style={dpadBtnStyle('up')}
            onTouchStart={(e) => { e.stopPropagation(); e.preventDefault(); setDir('up', 0, 1); }}
            onTouchEnd={(e) => { e.stopPropagation(); clearDir('up'); }}
            onMouseDown={() => setDir('up', 0, 1)}
            onMouseUp={() => clearDir('up')}
            onMouseLeave={() => clearDir('up')}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
          </div>
          <div />

          {/* Row 2: LEFT, center (jump), RIGHT */}
          <div
            style={dpadBtnStyle('left')}
            onTouchStart={(e) => { e.stopPropagation(); e.preventDefault(); setDir('left', -1, 0); }}
            onTouchEnd={(e) => { e.stopPropagation(); clearDir('left'); }}
            onMouseDown={() => setDir('left', -1, 0)}
            onMouseUp={() => clearDir('left')}
            onMouseLeave={() => clearDir('left')}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
          </div>
          <div
            style={dpadBtnStyle('center')}
            onTouchStart={(e) => { e.stopPropagation(); e.preventDefault(); handleJump(); }}
            onMouseDown={handleJump}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(34,197,94,0.8)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
          </div>
          <div
            style={dpadBtnStyle('right')}
            onTouchStart={(e) => { e.stopPropagation(); e.preventDefault(); setDir('right', 1, 0); }}
            onTouchEnd={(e) => { e.stopPropagation(); clearDir('right'); }}
            onMouseDown={() => setDir('right', 1, 0)}
            onMouseUp={() => clearDir('right')}
            onMouseLeave={() => clearDir('right')}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>
          </div>

          {/* Row 3: empty, DOWN, empty */}
          <div />
          <div
            style={dpadBtnStyle('down')}
            onTouchStart={(e) => { e.stopPropagation(); e.preventDefault(); setDir('down', 0, -1); }}
            onTouchEnd={(e) => { e.stopPropagation(); clearDir('down'); }}
            onMouseDown={() => setDir('down', 0, -1)}
            onMouseUp={() => clearDir('down')}
            onMouseLeave={() => clearDir('down')}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14"/><path d="M19 12l-7 7-7-7"/></svg>
          </div>
          <div />
        </div>
      )}

      {/* Action buttons (both styles): SPRINT (hold) + JUMP */}
      <MobileActionButton
        testId="wb-mobile-sprint"
        label="SPRINT"
        color="#f59e0b"
        size={66}
        icon={<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2L4.09 12.97a1 1 0 0 0 .77 1.64h3.72L9 22l8.91-10.97a1 1 0 0 0-.77-1.64h-3.72L13 2z"/></svg>}
        onHoldStart={() => { mobileInputRef.sprint = true; }}
        onHoldEnd={() => { mobileInputRef.sprint = false; }}
      />
      <MobileActionButton
        testId="wb-mobile-jump"
        label="JUMP"
        color="#22c55e"
        size={78}
        icon={<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.9)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>}
        onHoldStart={handleJump}
        onHoldEnd={() => {}}
      />
    </div>
  );
}

// ==================== SKY DOME ====================
