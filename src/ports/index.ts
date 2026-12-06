// Interfaces business code depends on. Adapters live in src/adapters; src/platform/* wires them (PLAN.md §5).
import type { BatchItem } from 'drizzle-orm/batch';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type * as schema from '../db/schema.ts';

/** Drizzle database (D1 or libSQL). `batch` runs all statements in one transaction. */
export type Db = BaseSQLiteDatabase<'async', unknown, typeof schema> & {
  batch<U extends BatchItem<'sqlite'>, T extends Readonly<[U, ...U[]]>>(batch: T): Promise<unknown>;
};

export interface StoredFile {
  body: ReadableStream<Uint8Array>;
  contentType: string;
  size: number;
}

export interface FileStore {
  /** Returns false when `noOverwrite` is set and the key already exists. `length` is required for streams. */
  put(
    key: string,
    body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array,
    opts: { contentType: string; noOverwrite?: boolean; length?: number },
  ): Promise<boolean>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
}

export interface MailAttachment {
  filename: string;
  content: Uint8Array;
  contentType: string;
}

export interface SentMail {
  to: string[];
  cc?: string[];
  from: { email: string; name: string };
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

export interface Mailer {
  name: string;
  /** Throws MailError with a message fit to show the user when the provider refuses or cannot be reached. */
  send(mail: SentMail): Promise<{ messageId?: string }>;
}

export class MailError extends Error {
  override name = 'MailError';
}

export type Role = (typeof schema.ROLES)[number];

export interface User {
  id: string;
  /** Lower-case; recorded as the actor in the audit log. */
  email: string;
  name: string;
  role: Role;
}

export interface Authenticator {
  /** Returns the signed-in user, or null. */
  verify(req: Request): Promise<User | null>;
}

export interface Clock {
  now(): Date;
}

export interface Config {
  /** Public origin of the app, e.g. https://crm.merodream.com. Used for CSRF checks and links in emails. */
  appUrl: string;
  /** Sender of the app's own emails (sign-in links); proformas use the sender in Settings. */
  mailFrom: { email: string; name: string };
  /** Local development only: show sign-in links on the page instead of emailing them (devSignInAllowed). */
  devSignIn?: boolean;
}

export interface AppDeps {
  db: Db;
  files: FileStore;
  mailer: Mailer;
  auth: Authenticator;
  clock: Clock;
  config: Config;
}
