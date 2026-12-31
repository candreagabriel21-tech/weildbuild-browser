'use client';
// Demo route: /welu2
import { useState } from 'react';
import WeLu2Canvas from '@/components/welu2/WeLu2Canvas';

const SCENES = [['notfound', '404 page'], ['panorama', 'Sign-in panorama'], ['loading', 'Studio loading']] as const;

export default function Page() {
  const [scene, setScene] = useState<string>('panorama');
  return (
    <main style={{ position: 'fixed', inset: 0 }}>
      <WeLu2Canvas key={scene} scene={scene} />
      {scene === 'panorama' && (
        <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', background: '#fff', color: '#17233b', borderRadius: 14, padding: 22, width: 'min(340px,90%)' }}>
          {/* Demo only: put your real sign-in card here. */}
          <img src="/logos/text_logo_simple.png" alt="WeildBuild" style={{ maxWidth: '100%', maxHeight: 70, display: 'block', margin: '0 auto' }} />
        </div>
      )}
      <nav style={{ position: 'absolute', bottom: 12, left: 0, right: 0, display: 'flex', gap: 8, justifyContent: 'center' }}>
        {SCENES.map(([id, label]) => (
          <button key={id} onClick={() => setScene(id)} style={{ padding: '8px 14px', borderRadius: 10, background: scene === id ? '#ffbf1f' : '#fff', color: '#17233b', fontWeight: 600 }}>{label}</button>
        ))}
      </nav>
    </main>
  );
}
