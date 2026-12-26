import React from 'react';
import { AbsoluteFill, Composition, OffthreadVideo, registerRoot, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Caption } from '@remotion/captions';

type Scene = { startMs: number; title: string; caption: string; actor: 'a' | 'b' | 'both' };
type Props = { scenes: Scene[]; durationMs: number };
const fps = 30;
const colors = { ink: '#29303b', accent: '#334b9a', paper: '#f5f3ef', wash: '#e8ecf7', line: '#d9dce5' };
const footage = { a: 'morgan.webm', b: 'samira.webm' };

function Panel({ actor, large }: { actor: 'a' | 'b'; large?: boolean }) {
  return <div style={{ display: 'flex', flexDirection: 'column', width: large ? 1080 : 900, gap: 12, alignItems: 'stretch' }}>
    <div style={{ display: 'flex', alignItems: 'center', fontSize: 24, color: colors.accent, fontWeight: 700, gap: 12 }}><span style={{ display: 'grid', placeItems: 'center', width: 40, height: 40, borderRadius: '50%', background: colors.wash }}>{actor === 'a' ? 'ME' : 'SC'}</span>{actor === 'a' ? 'Morgan Ellis' : 'Samira Chen'}<span style={{ color: '#59616e', fontSize: 18, fontWeight: 400, marginLeft: 'auto' }}>Independent browser</span></div>
    <div style={{ background: 'white', border: `2px solid ${colors.line}`, padding: 3 }}><OffthreadVideo src={staticFile(`demo-source/${footage[actor]}`)} muted style={{ width: '100%', height: 'auto', display: 'block' }} /></div>
  </div>;
}

const notes: Record<string, [string, string]> = {
  'Offline continuity': ['Local state', 'An offline edit stays in the local replica and pending identity queue. It has no durable receipt yet.'],
  'Offline reload': ['Storage boundary', 'The cached application shell contains no private requirement data. IndexedDB restores the explicitly scoped local document.'],
  'Anchored feedback': ['Separate domain record', 'The comment references the requirement UUID and relative Yjs position. It can become orphaned if its anchor disappears.'],
  'Freeze an immutable review': ['Review identity', 'Store the authoritative update sequence, encoded CRDT snapshot and deterministic canonical hash.'],
  'Independent approval': ['Exact revision', 'The reviewer must be authorized, independent and supply the matching snapshot identity and content hash.'],
  'Publish a release baseline': ['Publication invariant', 'The baseline records the approved snapshot. Subsequent draft mutations cannot change that immutable artifact.'],
  'Compare before and after': ['Structured change', 'Stable requirement IDs identify added, removed and modified fields across the selected revisions.'],
};

function Demo({ scenes, durationMs }: Props) {
  const frame = useCurrentFrame(); const config = useVideoConfig(); const ms = frame / config.fps * 1000;
  const benchmark = ms >= durationMs;
  const current = scenes.findLast(scene => scene.startMs <= ms) ?? scenes[0];
  const index = Math.max(0, scenes.indexOf(current));
  const captions: Caption[] = scenes.map((scene, i) => ({ text: scene.caption, startMs: scene.startMs, endMs: scenes[i + 1]?.startMs ?? durationMs, timestampMs: null, confidence: null }));
  const caption = captions.find(item => ms >= item.startMs && ms < item.endMs);
  return <AbsoluteFill style={{ background: colors.paper, color: colors.ink, fontFamily: 'Arial, sans-serif', padding: '36px 40px 24px', gap: 20 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `2px solid ${colors.line}`, paddingBottom: 18 }}><div style={{ fontFamily: 'Georgia, serif', fontSize: 36 }}>Requirements Management <span style={{ color: colors.accent }}>· Engineering demonstration</span></div><div style={{ fontSize: 20, color: '#59616e' }}>{benchmark ? 'RECORDED TEST EVIDENCE' : 'RECORDED APPLICATION FOOTAGE'}</div></div>
    {benchmark ? <div style={{ flex: 1, padding: 55, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      <div style={{ fontSize: 23, letterSpacing: 2, color: colors.accent, fontWeight: 700 }}>SUSTAINED DUAL-GATEWAY WORKLOAD</div><h1 style={{ font: '72px Georgia', margin: '20px 0 34px' }}>900 of 900 updates reached all peers</h1>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 20 }}>{[['10','independent clients'],['3 × 30s','measurement windows'],['634.7–714.2 ms','peer-visible p95 range']].map(([value,label]) => <div key={label} style={{ borderTop: `3px solid ${colors.accent}`, paddingTop: 18 }}><div style={{ fontSize: 48, fontWeight: 700 }}>{value}</div><div style={{ fontSize: 24, color: '#59616e', marginTop: 10 }}>{label}</div></div>)}</div>
      <p style={{ fontSize: 27, lineHeight: 1.55, maxWidth: 1250, marginTop: 40 }}>Recorded measurements from the optimized two-process WebSocket fixture, after 10-second warmups. During a separate Redis-pause test, MongoDB reconciliation recovered missed notifications.</p>
      <p style={{ fontSize: 20, color: '#59616e' }}>Source: evidence/sustained-dual.json and evidence/dual-gateway.json</p>
    </div> : <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}><b style={{ fontSize: 22, color: colors.accent }}>{String(index + 1).padStart(2, '0')}</b><h1 style={{ fontFamily: 'Georgia, serif', fontSize: 40, fontWeight: 500, margin: 0 }}>{current?.title ?? 'Collaborative requirements'}</h1></div>
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 22, flex: 1, minHeight: 0 }}>
        {current?.actor === 'both' || !current ? <><Panel actor="a"/><Panel actor="b"/></> : <><Panel actor={current.actor} large/><div style={{ width: 500, padding: 28, borderLeft: `3px solid ${colors.accent}` }}><div style={{ fontSize: 20, color: colors.accent, letterSpacing: 1.5, fontWeight: 700 }}>ENGINEERING DETAIL</div><div style={{ font: '40px Georgia', lineHeight: 1.28, marginTop: 20 }}>{notes[current.title]?.[0] ?? 'Requirements collaboration'}</div><p style={{ fontSize: 25, lineHeight: 1.5 }}>{notes[current.title]?.[1] ?? current.caption}</p></div></>}
      </div>
      <div style={{ background: colors.ink, color: 'white', padding: '18px 26px', fontSize: 29, lineHeight: 1.34, minHeight: 82, display: 'flex', alignItems: 'center' }}>{caption?.text ?? 'Opening authenticated requirements workspaces.'}</div>
    </>}
    <div style={{ height: 5, background: colors.line }}><div style={{ height: '100%', background: colors.accent, width: `${Math.min(100, frame / config.durationInFrames * 100)}%` }}/></div>
  </AbsoluteFill>;
}

registerRoot(() => <Composition id="EngineeringDemo" component={Demo} width={1920} height={1080} fps={fps} durationInFrames={fps * 94} defaultProps={{ scenes: [], durationMs: 86000 } as Props} calculateMetadata={({ props }) => ({ durationInFrames: Math.ceil((props.durationMs + 8000) / 1000 * fps) })} />);
