const ts = () => new Date().toLocaleString('en-GB', { timeZone: 'Africa/Cairo', hour12: false });
export const log = {
  info: (...a: unknown[]) => console.log(`[${ts()}]`, ...a),
  warn: (...a: unknown[]) => console.warn(`[${ts()}] ⚠`, ...a),
  error: (...a: unknown[]) => console.error(`[${ts()}] ✗`, ...a),
};
