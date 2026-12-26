import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as Y from 'yjs';
import { canonicalContent, insertBlock } from '../shared/document';

function rng(seed: number) {
  let state = seed;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function shuffled<T>(items: T[], random: () => number) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}

describe('seeded Yjs logical convergence', () => {
  it('converges in 30 permutations across independent replicas, duplicates, reordered updates and partitions', () => {
    const samples: unknown[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      const clients = [2, 5, 10][(seed - 1) % 3];
      const random = rng(seed);
      const initial = new Y.Doc(); initial.clientID = 100;
      insertBlock(initial, { id: id(1), title: 'Checkout', content: 'Payment reference must survive reload.', kind: 'functional', priority: 'high', rank: 0 });
      insertBlock(initial, { id: id(2), title: 'Recovery', content: 'Retry using the original reference.', kind: 'acceptance', priority: 'normal', rank: 100 });
      const base = Y.encodeStateAsUpdate(initial);
      const frozen = JSON.stringify(canonicalContent(initial));
      const replicas = Array.from({ length: clients }, (_, i) => { const doc = new Y.Doc(); doc.clientID = 101 + i; doc.getMap('blocks'); Y.applyUpdate(doc, base); return doc; });
      const updates: Uint8Array[] = [];
      const operations: unknown[] = [];
      for (const [index, doc] of replicas.entries()) {
        doc.on('update', (update, origin) => { if (origin === 'local') updates.push(update); });
        doc.transact(() => {
          const root = doc.getMap<Y.Map<unknown>>('blocks');
          const block = root.get(id(1))!; const text = block.get('content') as Y.Text;
          const offset = Math.floor(random() * 12);
          text.delete(offset, 2); text.insert(offset, `[${index}]`);
          block.set('rank', index % 2 ? 200 : 0);
          if (index % 3 === 0) root.delete(id(2));
          insertBlock(doc, { id: id(1000 + index), title: `Criterion ${index}`, content: `Seed ${seed}`, kind: 'acceptance', priority: 'normal', rank: 30 + index });
          operations.push({ client: index, offset, deleteCount: 2, inserted: `[${index}]`, removedBlock: index % 3 === 0 });
        }, 'local');
      }
      const deliveries = [];
      for (const [index, doc] of replicas.entries()) {
        const order = shuffled(updates.map((_, i) => i), random);
        deliveries.push({ client: index, order, duplicate: order[0] });
        for (const i of [...order, order[0]]) Y.applyUpdate(doc, updates[i]);
      }
      // Independently merge the update set into a new and previously unconnected replica.
      const reference = new Y.Doc(); reference.getMap('blocks');
      Y.applyUpdate(reference, Y.mergeUpdates([base, ...updates]));
      const expected = canonicalContent(reference);
      const vector = Y.decodeStateVector(Y.encodeStateVector(reference));
      for (const doc of replicas) {
        expect(canonicalContent(doc)).toEqual(expected);
        expect(Y.decodeStateVector(Y.encodeStateVector(doc))).toEqual(vector);
      }
      const reconstructed = new Y.Doc(); reconstructed.getMap('blocks');
      Y.applyUpdate(reconstructed, Y.encodeStateAsUpdate(reference));
      expect(canonicalContent(reconstructed)).toEqual(expected);
      expect(JSON.stringify(canonicalContent(initial))).toEqual(frozen);
      samples.push({ seed, clients, operations, deliveries, logicalContent: expected, updates: updates.length, success: true });
      for (const doc of [...replicas, initial, reference, reconstructed]) doc.destroy();
    }
    writeFileSync('evidence/convergence-study.json', JSON.stringify({ method: 'independent in-memory replicas with partitions and reordered duplicate delivery; no gateway or DB failures in this study', samples }, null, 2));
  });
});
