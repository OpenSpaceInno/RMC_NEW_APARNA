// Compatibility facade over security.js for existing route imports
import {
  signSessionToken,
  verifySignedSessionToken,
  hashPassword,
  verifyPassword,
  getCallerRbacContext,
  isSuperAdminContext,
} from './security.js';

export { hashPassword, verifyPassword };

export function signJwt(payload, _secret, expiresInSeconds) {
  return signSessionToken(payload, expiresInSeconds);
}

export function verifyJwt(token) {
  return verifySignedSessionToken(token);
}

export function isSuperAdminUser(u) {
  if (!u) return false;
  return isSuperAdminContext(u, u.role);
}

export async function getRequestUser(req) {
  const ctx = req.rbac || (await getCallerRbacContext(req));
  return ctx ? ctx.user : null;
}
