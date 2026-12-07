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

  if (claims.email && claims.email.toLowerCase() === OWNER_EMAIL) {
    await db
      .prepare(`UPDATE conversations SET user_id = ? WHERE user_id IS NULL OR user_id = 'guest'`)
      .bind(user.id)
      .run();
  }

  return user;
}
