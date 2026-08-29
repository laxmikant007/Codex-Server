export function generateId(): string {
  return crypto.randomUUID();
}

export function generateRequestId(): string {
  return `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}
