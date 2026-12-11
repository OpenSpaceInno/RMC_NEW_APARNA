import express from 'express';
import { pool } from '../db.js';
import { getCallerRbacContext, requirePermission } from '../security.js';

const router = express.Router();

export const normalizeColor = (color) => {
  const COLOR_MAP = {
    purple: '#8b5cf6',
    blue: '#3b82f6',
    emerald: '#10b981',
    amber: '#f59e0b',
    teal: '#06b6d4',
    sky: '#0284c7',
    rose: '#f43f5e',
    indigo: '#6366f1',
    green: '#10b981',
    red: '#ef4444',
    yellow: '#eab308',
  };
  return COLOR_MAP[color?.toLowerCase()] || color || '#3b82f6';
};

export const formatRole = (r) => ({
  id: r.id,
  name: r.name,
  description: r.description || '',
  color: normalizeColor(r.color),
  modules: typeof r.modules === 'string' ? JSON.parse(r.modules || '[]') : (r.modules || []),
  permissions: typeof r.permissions === 'string' ? JSON.parse(r.permissions || '[]') : (r.permissions || []),
  isSystem: Boolean(r.is_system),
  userCount: Number(r.user_count || 0),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function logRoleAudit(ctx, action, entityId, details, severity = 'info') {
  try {
    const id = `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const performedBy = ctx?.user
      ? { id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }
      : { id: 'system', name: 'System', role: 'system' };
    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'roles', ?, ?, 'ROLE', ?, ?, ?, ?, ?, 'SUCCESS')`,
      [id, action, entityId, JSON.stringify(performedBy), details, severity, performedBy.id, performedBy.name]
    );
  } catch {
    // non-fatal
  }
}

// GET /api/roles & /api/auth/roles
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT r.*, COUNT(u.id) as user_count
      FROM roles r
      LEFT JOIN users u ON r.id = u.role_id
      GROUP BY r.id
      ORDER BY FIELD(r.id, 'super_admin', 'admin', 'weighbridge_operator'), r.name ASC
    `);
    res.json(rows.map(formatRole));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/roles/:id
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.*, COUNT(u.id) as user_count
       FROM roles r
       LEFT JOIN users u ON r.id = u.role_id
       WHERE r.id = ?
       GROUP BY r.id`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Role not found' });
    res.json(formatRole(rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/roles & /api/auth/roles
router.post('/', requirePermission('roles:create'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const r = req.body;
    if (!r.name || !String(r.name).trim()) {
      return res.status(400).json({ error: 'Role name is required' });
    }

    const id = (r.id || r.name)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    if (!id) {
      return res.status(400).json({ error: 'Invalid role identifier' });
    }

    let perms = Array.isArray(r.permissions) ? r.permissions : [];
    if (!ctx.isSuperAdmin && (perms.includes('all:manage') || perms.includes('*'))) {
      return res.status(403).json({ error: 'Only Super Admin can grant all:manage permission.' });
    }
    if (!ctx.isSuperAdmin) {
      perms = perms.filter((p) => !String(p).startsWith('dashboard:'));
    }

    const [existing] = await pool.query('SELECT id FROM roles WHERE id = ?', [id]);
    if (existing.length > 0) {
      return res.status(400).json({ error: 'A role with this ID or identifier already exists' });
    }

    await pool.query(
      `INSERT INTO roles (id, name, description, color, modules, permissions, is_system)
       VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
      [
        id,
        String(r.name).trim(),
        r.description || '',
        r.color || 'blue',
        JSON.stringify(Array.isArray(r.modules) ? r.modules : ['/']),
        JSON.stringify(perms),
      ]
    );

    await logRoleAudit(ctx, 'CREATE_ROLE', id, `Created custom role '${r.name}' (${id})`);
    const [created] = await pool.query('SELECT *, 0 as user_count FROM roles WHERE id = ?', [id]);
    res.status(201).json(formatRole(created[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/roles/:id & /api/auth/roles/:id
router.put('/:id', requirePermission('roles:edit'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const roleId = req.params.id;
    const r = req.body;

    if (roleId === 'super_admin' && !ctx.isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can edit the super_admin role.' });
    }

    const [existingRows] = await pool.query('SELECT * FROM roles WHERE id = ?', [roleId]);
    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'Role not found' });
    }

    const parseJsonArray = (val) => {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') {
        try {
          const parsed = JSON.parse(val || '[]');
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
      return [];
    };

    const existingPerms = parseJsonArray(existingRows[0].permissions);
    const existingModules = parseJsonArray(existingRows[0].modules);

    const perms = Array.isArray(r.permissions) ? r.permissions : existingPerms;
    if (!ctx.isSuperAdmin && (perms.includes('all:manage') || perms.includes('*'))) {
      return res.status(403).json({ error: 'Only Super Admin can grant all:manage permission.' });
    }

    // Only Super Admin may activate/deactivate dashboard:* component permissions
    let finalPerms = [...perms];
    if (!ctx.isSuperAdmin) {
      const preservedDashboardPerms = existingPerms.filter((p) => String(p).startsWith('dashboard:'));
      finalPerms = [
        ...finalPerms.filter((p) => !String(p).startsWith('dashboard:')),
        ...preservedDashboardPerms,
      ];
    } else if (roleId === 'admin' && !finalPerms.includes('dashboard:configured')) {
      finalPerms.push('dashboard:configured');
    }

    await pool.query(
      `UPDATE roles
       SET name = ?, description = ?, color = ?, modules = ?, permissions = ?
       WHERE id = ?`,
      [
        r.name || existingRows[0].name,
        r.description ?? existingRows[0].description,
        r.color || existingRows[0].color || 'blue',
        JSON.stringify(Array.isArray(r.modules) ? r.modules : existingModules),
        JSON.stringify(finalPerms),
        roleId,
      ]
    );

    if (r.name) {
      await pool.query('UPDATE users SET role_name = ? WHERE role_id = ?', [r.name, roleId]);
    }

    await logRoleAudit(ctx, 'UPDATE_ROLE', roleId, `Updated role '${r.name || existingRows[0].name}' (${roleId})`);

    const [updated] = await pool.query(
      `SELECT r.*, COUNT(u.id) as user_count
       FROM roles r LEFT JOIN users u ON r.id = u.role_id
       WHERE r.id = ? GROUP BY r.id`,
      [roleId]
    );
    res.json(formatRole(updated[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/roles/:id & /api/auth/roles/:id
router.delete('/:id', requirePermission('roles:delete'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const roleId = req.params.id;

    const [rows] = await pool.query('SELECT * FROM roles WHERE id = ?', [roleId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Role not found' });

    if (rows[0].is_system || roleId === 'super_admin') {
      return res.status(403).json({ error: 'System roles cannot be deleted.' });
    }

    const [assigned] = await pool.query('SELECT COUNT(*) as cnt FROM users WHERE role_id = ?', [roleId]);
    if (assigned[0].cnt > 0) {
      return res.status(400).json({ error: 'Cannot delete a role that still has assigned users.' });
    }

    await pool.query('DELETE FROM roles WHERE id = ?', [roleId]);
    await logRoleAudit(ctx, 'DELETE_ROLE', roleId, `Deleted custom role '${rows[0].name}' (${roleId})`, 'warning');
    res.json({ success: true, message: 'Role deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
