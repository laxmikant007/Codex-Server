import { Hono } from 'hono';
import type { Env } from '../types/index.js';
import { getPreferences, updatePreferences } from '../db/repositories/settings.js';
import { getAvailableModels } from '../services/grok.js';
import { UpdatePreferencesSchema, validateRequest } from '../middleware/validation.js';
import { handleError } from '../middleware/error.js';

const settings = new Hono<{ Bindings: Env }>();

settings.get('/', async (c) => {
  try {
    const prefs = await getPreferences(c.env.DB);
    const models = getAvailableModels();
    return c.json({ preferences: prefs, models });
  } catch (err) {
    return handleError(c, err);
  }
});

settings.patch('/', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const validation = validateRequest(c, UpdatePreferencesSchema, body);
    if (!validation.success) return validation.response;

    const prefs = await updatePreferences(c.env.DB, validation.data);
    return c.json({ preferences: prefs });
  } catch (err) {
    return handleError(c, err);
  }
});

export default settings;
