import type { GoogleClaims } from '../../services/google.js';
import type { User } from '../../types/index.js';
import { generateId } from '../../utils/id.js';

// The app owner — their pre-auth (guest/NULL) conversations are migrated to their
// account on first login so the existing history isn't orphaned by the login wall.
const OWNER_EMAIL = 'laxmikantsarswat007@gmail.com';

/**
 * Find-or-create a user by their Google subject id. First login creates the row
 * (seamless); later logins refresh name/avatar/email. Returns the stored user.
 */
export async function upsertUserByGoogle(db: D1Database, claims: GoogleClaims): Promise<User> {
  // Someone who first signed in with an email code and now uses Google with the same
  // address: attach the Google id to that account instead of creating a duplicate.
  // Only when Google says it verified the address, or this would let anyone claim it.
  if (claims.email && claims.email_verified) {
    await db
      .prepare(`UPDATE users SET google_sub = ?, updated_at = datetime('now')
                WHERE lower(email) = lower(?) AND google_sub IS NULL`)
      .bind(claims.sub, claims.email)
      .run();
  }

  await db
    .prepare(
      `INSERT INTO users (id, email, name, avatar_url, google_sub)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(google_sub) DO UPDATE SET
         email = excluded.email,
         name = excluded.name,
         avatar_url = excluded.avatar_url,
         updated_at = datetime('now')`,
    )
    .bind(generateId(), claims.email, claims.name, claims.picture, claims.sub)
    .run();

  const user = await db
    .prepare(`SELECT * FROM users WHERE google_sub = ?`)
    .bind(claims.sub)
    .first<User>();
  if (!user) throw new Error('user upsert failed');
  await claimOwnerGuestChats(db, user);
  return user;
}

/**
 * Find-or-create a user by an email address they just proved they own (email code).
 * Matches an existing account case-insensitively, including one made with Google.
 */
export async function upsertUserByEmail(db: D1Database, email: string): Promise<User> {
  const find = () =>
    db.prepare(`SELECT * FROM users WHERE lower(email) = lower(?) ORDER BY created_at LIMIT 1`).bind(email).first<User>();
  let user = await find();
  if (!user) {
    await db
      .prepare(`INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT(email) DO NOTHING`)
      .bind(generateId(), email.toLowerCase())
      .run();
    user = await find();
  }
  if (!user) throw new Error('user upsert failed');
  await claimOwnerGuestChats(db, user);
  return user;
}

async function claimOwnerGuestChats(db: D1Database, user: User): Promise<void> {
  if (user.email && user.email.toLowerCase() === OWNER_EMAIL) {
    await db
      .prepare(`UPDATE conversations SET user_id = ? WHERE user_id IS NULL OR user_id = 'guest'`)
      .bind(user.id)
      .run();
  }
}
