'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild, CODE EDITOR (WEBUILD MERGE)
// ═══════════════════════════════════════════════════════════════════
// The drag-and-drop BLOCK editor was removed per the merge spec
// ("remove block coding, keep the WeLua code"). This dialog now hosts
// ONLY the WeLua editor (v7.4+) - same entry points (the ribbon "Code"
// button and the Properties "Code" button), same popup wiring, and the
// same part/game context resolution: with a part selected it edits that
// part's WeLua scripts, without one it edits the game scripts.

import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useStudioStore, isPart } from '@/lib/studio-store';
import { WeluCodeEditor } from './WeluCodeEditor';

export function CodeEditorDialog({ onClose }: { onClose: () => void }) {
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const objects = useStudioStore((s) => s.objects);

  // First selected PART wins (groups are ignored), exactly like the old
  // dialog's object mode.
  const selectedPart = useMemo(() => {
    for (const id of selectedIds) {
      const o = objects.get(id);
      if (o && isPart(o)) return o;
    }
    return null;
  }, [selectedIds, objects]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.55)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-5xl flex flex-col overflow-hidden relative"
        style={{
          height: 'min(720px, 88vh)',
          background: 'var(--wb-bg-app, #f0f0f0)',
          border: '1px solid #4d4d4d',
          boxShadow: '7px 7px 18px rgba(0,0,0,0.5)',
        }}
      >
        <WeluCodeEditor selectedPart={selectedPart} onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}
