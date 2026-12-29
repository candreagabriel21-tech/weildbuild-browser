'use client';
// Mounts one WeLua 2 scene. <WeLu2Canvas scene="panorama" />
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { createRenderer } from '@/lib/welu2/renderer';
import { runSandbox, Port } from '@/lib/welu2/sandbox';

const MODULES = ['wb', 'character', 'nature', 'fx', 'clouds', 'clouds_map', 'world', 'panorama', 'notfound', 'loading'];
const ASSETS: Record<string, string> = {
  logo: '/logos/text_logo_simple.png',
  ...Object.fromEntries([1, 3, 8, 9, 11, 13, 20].map((n) => [`face_${n}`, `/items/faces/FACE-${n}.png`])),
};

export default function WeLu2Canvas({ scene, onButton }: { scene: string; onButton?: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef(onButton);
  button.current = onButton;

  useEffect(() => {
    const root = ref.current!;
    let cancelled = false;
    let cleanup = () => {};
    (async () => {
      const files = Object.fromEntries(await Promise.all(MODULES.map(async (m) => {
        const r = await fetch(`/welu2/${m}.lua`);
        if (!r.ok) throw new Error(`missing WeLua module ${m}`);
        return [m, await r.text()] as const;
      })));
      if (cancelled) return;
      const view = createRenderer(THREE, root, ASSETS, (id) => { box.emit({ type: 'click', id }); button.current?.(id); });
      const pointer = { x: 0, y: 0, down: false };
      const keys = new Set<string>();
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const move = (e: PointerEvent) => { pointer.x = e.clientX / window.innerWidth - 0.5; pointer.y = e.clientY / window.innerHeight - 0.5; };
      // never forward what someone types into a form field to a script
      const typing = (e: Event) => e.target instanceof HTMLElement && !!e.target.closest('input, textarea, select, [contenteditable]');
      const down = (e: KeyboardEvent) => { if (!typing(e)) { keys.add(e.key.toLowerCase()); box.emit({ type: 'key', id: e.key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'other' }); } };
      const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
      window.addEventListener('pointermove', move);
      window.addEventListener('keydown', down);
      window.addEventListener('keyup', up);
      const box = runSandbox({
        port: new Worker(new URL('../../lib/welu2/worker.ts', import.meta.url), { type: 'module' }) as unknown as Port,
        files, entry: scene, apply: view.apply,
        input: () => ({ w: root.clientWidth || 1, h: root.clientHeight || 1, px: pointer.x, py: pointer.y, down: pointer.down, keys: [...keys], still }),
      });
      let raf = requestAnimationFrame(function draw() { view.draw(); raf = requestAnimationFrame(draw); });
      cleanup = () => {
        cancelAnimationFrame(raf);
        box.stop();
        view.dispose();
        window.removeEventListener('pointermove', move);
        window.removeEventListener('keydown', down);
        window.removeEventListener('keyup', up);
      };
    })().catch((e) => console.error('[WeLua2]', e));
    return () => { cancelled = true; cleanup(); };
  }, [scene]);

  return <div ref={ref} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }} />;
}
