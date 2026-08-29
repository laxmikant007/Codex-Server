// Lightweight deterministic title generation — no extra API call
// Architecture allows upgrading to AI-generated titles later

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'i', 'me', 'my', 'you', 'your',
  'it', 'its', 'this', 'that', 'these', 'those', 'how', 'what', 'why',
  'when', 'where', 'who', 'which', 'please', 'help', 'tell', 'give',
]);

export function generateTitle(userMessage: string): string {
  const cleaned = userMessage
    .replace(/```[\s\S]*?```/g, '') // strip code blocks
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = cleaned.split(' ')
    .filter(w => w.length > 1 && !STOP_WORDS.has(w.toLowerCase()))
    .slice(0, 5);

  if (words.length === 0) return 'New Chat';

  const title = words
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');

  return title.length > 60 ? title.slice(0, 57) + '...' : title;
}
