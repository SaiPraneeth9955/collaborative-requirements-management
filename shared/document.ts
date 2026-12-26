import * as Y from 'yjs';
import { z } from 'zod';

export const blockKinds = ['objective', 'functional', 'acceptance', 'constraint', 'dependency', 'non-goal', 'technical'] as const;
export const priorities = ['critical', 'high', 'normal', 'low'] as const;
export const blockSchema = z.object({
  id: z.uuid(), kind: z.enum(blockKinds), rank: z.number().int().min(0).max(1_000_000_000),
  priority: z.enum(priorities), title: z.string().max(240), content: z.string().max(40_000),
}).strict();
export type Block = z.infer<typeof blockSchema>;
export const contentSchema = z.object({ version: z.literal(1), blocks: z.array(blockSchema).max(500) }).strict();
export type Content = z.infer<typeof contentSchema>;

export function insertBlock(doc: Y.Doc, block: Block) {
  const parsed = blockSchema.parse(block);
  const fields = new Y.Map<unknown>();
  fields.set('kind', parsed.kind);
  fields.set('rank', parsed.rank);
  fields.set('priority', parsed.priority);
  fields.set('title', new Y.Text(parsed.title));
  fields.set('content', new Y.Text(parsed.content));
  doc.getMap('blocks').set(parsed.id, fields);
}

export function canonicalContent(doc: Y.Doc): Content {
  const root = doc.getMap('blocks');
  if ([...doc.share.keys()].some(key => key !== 'blocks')) throw Error('Unknown document root');
  if (root.size > 500) throw Error('Too many blocks');
  const blocks: Block[] = [];
  for (const [id, value] of root) {
    if (!(value instanceof Y.Map) || value.size !== 5 || !(value.get('title') instanceof Y.Text) || !(value.get('content') instanceof Y.Text)) throw Error('Invalid block structure');
    const title = value.get('title') as Y.Text;
    const content = value.get('content') as Y.Text;
    for (const text of [title, content]) {
      if (text.toDelta().some((delta: { insert?: unknown; attributes?: unknown }) => typeof delta.insert !== 'string' || delta.attributes !== undefined)) throw Error('Only unformatted text is allowed');
    }
    const block = blockSchema.parse({ id, kind: value.get('kind'), rank: value.get('rank'), priority: value.get('priority'), title: title.toString(), content: content.toString() });
    blocks.push(block);
  }
  blocks.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return contentSchema.parse({ version: 1, blocks });
}

export function compareRevisions(before: Content, after: Content) {
  const left = new Map(before.blocks.map(block => [block.id, block]));
  const right = new Map(after.blocks.map(block => [block.id, block]));
  return {
    added: after.blocks.filter(block => !left.has(block.id)),
    removed: before.blocks.filter(block => !right.has(block.id)),
    modified: after.blocks.flatMap(block => {
      const previous = left.get(block.id);
      if (!previous) return [];
      const fields = (['kind', 'rank', 'priority', 'title', 'content'] as const).filter(field => previous[field] !== block[field]);
      return fields.length ? [{ id: block.id, fields, before: previous, after: block }] : [];
    }),
  };
}
