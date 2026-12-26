// Fault hooks are active only in a deliberately configured test process.
export function faultEnabled(boundary: string, identity: string) {
  return process.env.NODE_ENV === 'test' && process.env.CRM_FAULT_BOUNDARY === boundary && process.env.CRM_FAULT_TARGET === identity;
}

export function fault(boundary: string, identity: string) {
  if (!faultEnabled(boundary, identity)) return;
  // Synchronous output survives abrupt termination on both Windows and POSIX.
  process.stdout.write(JSON.stringify({ event: 'fault.boundary', boundary, identity }) + '\n', () => process.kill(process.pid, 'SIGKILL'));
  // Prevent the surrounding transaction or acknowledgement path from advancing.
  return new Promise<never>(() => {});
}
