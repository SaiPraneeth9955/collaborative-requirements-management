import { z } from 'zod';

export const protocolVersion = 1;
export const maxUpdateBytes = 64 * 1024;
export const maxStateBytes = 2 * 1024 * 1024;
export const controlSchema = z.discriminatedUnion('type', [
  z.object({ version: z.literal(1), type: z.literal('subscribe'), tenant: z.uuid(), document: z.uuid() }).strict(),
  z.object({ version: z.literal(1), type: z.literal('presence'), block: z.uuid().nullable() }).strict(),
]);

export const frame = { vector: 1, update: 2, state: 3 } as const;
export function encodeFrame(type: number, bytes: Uint8Array, identity?: string) {
  const header = identity ? new TextEncoder().encode(identity) : new Uint8Array();
  const output = new Uint8Array(1 + header.length + bytes.length);
  output[0] = type; output.set(header, 1); output.set(bytes, 1 + header.length);
  return output;
}

export function parseClientFrame(bytes: Uint8Array) {
  const type = bytes[0];
  if (type === frame.vector && bytes.length <= 65537) return { type, bytes: bytes.slice(1) } as const;
  if (type === frame.update && bytes.length > 37 && bytes.length <= maxUpdateBytes + 37) {
    const identity = z.uuid().parse(new TextDecoder().decode(bytes.slice(1, 37)));
    return { type, identity, bytes: bytes.slice(37) } as const;
  }
  throw Error('Invalid binary frame');
}
