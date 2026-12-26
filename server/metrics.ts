type Timing = { count: number; totalMs: number; maxMs: number };
const timing = (): Timing => ({ count: 0, totalMs: 0, maxMs: 0 });
export const metrics = {
  gateway: { connections: 0, connectionsOpened: 0, activeDocuments: 0, queueDepth: 0, maxQueueDepth: 0, rejectedUpdates: 0, acceptedUpdates: 0, duplicateUpdates: 0, catchUps: 0, permissionRevocations: 0, redisReady: false },
  persistence: timing(), acknowledgement: timing(), snapshots: 0, compactions: 0,
};
export function observe(metric: Timing, elapsed: number) { metric.count++; metric.totalMs += elapsed; metric.maxMs = Math.max(metric.maxMs, elapsed); }

