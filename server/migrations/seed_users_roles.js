import { pool } from '../db.js';
import { hashPassword } from '../auth-security.js';

export const REMOVED_ROLE_IDS = [
  'batching_operator',
  'accounts_manager',
  'dispatch_officer',
  'fleet_manager',
  'plant_user',
  'qc_inspector',
  'gate_operator',
];

export const initialRoles = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Full unrestricted enterprise control across all plants, modules, security, devices, and settings.',
    color: 'purple',
    modules: [
      '*', '/', '/gate-monitor', '/weighbridge', '/reports',
      '/plants', '/users', '/device-config', '/settings', '/company-settings',
    ],
    permissions: [
      'all:manage', '*',
      'rbac:tab_users', 'rbac:tab_roles', 'rbac:tab_audit', 'rbac:refresh',
      'users:create', 'users:edit', 'users:delete', 'users:print_images_control',
      'roles:create', 'roles:edit', 'roles:delete', 'rbac:audit_refresh',
      'device:tab_cameras', 'device:tab_scale', 'device:tab_printers', 'device:tab_ftp',
      'settings:tab_profile', 'settings:tab_branding', 'settings:tab_security', 'settings:save',
      'config:manage', 'weighbridge:print_images',
    ],
    is_system: true,
  },
  {
    id: 'admin',
    name: 'Admin',
    description: 'Administrator with all-plant access across assigned operational and user management modules.',
    color: 'blue',
    modules: [
      '/', '/gate-monitor', '/weighbridge', '/reports', '/users',
    ],
    permissions: [
      'rbac:tab_users', 'rbac:tab_roles', 'rbac:tab_audit', 'rbac:refresh',
      'users:create', 'users:edit', 'users:delete', 'users:print_images_control',
      'roles:create', 'roles:edit', 'rbac:audit_refresh',
      'weighbridge:print_images',
      'dashboard:kpi_summary', 'dashboard:plant_chart', 'dashboard:plant_table',
      'dashboard:vehicle_trips', 'dashboard:recent_captures', 'dashboard:configured',
    ],
    is_system: true,
  },
  {
    id: 'weighbridge_operator',
    name: 'Weighbridge In-charge / Operator',
    description: 'Performs precision tare and gross weighment captures, scale checks, and gate monitoring for their assigned plant.',
    color: 'emerald',
    modules: ['/', '/weighbridge', '/gate-monitor', '/reports'],
    permissions: ['weighbridge:capture', 'weighbridge:tare', 'weighbridge:gross', 'gate:read'],
    is_system: true,
  },
];

export const initialUsers = [
  {
    id: 'USR-SUPER-001',
    username: 'superadmin',
    name: 'Super Admin',
    email: 'superadmin@aparnarmc.com',
    password_hash: hashPassword('superadmin123'),
    role_id: 'super_admin',
    role_name: 'Super Admin',
    plant_id: 'all',
    plant_name: 'All Plants (Super Admin)',
    phone: '+91 98200 00001',
    department: 'Corporate Administration',
    shift: 'All Shifts',
    status: 'active',
  },
  ...(process.env.SEED_DEMO_DATA === 'true'
    ? [
        {
          id: 'USR-WEIGH-001',
          username: 'weigh_op',
          name: 'Ramesh Kulkarni (Weighbridge)',
          email: 'weigh.op@aparnarmc.com',
          password_hash: hashPassword('weigh123'),
          role_id: 'weighbridge_operator',
          role_name: 'Weighbridge In-charge / Operator',
          plant_id: 'PL01',
          plant_name: 'Plant 01 • Shamshabad Central',
          phone: '+91 98200 30001',
          department: 'Weighbridge Operations',
          shift: 'Morning Shift (06:00 - 14:00)',
          status: 'active',
        },
      ]
    : []),
];

export async function seedUsersAndRoles() {
  console.log('🌱 Syncing clean roles and users...');

  // 1. Seed initial system roles if missing; preserve Super Admin's customized permissions on existing roles
  for (const role of initialRoles) {
    const [existing] = await pool.query('SELECT id, name, modules, permissions FROM roles WHERE id = ?', [role.id]);
    if (existing.length === 0) {
      await pool.query(
        `INSERT INTO roles (id, name, description, color, modules, permissions, is_system)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          role.id,
          role.name,
          role.description,
          role.color,
          JSON.stringify(role.modules),
          JSON.stringify(role.permissions),
          role.is_system,
        ]
      );
    } else if (role.id === 'admin') {
      const row = existing[0];
      let currentPerms = [];
      try {
        currentPerms = typeof row.permissions === 'string' ? JSON.parse(row.permissions || '[]') : (row.permissions || []);
      } catch {
        currentPerms = [];
      }
      const hasDashboardMarker = currentPerms.some((p) => String(p).startsWith('dashboard:'));
      const nextPerms = hasDashboardMarker
        ? currentPerms
        : [
            ...currentPerms,
            'dashboard:kpi_summary',
            'dashboard:plant_chart',
            'dashboard:plant_table',
            'dashboard:vehicle_trips',
            'dashboard:recent_captures',
            'dashboard:configured',
          ];
      const nextName = row.name === 'Plant Head / Admin' ? 'Admin' : row.name;
      if (!hasDashboardMarker || nextName !== row.name) {
        await pool.query(
          'UPDATE roles SET name = ?, permissions = ? WHERE id = ?',
          [nextName, JSON.stringify(nextPerms), role.id]
        );
      }
    }
  }

  // 2. Seed initial users if absent
  for (const user of initialUsers) {
    const [existing] = await pool.query(
      'SELECT id FROM users WHERE id = ? OR username = ?',
      [user.id, user.username]
    );
    if (existing.length === 0) {
      await pool.query(
        `INSERT INTO users (id, username, name, email, password_hash, role_id, role_name, plant_id, plant_name, phone, department, shift, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          user.id,
          user.username,
          user.name,
          user.email,
          user.password_hash,
          user.role_id,
          user.role_name,
          user.plant_id,
          user.plant_name,
          user.phone,
          user.department,
          user.shift,
          user.status,
        ]
      );
    }
  }

  // Ensure super_admin and admin users always have 'all' plant scope and synced role_name
  await pool.query(
    `UPDATE users SET plant_id = 'all', plant_name = 'All Plants (Super Admin)', role_name = 'Super Admin' WHERE role_id = 'super_admin'`
  ).catch(() => {});
  await pool.query(
    `UPDATE users SET plant_id = 'all', plant_name = 'All Plants', role_name = 'Admin' WHERE role_id = 'admin'`
  ).catch(() => {});
  await pool.query(
    `UPDATE users u INNER JOIN roles r ON u.role_id = r.id SET u.role_name = r.name`
  ).catch(() => {});

  console.log('✅ Clean roles and users synchronized!');
}
