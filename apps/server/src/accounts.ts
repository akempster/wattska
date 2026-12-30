/**
 * Optional accounts: usernames, passwords, sign-ins and one-time codes, in accounts.json. Read afresh each
 * time, so the command line (accountCli.ts) can change it while the server runs. Only hashes of passwords,
 * session tokens and codes are kept.
 */
import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { type AccountInvite, type AccountList, type AccountUser, passwordProblem, usernameProblem } from '@wattska/core';
import type { Store } from './store.ts';

const FILE = 'accounts.json';
const SESSION_DAYS = 90;
const CODE_DAYS = 7;
const DAY = 86_400_000;

interface User extends AccountUser {
  password: string;
  createdAt: string;
  blocked?: boolean;
}
interface Session {
  hash: string;
  userId: string;
  expiresAt: string;
}
/** An invite, or (with userId) a way to set a new password. */
interface Code {
  id: string;
  hash: string;
  userId?: string;
  note?: string;
  expiresAt: string;
}
interface File {
  v: 1;
  users: User[];
  sessions: Session[];
  codes: Code[];
}

export class AccountError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
const toPublic = (u: User): AccountUser => ({ id: u.id, username: u.username, owner: u.owner });

// OWASP's scrypt setting: 64 MiB, r 8, p 2.
const N = 2 ** 16;
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { N, r: 8, p: 2, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
}
async function passwordIs(password: string, stored: string): Promise<boolean> {
  const [, salt, key] = stored.split('$');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64')), Buffer.from(key!, 'base64'));
}
/** Checked when the username doesn't exist, so that takes as long as a wrong password. */
const NOBODY = `scrypt$${randomBytes(16).toString('base64')}$${randomBytes(32).toString('base64')}`;

/** Twelve characters to type on a phone, without look-alikes (about 58 bits). */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + LETTERS[randomInt(LETTERS.length)]).join('');
const tidyCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export class Accounts {
  private readonly store: Store;
  private setupHash: string | null = null;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(store: Store) {
    this.store = store;
  }

  private read(): Promise<File> {
    return this.store.readJson<File>(FILE, { v: 1, users: [], sessions: [], codes: [] });
  }

  /** One change at a time. Nothing is written if `f` throws. */
  private change<T>(f: (a: File) => T | Promise<T>): Promise<T> {
    const go = async () => {
      const a = await this.read();
      const out = await f(a);
      const now = new Date().toISOString();
      a.sessions = a.sessions.filter((s) => s.expiresAt > now);
      a.codes = a.codes.filter((c) => c.expiresAt > now);
      await this.store.writeJson(FILE, a);
      await chmod(this.store.path(FILE), 0o600);
      return out;
    };
    const p = this.turn.then(go, go);
    this.turn = p.catch(() => {});
    return p;
  }

  async setupNeeded(): Promise<boolean> {
    return !(await this.read()).users.length;
  }

  /** A code to make the first account with, while there is none. Each call replaces the last. */
  async newSetupCode(): Promise<string | null> {
    if (!(await this.setupNeeded())) return null;
    const code = newCode();
    this.setupHash = hashOf(tidyCode(code));
    return code;
  }

  /** The same from the command line, which can't reach the running server's memory: kept in the file, as an invite. Null once there's an account. */
  async setupInvite(): Promise<string | null> {
    return (await this.setupNeeded()) ? this.invite('the owner') : null;
  }

  /** Make an account with the setup code (the owner) or an invite. */
  async create(code: string, username: string, password: string): Promise<AccountUser> {
    const problem = usernameProblem(username) ?? passwordProblem(password);
    if (problem) throw new AccountError(problem);
    const hash = hashOf(tidyCode(code));
    return this.change(async (a) => {
      const owner = !a.users.length;
      const now = new Date().toISOString();
      const invite = a.codes.find((c) => c.hash === hash && !c.userId && c.expiresAt > now);
      if (!invite && !(owner && hash === this.setupHash)) throw new AccountError('that code is not valid, or was already used', 403);
      if (a.users.some((u) => u.username === username)) throw new AccountError('that username is taken', 409);
      const user: User = { id: randomUUID(), username, owner, password: await hashPassword(password), createdAt: now };
      a.users.push(user);
      a.codes = a.codes.filter((c) => c !== invite);
      if (owner) this.setupHash = null;
      return toPublic(user);
    });
  }

  async checkPassword(username: string, password: string): Promise<AccountUser | null> {
    const u = (await this.read()).users.find((x) => x.username === username);
    const ok = await passwordIs(password.slice(0, 1024), u?.password ?? NOBODY);
    return u && ok && !u.blocked ? toPublic(u) : null;
  }

  /** Set a password; every sign-in but `keep` ends. */
  async setPassword(userId: string, password: string, keep?: string): Promise<void> {
    const problem = passwordProblem(password);
    if (problem) throw new AccountError(problem);
    await this.change(async (a) => {
      a.users.find((u) => u.id === userId)!.password = await hashPassword(password);
      a.sessions = a.sessions.filter((s) => s.userId !== userId || (!!keep && s.hash === hashOf(keep)));
    });
  }

  /** Set a new password with a code from the owner or the command line. */
  async resetPassword(code: string, password: string): Promise<AccountUser> {
    const problem = passwordProblem(password);
    if (problem) throw new AccountError(problem);
    const hash = hashOf(tidyCode(code));
    return this.change(async (a) => {
      const c = a.codes.find((x) => x.hash === hash && x.userId && x.expiresAt > new Date().toISOString());
      const u = c && a.users.find((x) => x.id === c.userId && !x.blocked);
      if (!u) throw new AccountError('that code is not valid, or was already used', 403);
      u.password = await hashPassword(password);
      a.codes = a.codes.filter((x) => x.userId !== u.id);
      a.sessions = a.sessions.filter((s) => s.userId !== u.id);
      return toPublic(u);
    });
  }

  // ------------------------------------------------------------ sign-ins
  async startSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.change((a) => void a.sessions.push({ hash: hashOf(token), userId, expiresAt: new Date(Date.now() + SESSION_DAYS * DAY).toISOString() }));
    return token;
  }

  /** Who a session token belongs to. `renewed`: it was put off again, so its cookie should be too. */
  async sessionUser(token: string | undefined): Promise<{ user: AccountUser; renewed: boolean } | null> {
    if (!token) return null;
    const hash = hashOf(token);
    const a = await this.read();
    const s = a.sessions.find((x) => x.hash === hash);
    const left = s ? Date.parse(s.expiresAt) - Date.now() : 0;
    const u = left > 0 ? a.users.find((x) => x.id === s!.userId && !x.blocked) : undefined;
    if (!u) return null;
    // It lasts from the last use, written at most once a day.
    const renewed = left < (SESSION_DAYS - 1) * DAY;
    if (renewed)
      await this.change((b) => {
        const t = b.sessions.find((x) => x.hash === hash);
        if (t) t.expiresAt = new Date(Date.now() + SESSION_DAYS * DAY).toISOString();
      });
    return { user: toPublic(u), renewed };
  }

  endSession(token: string): Promise<void> {
    return this.change((a) => void (a.sessions = a.sessions.filter((s) => s.hash !== hashOf(token))));
  }

  // ------------------------------------------------------------ the owner's part
  async list(): Promise<AccountList> {
    const a = await this.read();
    const now = new Date().toISOString();
    const invites: AccountInvite[] = a.codes.filter((c) => !c.userId && c.expiresAt > now).map((c) => ({ id: c.id, note: c.note ?? null, expiresAt: c.expiresAt }));
    return { riders: a.users.map((u) => ({ ...toPublic(u), blocked: !!u.blocked })), invites };
  }

  async invite(note?: string): Promise<string> {
    const code = newCode();
    const n = note?.trim().slice(0, 60);
    await this.change((a) => void a.codes.push({ id: randomUUID(), hash: hashOf(tidyCode(code)), ...(n ? { note: n } : {}), expiresAt: new Date(Date.now() + CODE_DAYS * DAY).toISOString() }));
    return code;
  }

  cancelInvite(id: string): Promise<void> {
    return this.change((a) => void (a.codes = a.codes.filter((c) => c.id !== id || !!c.userId)));
  }

  /** A code for someone who has forgotten their password. Null: no such rider. */
  resetCode(find: (u: AccountUser) => boolean): Promise<string | null> {
    return this.change((a) => {
      const u = a.users.find(find);
      if (!u) return null;
      const code = newCode();
      a.codes = a.codes.filter((c) => c.userId !== u.id);
      a.codes.push({ id: randomUUID(), hash: hashOf(tidyCode(code)), userId: u.id, expiresAt: new Date(Date.now() + CODE_DAYS * DAY).toISOString() });
      return code;
    });
  }

  /** Stop someone signing in, or let them again. Their data stays. False: no such rider, or the owner. */
  setBlocked(id: string, blocked: boolean): Promise<boolean> {
    return this.change((a) => {
      const u = a.users.find((x) => x.id === id && !x.owner);
      if (!u) return false;
      u.blocked = blocked;
      if (blocked) a.sessions = a.sessions.filter((s) => s.userId !== id);
      return true;
    });
  }
}
