import type { UserPreferences } from '../../types/index.js';
import { generateId } from '../../utils/id.js';

const GUEST_USER_ID = 'guest';

export async function getPreferences(db: D1Database, userId = GUEST_USER_ID): Promise<UserPreferences> {
  const row = await db.prepare(
    `SELECT * FROM user_preferences WHERE user_id = ?`
  ).bind(userId).first<Record<string, unknown>>();

  if (!row) {
    return createDefaultPreferences(db, userId);
  }

  return deserialize(row);
}

export async function updatePreferences(
  db: D1Database,
  data: Partial<Pick<UserPreferences, 'theme' | 'default_model' | 'temperature' | 'stream_responses'>>,
  userId = GUEST_USER_ID
): Promise<UserPreferences> {
  await getPreferences(db, userId); // ensure row exists

  const fields: string[] = ['updated_at = ?'];
  const values: unknown[] = [new Date().toISOString()];

  if (data.theme !== undefined) { fields.push('theme = ?'); values.push(data.theme); }
  if (data.default_model !== undefined) { fields.push('default_model = ?'); values.push(data.default_model); }
  if (data.temperature !== undefined) { fields.push('temperature = ?'); values.push(data.temperature); }
  if (data.stream_responses !== undefined) {
    fields.push('stream_responses = ?');
    values.push(data.stream_responses ? 1 : 0);
  }

  values.push(userId);
  await db.prepare(
    `UPDATE user_preferences SET ${fields.join(', ')} WHERE user_id = ?`
  ).bind(...values).run();

  return getPreferences(db, userId);
}

async function createDefaultPreferences(db: D1Database, userId: string): Promise<UserPreferences> {
  const id = generateId();
  const now = new Date().toISOString();

  await db.prepare(
    `INSERT INTO user_preferences (id, user_id, theme, default_model, temperature, stream_responses, created_at, updated_at)
     VALUES (?, ?, 'system', 'groq/compound', 0.7, 1, ?, ?)`
  ).bind(id, userId, now, now).run();

  return getPreferences(db, userId);
}

function deserialize(row: Record<string, unknown>): UserPreferences {
  return {
    id: row['id'] as string,
    user_id: (row['user_id'] as string | null) ?? null,
    theme: (row['theme'] as 'light' | 'dark' | 'system') ?? 'system',
    default_model: (row['default_model'] as string) ?? 'groq/compound',
    temperature: (row['temperature'] as number) ?? 0.7,
    stream_responses: Boolean(row['stream_responses']),
    created_at: row['created_at'] as string,
    updated_at: row['updated_at'] as string,
  };
}
