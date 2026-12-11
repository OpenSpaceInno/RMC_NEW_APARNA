import express from 'express';
import { pool } from '../db.js';
import { normalizeColor } from './roles.js';
import usersRouter from './users.js';
import rolesRouter from './roles.js';
import cameraStreamService from '../camera-stream-service.js';
import {
  signSessionToken,
  verifyPassword,
  hashPassword,
  getCallerRbacContext,
  isSuperAdminContext,
} from '../security.js';

const router = express.Router();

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

export const formatUserWithRole = (userRow, roleRow) => {
  const normColor = normalizeColor(roleRow ? roleRow.color : userRow.role_color);
  const roleId = roleRow ? roleRow.id : userRow.role_id;
  const roleObj = {
    id: roleId,
    name: roleRow ? roleRow.name : userRow.role_name,
    description: roleRow ? roleRow.description || '' : '',
    color: normColor,
    modules: roleRow ? parseJsonArray(roleRow.modules) : [],
    permissions: roleRow ? parseJsonArray(roleRow.permissions) : [],
    isSystem: roleRow ? Boolean(roleRow.is_system ?? true) : true,
  };
  const isSuper = isSuperAdminContext(userRow, roleObj);
  const hasAllPlants = isSuper || String(roleId || '').toLowerCase() === 'admin' || userRow.plant_id === 'all';

  return {
    user: {
      id: userRow.id,
      username: userRow.username,
      name: userRow.name,
      email: userRow.email,
      phone: userRow.phone || '',
      department: userRow.department || '',
      shift: userRow.shift || '',
      status: userRow.status || 'active',
      avatar: userRow.avatar || null,
      allowPrintImages: Boolean(userRow.allow_print_images),
      lastLogin: userRow.last_login,
      plantId: hasAllPlants ? 'all' : (userRow.plant_id || 'PL01'),
      plantName: isSuper ? 'All Plants (Super Admin)' : hasAllPlants ? 'All Plants' : (userRow.plant_name || 'Plant 01 • Shamshabad Central'),
      roleId,
      roleName: roleObj.name,
      roleColor: normColor,
      role: roleObj,
    },
    role: roleObj,
  };
};

// Mount /api/auth/users and /api/auth/roles
router.use('/users', usersRouter);
router.use('/roles', rolesRouter);

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { username, password, roleId, plantId } = req.body;
    const isProd = process.env.NODE_ENV === 'production';

    let userQuery = '';
    let params = [];

    if (roleId && !username) {
      if (isProd) {
        return res.status(403).json({
          error: '1-Click demo role login is disabled in production. Please enter username and password.',
        });
      }
      userQuery = `
        SELECT u.*, r.id as r_id, r.name as r_name, r.description as r_desc,
               r.color as r_color, r.modules as r_modules, r.permissions as r_perms, r.is_system as r_is_system
        FROM users u
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE u.role_id = ? AND u.status = 'active'
        LIMIT 1
      `;
      params = [roleId];
    } else if (username) {
      userQuery = `
        SELECT u.*, r.id as r_id, r.name as r_name, r.description as r_desc,
               r.color as r_color, r.modules as r_modules, r.permissions as r_perms, r.is_system as r_is_system
        FROM users u
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE (u.username = ? OR u.email = ?)
        LIMIT 1
      `;
      params = [String(username).trim(), String(username).trim()];
    } else {
      return res.status(400).json({ error: 'Username or email and password are required.' });
    }

    const [rows] = await pool.query(userQuery, params);
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid login details' });
    }

    const userRow = rows[0];

    if (!roleId || username) {
      const isValid = verifyPassword(password, userRow.password_hash);
      if (!isValid) {
        await pool.query(
          `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
           VALUES (?, 'auth', 'LOGIN_FAILED', ?, 'USER', ?, ?, 'warning', ?, ?, 'FAILED')`,
          [
            `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            userRow.id,
            JSON.stringify({ id: userRow.id, name: userRow.name, role: userRow.role_name }),
            `Failed login attempt for '${userRow.username}'`,
            userRow.id,
            userRow.name,
          ]
        ).catch(() => {});
        return res.status(401).json({ error: 'Invalid login details' });
      }
    }

    if (userRow.status !== 'active') {
      return res.status(403).json({
        error: `Account is ${userRow.status}. Please contact your system administrator.`,
      });
    }

    // Plant check if plantId explicitly passed
    const roleObj = {
      id: userRow.r_id || userRow.role_id,
      name: userRow.r_name || userRow.role_name,
      description: userRow.r_desc,
      color: userRow.r_color || 'blue',
      modules: userRow.r_modules,
      permissions: userRow.r_perms,
      is_system: userRow.r_is_system,
    };
    const isSuper = isSuperAdminContext(userRow, {
      id: roleObj.id,
      permissions: parseJsonArray(roleObj.permissions),
    });
    const hasAllPlants = isSuper || String(roleObj.id || '').toLowerCase() === 'admin' || userRow.plant_id === 'all';

    if (plantId && !hasAllPlants) {
      const userPlantId = userRow.plant_id || 'PL01';
      if (userPlantId !== 'all' && userPlantId !== plantId) {
        return res.status(401).json({ error: 'Invalid login details for selected plant terminal' });
      }
    }

    await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [userRow.id]);

    const { user, role } = formatUserWithRole(userRow, roleObj);

    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'auth', 'LOGIN', ?, 'USER', ?, ?, 'info', ?, ?, 'SUCCESS')`,
      [
        `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        user.id,
        JSON.stringify({ id: user.id, name: user.name, role: role.name }),
        `User '${user.username}' signed in with role '${role.name}'`,
        user.id,
        user.name,
      ]
    ).catch(() => {});

    const token = signSessionToken({
      userId: user.id,
      username: user.username,
      roleId: role.id,
      plantId: user.plantId,
    });

    res.json({
      success: true,
      token,
      user,
      role,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/auth/me
router.get('/me', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (!ctx) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { user, role } = formatUserWithRole(ctx.user, ctx.role);
    res.json({
      success: true,
      user,
      role,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/logout
router.post('/logout', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (typeof cameraStreamService?.disconnectAllMjpegClients === 'function') {
      cameraStreamService.disconnectAllMjpegClients();
    }

    if (ctx?.user) {
      await pool.query(
        `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
         VALUES (?, 'auth', 'LOGOUT', ?, 'USER', ?, ?, 'info', ?, ?, 'SUCCESS')`,
        [
          `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ctx.user.id,
          JSON.stringify({ id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }),
          `User '${ctx.user.username}' logged out`,
          ctx.user.id,
          ctx.user.name,
        ]
      ).catch(() => {});
    }

    res.json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/change-password
router.post('/change-password', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (!ctx) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const valid = verifyPassword(currentPassword, ctx.user.password_hash);
    if (!valid) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const newHash = hashPassword(newPassword);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, ctx.user.id]);

    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'auth', 'PASSWORD_CHANGE', ?, 'USER', ?, ?, 'info', ?, ?, 'SUCCESS')`,
      [
        `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        ctx.user.id,
        JSON.stringify({ id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }),
        `User '${ctx.user.username}' changed their password`,
        ctx.user.id,
        ctx.user.name,
      ]
    ).catch(() => {});

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/auth/demo-users (dev only)
router.get('/demo-users', async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.json([]);
    }
    const [rows] = await pool.query(`
      SELECT u.id, u.username, u.name, u.email, u.role_id, u.role_name, u.plant_id, u.plant_name, u.department, u.shift, u.avatar,
             r.color as role_color, r.description as role_description
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      WHERE u.status = 'active'
      ORDER BY u.created_at ASC
    `);
    res.json(
      rows.map((r) => ({
        id: r.id,
        username: r.username,
        name: r.name,
        email: r.email,
        roleId: r.role_id,
        roleName: r.role_name,
        roleColor: normalizeColor(r.role_color),
        roleDescription: r.role_description || '',
        department: r.department,
        shift: r.shift,
        avatar: r.avatar,
        plantId: r.plant_id || 'PL01',
        plantName: r.plant_name || 'Plant 01 • Shamshabad Central',
      }))
    );
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
