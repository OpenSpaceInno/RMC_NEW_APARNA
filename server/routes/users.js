import express from 'express';
import { pool } from '../db.js';
import { normalizeColor } from './roles.js';
import {
  hashPassword,
  isMaskedPlaceholder,
  getCallerRbacContext,
  requirePermission,
} from '../security.js';

const router = express.Router();

export const formatUser = (u) => {
  const isSuper = u.role_id === 'super_admin' || u.role_id === 'superadmin';
  const hasAllPlants = isSuper || u.role_id === 'admin' || u.plant_id === 'all';
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    email: u.email,
    roleId: u.role_id,
    roleName: u.role_name_actual || u.role_name,
    roleColor: normalizeColor(u.role_color),
    plantId: hasAllPlants ? 'all' : (u.plant_id || 'PL01'),
    plantName: isSuper ? 'All Plants (Super Admin)' : hasAllPlants ? 'All Plants' : (u.plant_name || 'Plant 01 • Shamshabad Central'),
    phone: u.phone || '',
    department: u.department || '',
    shift: u.shift || '',
    status: u.status || 'active',
    avatar: u.avatar || null,
    allowPrintImages: Boolean(u.allow_print_images),
    lastLogin: u.last_login,
    createdAt: u.created_at,
    updatedAt: u.updated_at,
  };
};

async function logUserAudit(ctx, action, entityId, details, severity = 'info') {
  try {
    const id = `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const performedBy = ctx?.user
      ? { id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }
      : { id: 'system', name: 'System', role: 'system' };
    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'users', ?, ?, 'USER', ?, ?, ?, ?, ?, 'SUCCESS')`,
      [id, action, entityId, JSON.stringify(performedBy), details, severity, performedBy.id, performedBy.name]
    );
  } catch {
    // non-fatal
  }
}

// GET /api/users & /api/auth/users
router.get('/', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const { roleId, status, department, plantId, search } = req.query;
    let query = `
      SELECT u.id, u.username, u.name, u.email, u.role_id, u.role_name,
             u.phone, u.department, u.shift, u.status, u.avatar,
             u.allow_print_images, u.last_login, u.plant_id, u.plant_name,
             u.created_at, u.updated_at,
             r.color as role_color, r.name as role_name_actual
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      WHERE 1=1
    `;
    const params = [];

    if (ctx && !ctx.hasAllPlantsAccess) {
      const callerPlantId = ctx.user.plant_id || 'PL01';
      query += ` AND u.plant_id = ? AND u.role_id != 'super_admin'`;
      params.push(callerPlantId);
    } else {
      if (ctx && !ctx.isSuperAdmin) {
        query += ` AND u.role_id != 'super_admin'`;
      }
      if (plantId && plantId !== 'all') {
        query += ' AND u.plant_id = ?';
        params.push(plantId);
      }
    }
    if (roleId && roleId !== 'all') {
      query += ' AND u.role_id = ?';
      params.push(roleId);
    }
    if (status && status !== 'all') {
      query += ' AND u.status = ?';
      params.push(status);
    }
    if (department && department !== 'all') {
      query += ' AND u.department = ?';
      params.push(department);
    }
    if (search) {
      query += ' AND (u.name LIKE ? OR u.username LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s, s);
    }
    query += ' ORDER BY u.created_at ASC';

    const [rows] = await pool.query(query, params);
    res.json(rows.map(formatUser));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/users/:id
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.username, u.name, u.email, u.role_id, u.role_name,
              u.phone, u.department, u.shift, u.status, u.avatar,
              u.allow_print_images, u.last_login, u.plant_id, u.plant_name,
              u.created_at, u.updated_at,
              r.color as role_color, r.name as role_name_actual
       FROM users u LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(formatUser(rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/users & /api/auth/users
router.post('/', requirePermission('users:create', 'users:manage'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const u = req.body;

    if (!u.username || !u.name || !u.email) {
      return res.status(400).json({ error: 'Username, name, and email are required.' });
    }
    if (!u.password || isMaskedPlaceholder(u.password)) {
      return res.status(400).json({ error: 'A valid password is required.' });
    }

    const requestedRoleId = u.roleId || 'weighbridge_operator';
    if ((requestedRoleId === 'super_admin' || requestedRoleId === 'superadmin') && !ctx.isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can assign the super_admin role.' });
    }

    const [dup] = await pool.query(
      'SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1',
      [u.username.trim(), u.email.trim()]
    );
    if (dup.length > 0) {
      return res.status(400).json({ error: 'Username or email already exists.' });
    }

    const [roleRows] = await pool.query('SELECT id, name FROM roles WHERE id = ? LIMIT 1', [requestedRoleId]);
    const resolvedRoleName = roleRows[0]?.name || u.roleName || requestedRoleId;

    const id = u.id || `USR-${Date.now().toString().slice(-6)}`;
    const passwordHash = hashPassword(u.password);
    const allowPrintImages = Boolean(u.allowPrintImages ?? (requestedRoleId === 'super_admin' || requestedRoleId === 'admin'));

    const isTargetSuper = requestedRoleId === 'super_admin' || requestedRoleId === 'superadmin';
    const isTargetAdmin = requestedRoleId === 'admin';
    const isTargetAllPlants = isTargetSuper || isTargetAdmin;
    let resolvedPlantId = isTargetAllPlants
      ? 'all'
      : !ctx.hasAllPlantsAccess
        ? (ctx.user.plant_id || 'PL01')
        : (u.plantId && u.plantId !== 'all' ? u.plantId : 'PL01');
    let resolvedPlantName = isTargetSuper ? 'All Plants (Super Admin)' : isTargetAdmin ? 'All Plants' : (u.plantName || '');
    if (!isTargetAllPlants) {
      const [pRows] = await pool.query('SELECT name FROM plants WHERE id = ? LIMIT 1', [resolvedPlantId]).catch(() => [[]]);
      if (pRows && pRows.length > 0) resolvedPlantName = pRows[0].name;
      if (!resolvedPlantName) resolvedPlantName = 'Plant 01 • Shamshabad Central';
    }

    await pool.query(
      `INSERT INTO users (id, username, name, email, password_hash, role_id, role_name, phone, department, shift, status, avatar, allow_print_images, plant_id, plant_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        u.username.trim(),
        u.name.trim(),
        u.email.trim(),
        passwordHash,
        requestedRoleId,
        resolvedRoleName,
        u.phone || null,
        u.department || 'Operations',
        u.shift || 'General',
        u.status || 'active',
        u.avatar || null,
        allowPrintImages,
        resolvedPlantId,
        resolvedPlantName,
      ]
    );

    await logUserAudit(ctx, 'CREATE_USER', id, `Created user '${u.username}' with role '${resolvedRoleName}'`);

    const [created] = await pool.query(
      `SELECT u.*, r.color as role_color, r.name as role_name_actual
       FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?`,
      [id]
    );
    res.status(201).json(formatUser(created[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/users/:id & /api/auth/users/:id
router.put('/:id', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (!ctx) return res.status(401).json({ error: 'Authentication required.' });

    const targetId = req.params.id;
    const u = req.body;
    const keys = Object.keys(u);
    const isOnlyPrintImagesToggle =
      keys.length > 0 && keys.every((k) => k === 'allowPrintImages' || k === 'allow_print_images');

    if (isOnlyPrintImagesToggle) {
      if (!ctx.hasAnyPermission('users:print_images_control', 'users:edit', 'users:manage')) {
        return res.status(403).json({ error: 'Missing permission: users:print_images_control or users:edit' });
      }
    } else if (!ctx.hasAnyPermission('users:edit', 'users:manage')) {
      return res.status(403).json({ error: 'Missing permission: users:edit' });
    }

    const [existingRows] = await pool.query('SELECT * FROM users WHERE id = ? LIMIT 1', [targetId]);
    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const existing = existingRows[0];

    const targetIsSuperAdmin = existing.role_id === 'super_admin' || existing.role_id === 'superadmin';
    if (targetIsSuperAdmin && !ctx.isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can edit a super_admin account.' });
    }

    const nextRoleId = u.roleId || existing.role_id;
    if ((nextRoleId === 'super_admin' || nextRoleId === 'superadmin') && !ctx.isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can assign the super_admin role.' });
    }

    let nextRoleName = existing.role_name;
    if (nextRoleId !== existing.role_id || u.roleName) {
      const [roleRows] = await pool.query('SELECT name FROM roles WHERE id = ? LIMIT 1', [nextRoleId]);
      nextRoleName = roleRows[0]?.name || u.roleName || nextRoleId;
    }

    const nextPasswordHash =
      u.password && !isMaskedPlaceholder(u.password)
        ? hashPassword(u.password)
        : existing.password_hash;

    const nextAllowPrintImages =
      u.allowPrintImages !== undefined
        ? Boolean(u.allowPrintImages)
        : u.allow_print_images !== undefined
          ? Boolean(u.allow_print_images)
          : Boolean(existing.allow_print_images);

    const nextIsSuper = nextRoleId === 'super_admin' || nextRoleId === 'superadmin';
    const nextIsAdmin = nextRoleId === 'admin';
    const nextIsAllPlants = nextIsSuper || nextIsAdmin;
    let nextPlantId = nextIsAllPlants
      ? 'all'
      : !ctx.hasAllPlantsAccess
        ? (ctx.user.plant_id || existing.plant_id || 'PL01')
        : (u.plantId && u.plantId !== 'all' ? u.plantId : (existing.plant_id && existing.plant_id !== 'all' ? existing.plant_id : 'PL01'));
    let nextPlantName = nextIsSuper ? 'All Plants (Super Admin)' : nextIsAdmin ? 'All Plants' : (u.plantName || existing.plant_name || '');
    if (!nextIsAllPlants) {
      const [pRows] = await pool.query('SELECT name FROM plants WHERE id = ? LIMIT 1', [nextPlantId]).catch(() => [[]]);
      if (pRows && pRows.length > 0) nextPlantName = pRows[0].name;
      if (!nextPlantName) nextPlantName = 'Plant 01 • Shamshabad Central';
    }

    await pool.query(
      `UPDATE users
       SET username = ?, name = ?, email = ?, password_hash = ?,
           role_id = ?, role_name = ?, phone = ?, department = ?,
           shift = ?, status = ?, allow_print_images = ?, plant_id = ?, plant_name = ?
       WHERE id = ?`,
      [
        u.username ?? existing.username,
        u.name ?? existing.name,
        u.email ?? existing.email,
        nextPasswordHash,
        nextRoleId,
        nextRoleName,
        u.phone !== undefined ? u.phone : existing.phone,
        u.department !== undefined ? u.department : existing.department,
        u.shift !== undefined ? u.shift : existing.shift,
        u.status ?? existing.status,
        nextAllowPrintImages,
        nextPlantId,
        nextPlantName,
        targetId,
      ]
    );

    const actionDesc = isOnlyPrintImagesToggle
      ? `Updated allow_print_images=${nextAllowPrintImages} for '${existing.username}'`
      : `Updated user '${u.username || existing.username}'`;
    await logUserAudit(ctx, 'UPDATE_USER', targetId, actionDesc);

    const [updated] = await pool.query(
      `SELECT u.*, r.color as role_color, r.name as role_name_actual
       FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?`,
      [targetId]
    );
    res.json(formatUser(updated[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/users/:id & /api/auth/users/:id
router.delete('/:id', requirePermission('users:delete', 'users:manage'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const targetId = req.params.id;

    if (ctx.user.id === targetId) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }

    const [rows] = await pool.query('SELECT * FROM users WHERE id = ? LIMIT 1', [targetId]);
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });

    if (rows[0].role_id === 'super_admin' || rows[0].role_id === 'superadmin') {
      return res.status(403).json({ error: 'Super Admin accounts cannot be deleted.' });
    }

    await pool.query('DELETE FROM users WHERE id = ?', [targetId]);
    await logUserAudit(ctx, 'DELETE_USER', targetId, `Deleted user '${rows[0].username}'`, 'warning');
    res.json({ success: true, message: 'User deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
