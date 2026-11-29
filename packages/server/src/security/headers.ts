/**
 * Response headers for the production SPA.
 *
 * The built index has no inline scripts (Vite emits module files), so
 * `script-src 'self'` works; styles/images stay permissive for xterm, avatars
 * and diff previews. Framing and object embedding stay closed.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=()";
