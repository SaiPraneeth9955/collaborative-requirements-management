import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Session, User } from './models';
import { DomainError } from './domain';

const scrypt = promisify(scryptCallback);
const ttl = 8 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const allowedOrigin = process.env.CRM_WEB_ORIGIN ?? 'http://localhost:3000';
export const sessionCookie = 'crm_session';

export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [salt, key] = stored.split(':');
  if (!salt || !/^[a-f0-9]{128}$/.test(key ?? '')) return false;
  const actual = await scrypt(password, salt, 64) as Buffer;
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

export async function login(email: string, password: string) {
  const user = await User.findOne({ email: email.toLowerCase() });
  const check = user?.passwordHash ?? '00000000000000000000000000000000:' + '0'.repeat(128);
  if (!(await verifyPassword(password, check)) || !user) throw new DomainError(401, 'Invalid credentials');
  const token = randomBytes(32).toString('hex');
  const csrf = randomBytes(32).toString('hex');
  await Session.create({ tokenHash: digest(token), user: user.key, csrf, expires: new Date(Date.now() + ttl) });
  return { token, csrf, user: { key: user.key, name: user.name, email: user.email } };
}

export function readToken(cookie: string | undefined) {
  const value = /(?:^|;\s*)crm_session=([a-f0-9]{64})(?:;|$)/.exec(cookie ?? '')?.[1];
  if (!value) throw new DomainError(401, 'Authentication required');
  return value;
}

export async function authenticate(cookie: string | undefined) {
  const token = readToken(cookie);
  const session = await Session.findOne({ tokenHash: digest(token), expires: { $gt: new Date() } });
  if (!session) throw new DomainError(401, 'Session expired');
  return session;
}

export async function logout(cookie: string | undefined) {
  await Session.deleteOne({ tokenHash: digest(readToken(cookie)) });
}

export const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.CRM_SECURE_COOKIE === 'true', maxAge: ttl, path: '/' };
