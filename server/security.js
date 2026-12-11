// Core Security, Cryptography, Session & RBAC Enforcement Utility
// Aparna RMC Gate-to-Exit Enterprise Operations System

import crypto from 'crypto';
import { pool } from './db.js';

const SESSION_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'aparna_rmc_gate_secure_plant_jwt_secret_2026';
const SECRET_ENCRYPTION_KEY_RAW = process.env.SECRET_ENCRYPTION_KEY || process.env.JWT_SECRET || 'aparna_rmc_aes256_secret_key_2026_v1';
const SECRET_ENCRYPTION_KEY = crypto.createHash('sha256').update(SECRET_ENCRYPTION_KEY_RAW).digest(); // 32 bytes for AES-256-GCM
const SESSION_EXPIRY_SECONDS = 7 * 24 * 3600; // 7 days

export const MASK_DOTS = '••••••••';

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64');
}

// ============================================================================
// 1. User Password Hashing (Salted scrypt + legacy pbkdf2 support)
// ============================================================================

export function isPlaintextPassword(storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  return !storedHash.startsWith('scrypt$') && !storedHash.startsWith('pbkdf2$');
}

export function hashPassword(password) {
  if (!password || typeof password !== 'string') {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(inputPassword, storedHash) {
  if (!inputPassword || !storedHash || typeof inputPassword !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  try {
    if (storedHash.startsWith('scrypt$')) {
      const parts = storedHash.split('$');
      if (parts.length !== 3) return false;
      const [, salt, originalHash] = parts;
      const derived = crypto.scryptSync(inputPassword, salt, 64);
      const expected = Buffer.from(originalHash, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }

    if (storedHash.startsWith('pbkdf2$')) {
      const parts = storedHash.split('$');
      if (parts.length !== 4) return false;
      const [, iterStr, salt, originalHash] = parts;
      const iterations = parseInt(iterStr, 10);
      const derived = crypto.pbkdf2Sync(inputPassword, salt, iterations, 64, 'sha512');
      const expected = Buffer.from(originalHash, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }

    // Plaintext fallback only in non-production before startup upgrade completes
    if (process.env.NODE_ENV !== 'production') {
      return storedHash === inputPassword;
    }
    return false;
  } catch {
    return false;
  }
}

// ============================================================================
// 2. Device & FTP Secret Encryption (AES-256-GCM: enc:v1:...)
// ============================================================================

export function isMaskedPlaceholder(value) {
  if (value === undefined || value === null) return true;
  const str = String(value).trim();
  if (!str) return true;
  if (str === MASK_DOTS || str === '***' || str === '******' || str === '********') return true;
  if (/^[•*]+$/.test(str)) return true;
  return false;
}

export function maskSecret(value) {
  if (!value || String(value).trim() === '') return '';
  return MASK_DOTS;
}

export function encryptSecret(plaintext) {
  if (!plaintext || typeof plaintext !== 'string') return '';
  if (plaintext.startsWith('enc:v1:')) return plaintext;
  if (isMaskedPlaceholder(plaintext)) return '';

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SECRET_ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(encryptedValue) {
  if (!encryptedValue || typeof encryptedValue !== 'string') return '';
  if (!encryptedValue.startsWith('enc:v1:')) return encryptedValue;

  try {
    const parts = encryptedValue.split(':');
    if (parts.length !== 5) return '';
    const [, , ivHex, tagHex, dataHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(tagHex, 'hex');
    const encryptedData = Buffer.from(dataHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', SECRET_ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

// ============================================================================
// 3. RTSP URL Handling (Supports '@' in passwords, never leaks secrets/dots)
// ============================================================================

export function sanitizeRtspUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('rtsp://')) return trimmed;

  const afterProto = trimmed.slice(7);
  const atIndex = afterProto.lastIndexOf('@');
  if (atIndex === -1) return trimmed;

  const creds = afterProto.slice(0, atIndex);
  const hostAndPath = afterProto.slice(atIndex + 1);
  const colonIndex = creds.indexOf(':');
  if (colonIndex === -1) return trimmed;

  const user = creds.slice(0, colonIndex);
  return `rtsp://${user}:${MASK_DOTS}@${hostAndPath}`;
}

export function parseRtspUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('rtsp://')) return null;

  const afterProto = trimmed.slice(7);
  const atIndex = afterProto.lastIndexOf('@');
  let username = '';
  let password = '';
  let hostPart = afterProto;

  if (atIndex !== -1) {
    const creds = afterProto.slice(0, atIndex);
    hostPart = afterProto.slice(atIndex + 1);
    const colonIndex = creds.indexOf(':');
    if (colonIndex !== -1) {
      username = creds.slice(0, colonIndex);
      password = creds.slice(colonIndex + 1);
    } else {
      username = creds;
    }
  }

  const slashIndex = hostPart.indexOf('/');
  const hostPort = slashIndex === -1 ? hostPart : hostPart.slice(0, slashIndex);
  const streamPath = slashIndex === -1 ? '/' : hostPart.slice(slashIndex);
  const [host, portStr] = hostPort.split(':');
  const port = portStr ? parseInt(portStr, 10) || 554 : 554;

  return { username, password, host, port, streamPath };
}

export function buildRtspUrl({ ip, port = 554, username = '', password = '', streamPath = '/ch1/sub/av_stream' }) {
  if (!ip) return '';
  const cleanPath = streamPath.startsWith('/') ? streamPath : `/${streamPath}`;
  const cleanPort = Number(port) || 554;
  // Never embed masked dots in an FFmpeg RTSP URL
  const safePass = isMaskedPlaceholder(password) ? '' : password;

  if (username) {
    const encodedUser = encodeURIComponent(username);
    const encodedPass = safePass ? `:${encodeURIComponent(safePass)}` : '';
    return `rtsp://${encodedUser}${encodedPass}@${ip}:${cleanPort}${cleanPath}`;
  }
  return `rtsp://${ip}:${cleanPort}${cleanPath}`;
}

export function toSubStreamPath(streamPath = '/ch1/sub/av_stream') {
  if (!streamPath) return '/ch1/sub/av_stream';
  let p = streamPath.trim();
  // Hikvision main -> sub
  p = p.replace(/\/Streaming\/Channels\/101/i, '/Streaming/Channels/102');
  // Dahua subtype=0 -> subtype=1
  p = p.replace(/subtype=0/i, 'subtype=1');
  // Generic /ch1/main/ -> /ch1/sub/
  p = p.replace(/\/main\//i, '/sub/');
  return p;
}

export function buildCameraRtspCandidates(camera = {}, rtspConfig = {}) {
  const ip = camera.ip_address || camera.ipAddress;
  const port = rtspConfig.port || 554;
  const username = rtspConfig.username || '';
  const password = decryptSecret(rtspConfig.password || '');
  const primaryPath = toSubStreamPath(rtspConfig.stream_path || '/ch1/sub/av_stream');

  const candidates = [];

  // 1. Explicit direct_url / url if it doesn't contain masked dots
  const rawDirect = rtspConfig.direct_url || rtspConfig.url || '';
  if (rawDirect && !rawDirect.includes(MASK_DOTS)) {
    const parsed = parseRtspUrl(rawDirect);
    if (parsed) {
      candidates.push(
        buildRtspUrl({
          ip: parsed.host || ip,
          port: parsed.port || port,
          username: parsed.username || username,
          password: isMaskedPlaceholder(parsed.password) ? password : parsed.password,
          streamPath: toSubStreamPath(parsed.streamPath),
        })
      );
    }
  }

  // 2. Configured sub-stream path + standard vendor fallback sub-stream paths
  const fallbackPaths = [
    primaryPath,
    '/ch1/sub/av_stream',
    '/Streaming/Channels/102',
    '/cam/realmonitor?channel=1&subtype=1',
  ];

  const defaultCamPass = process.env.DEFAULT_CAMERA_PASSWORD || 'Password@123';
  const passVariants = password ? [password] : ['', defaultCamPass];

  for (const passTry of passVariants) {
    for (const sp of fallbackPaths) {
      if (!ip) continue;
      const url = buildRtspUrl({ ip, port, username, password: passTry, streamPath: sp });
      if (url && !candidates.includes(url)) {
        candidates.push(url);
      }
    }
  }

  return candidates;
}

// ============================================================================
// 4. HMAC-SHA256 Session Tokens (7-day expiry)
// ============================================================================

export function signSessionToken(payload, expiresInSeconds = SESSION_EXPIRY_SECONDS) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = {
    ...payload,
    iat: now,
    exp: now + expiresInSeconds,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const dataToSign = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(dataToSign).digest();
  return `${dataToSign}.${base64UrlEncode(signature)}`;
}

export function verifySignedSessionToken(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token missing or invalid format' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'Malformed session token' };
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  try {
    const dataToSign = `${encodedHeader}.${encodedPayload}`;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(dataToSign).digest();
    const actualSig = base64UrlDecode(encodedSignature);

    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return { valid: false, error: 'Invalid cryptographic signature' };
    }

    const payload = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return { valid: false, error: 'Session token expired' };
    }

    return { valid: true, payload };
  } catch (err) {
    return { valid: false, error: `Token validation error: ${err.message}` };
  }
}

// ============================================================================
// 5. Server-Side RBAC Context & Middleware
// ============================================================================

function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function isSuperAdminContext(user, role) {
  if (!user && !role) return false;
  const roleId = String(role?.id || user?.role_id || user?.roleId || '').toLowerCase();
  const perms = parseJsonArray(role?.permissions);
  return roleId === 'super_admin' || roleId === 'superadmin' || perms.includes('all:manage') || perms.includes('*');
}

export function isAdminRoleContext(user, role) {
  if (!user && !role) return false;
  const roleId = String(role?.id || user?.role_id || user?.roleId || '').toLowerCase();
  return roleId === 'admin';
}

export function hasAllPlantsContext(user, role) {
  if (isSuperAdminContext(user, role)) return true;
  if (isAdminRoleContext(user, role)) return true;
  return user?.plant_id === 'all' || user?.plantId === 'all';
}

export async function getCallerRbacContext(req) {
  try {
    let token = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    } else if (req.query?.token && typeof req.query.token === 'string') {
      token = req.query.token.trim();
    }

    let userId = null;
    if (token) {
      const verified = verifySignedSessionToken(token);
      if (verified.valid && verified.payload?.userId) {
        userId = verified.payload.userId;
      }
    }

    if (!userId) return null;

    const [rows] = await pool.query(
      `SELECT u.*, r.id AS r_id, r.name AS r_name, r.description AS r_desc,
              r.color AS r_color, r.modules AS r_modules, r.permissions AS r_permissions,
              r.is_system AS r_is_system
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?
       LIMIT 1`,
      [userId]
    );

    if (rows.length === 0) return null;
    const row = rows[0];
    if (row.status !== 'active') return null;

    const role = {
      id: row.r_id || row.role_id,
      name: row.r_name || row.role_name,
      description: row.r_desc || '',
      color: row.r_color || 'blue',
      modules: parseJsonArray(row.r_modules),
      permissions: parseJsonArray(row.r_permissions),
      isSystem: Boolean(row.r_is_system),
    };

    const isSuperAdmin = isSuperAdminContext(row, role);
    const hasAllPlantsAccess = hasAllPlantsContext(row, role);

    return {
      user: row,
      role,
      isSuperAdmin,
      hasAllPlantsAccess,
      modules: role.modules,
      permissions: role.permissions,
      hasPermission: (perm) => isSuperAdmin || role.permissions.includes(perm),
      hasAnyPermission: (...perms) => isSuperAdmin || perms.some((p) => role.permissions.includes(p)),
    };
  } catch {
    return null;
  }
}

const PUBLIC_API_ROUTES = [
  { method: 'GET', path: '/api/health' },
  { method: 'POST', path: '/api/auth/login' },
  { method: 'POST', path: '/api/auth/logout' },
  { method: 'GET', path: '/api/company-settings' },
  { method: 'GET', path: '/api/plants' },
];

export async function apiAuthMiddleware(req, res, next) {
  // Only guard /api/* routes
  if (!req.path.startsWith('/api')) {
    return next();
  }

  // Allow CORS preflight
  if (req.method === 'OPTIONS') {
    return next();
  }

  // Check public allowlist
  const reqPath = req.path.replace(/\/+$/, '') || '/';
  const isPublic = PUBLIC_API_ROUTES.some(
    (rule) => rule.method === req.method && rule.path === reqPath
  );
  if (isPublic) {
    return next();
  }

  const ctx = await getCallerRbacContext(req);
  if (!ctx) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  req.rbac = ctx;
  req.authUser = {
    userId: ctx.user.id,
    username: ctx.user.username,
    roleId: ctx.role.id,
    plantId: ctx.user.plant_id,
  };

  return next();
}

export function requirePermission(...allowedPerms) {
  return async (req, res, next) => {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (!ctx) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (ctx.isSuperAdmin || allowedPerms.some((p) => ctx.permissions.includes(p))) {
      return next();
    }
    return res.status(403).json({
      error: `Access denied. Required permission: ${allowedPerms.join(' or ')}`,
    });
  };
}
