import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config(); // fallback to cwd .env as well

// Database connection parameters (defaults to central Server MySQL DB)
const DB_HOST = process.env.APARNA_DB_HOST || process.env.APARNA_HOST || process.env.DB_HOST || '213.210.37.249';
const DB_PORT = Number(process.env.APARNA_DB_PORT || process.env.APARNA_PORT || process.env.DB_PORT) || 3306;
const DB_USER = process.env.APARNA_DB_USER || process.env.APARNA_USER || process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.APARNA_DB_PASSWORD || process.env.APARNA_PASSWORD || process.env.DB_PASSWORD || 'dharani_db_pass';
const DB_NAME = process.env.APARNA_DB_NAME || process.env.APARNA_NAME || process.env.DB_NAME || 'Aparna_RMC_Db';

// 1. Initialization pool (multipleStatements: true) strictly for DDL migrations & seeds at startup
const initPoolWithoutDb = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  multipleStatements: true,
  waitForConnections: true,
  connectionLimit: 5,
  queueLimit: 0,
});

const initPool = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  multipleStatements: true,
  waitForConnections: true,
  connectionLimit: 5,
  queueLimit: 0,
});

// 2. Operational query pool (multipleStatements: false) to block stacked-query SQL injection
const pool = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  multipleStatements: false,
  waitForConnections: true,
  connectionLimit: 15,
  queueLimit: 0,
});

// Test connection (connect directly to DB first; only attempt CREATE DATABASE if missing)
async function testConnection() {
  try {
    const dbConnection = await pool.getConnection();
    await dbConnection.query('SELECT 1');
    console.log(`✅ MySQL Server Database connected successfully! (${DB_HOST}:${DB_PORT}/${DB_NAME})`);
    dbConnection.release();
    return true;
  } catch (error) {
    if (error.code === 'ER_BAD_DB_ERROR') {
      try {
        const connection = await initPoolWithoutDb.getConnection();
        await connection.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
        connection.release();
        const dbConnection = await pool.getConnection();
        console.log(`✅ MySQL Server Database created & connected! (${DB_HOST}:${DB_PORT}/${DB_NAME})`);
        dbConnection.release();
        return true;
      } catch (createErr) {
        console.error('❌ MySQL connection failed:', createErr.message);
        return false;
      }
    }
    console.error(`❌ MySQL connection failed (${DB_HOST}:${DB_PORT}/${DB_NAME}):`, error.message);
    return false;
  }
}

async function ensureColumn(conn, dbName, tableName, columnName, alterSql) {
  try {
    const [cols] = await conn.query(
      `SHOW COLUMNS FROM \`${tableName}\` LIKE ?`,
      [columnName]
    );
    if (cols.length === 0) {
      await conn.query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${alterSql}`);
    }
  } catch (err) {
    console.warn(`Column check note (${tableName}.${columnName}):`, err.message);
  }
}

// Initialize database and tables using initPool
async function initializeDatabase() {
  try {
    const dbName = DB_NAME;
    let dbConnection;
    try {
      dbConnection = await initPool.getConnection();
    } catch (err) {
      if (err.code === 'ER_BAD_DB_ERROR') {
        const connection = await initPoolWithoutDb.getConnection();
        await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
        connection.release();
        dbConnection = await initPool.getConnection();
      } else {
        throw err;
      }
    }
    console.log(`✅ Server Database '${dbName}' ready (${DB_HOST}:${DB_PORT})`);
    const { hashPassword, isPlaintextPassword } = await import('./security.js');

    // =========================================================================
    // A. User & Role Security Tables
    // =========================================================================
    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(128) NOT NULL,
        description TEXT,
        color VARCHAR(32) DEFAULT 'blue',
        modules JSON,
        permissions JSON,
        is_system BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const defaultRoles = [
      {
        id: 'super_admin',
        name: 'Super Admin',
        description: 'Full unrestricted enterprise control over all plants, modules, security, devices, and settings.',
        color: 'purple',
        modules: ['*', '/', '/weighbridge', '/reports', '/plants', '/users', '/device-config', '/settings', '/company-settings'],
        permissions: [
          'all:manage', '*',
          'rbac:tab_users', 'rbac:tab_roles', 'rbac:tab_audit', 'rbac:refresh',
          'users:create', 'users:edit', 'users:delete', 'users:print_images_control',
          'roles:create', 'roles:edit', 'roles:delete', 'rbac:audit_refresh',
          'device:tab_cameras', 'device:tab_scale', 'device:tab_printers', 'device:tab_ftp',
          'settings:tab_profile', 'settings:tab_branding', 'settings:tab_security', 'settings:save',
          'config:manage', 'weighbridge:print_images',
        ],
        isSystem: true,
      },
      {
        id: 'admin',
        name: 'Admin',
        description: 'Administrator with all-plant access across assigned operational and user management modules.',
        color: 'blue',
        modules: ['/', '/weighbridge', '/reports', '/users'],
        permissions: [
          'rbac:tab_users', 'rbac:tab_roles', 'rbac:tab_audit', 'rbac:refresh',
          'users:create', 'users:edit', 'users:delete', 'users:print_images_control',
          'roles:create', 'roles:edit', 'rbac:audit_refresh',
          'weighbridge:print_images',
          'dashboard:kpi_summary', 'dashboard:plant_chart', 'dashboard:plant_table',
          'dashboard:vehicle_trips', 'dashboard:recent_captures', 'dashboard:configured',
        ],
        isSystem: true,
      },
      {
        id: 'weighbridge_operator',
        name: 'Weighbridge In-charge / Operator',
        description: 'Operational access to Weighbridge and Reports for their assigned plant.',
        color: 'emerald',
        modules: ['/', '/weighbridge', '/reports'],
        permissions: ['weighbridge:capture', 'weighbridge:tare', 'weighbridge:gross', 'gate:read'],
        isSystem: true,
      },
    ];

    for (const r of defaultRoles) {
      await dbConnection.query(
        `INSERT IGNORE INTO roles (id, name, description, color, modules, permissions, is_system)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [r.id, r.name, r.description, r.color, JSON.stringify(r.modules), JSON.stringify(r.permissions), r.isSystem]
      );
    }

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(64) PRIMARY KEY,
        username VARCHAR(64) UNIQUE NOT NULL,
        name VARCHAR(128) NOT NULL,
        email VARCHAR(128) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role_id VARCHAR(64) NOT NULL,
        role_name VARCHAR(128) NOT NULL,
        phone VARCHAR(32),
        department VARCHAR(64),
        shift VARCHAR(64),
        status VARCHAR(32) DEFAULT 'active',
        avatar VARCHAR(255),
        allow_print_images BOOLEAN DEFAULT FALSE,
        last_login TIMESTAMP NULL,
        plant_id VARCHAR(64) DEFAULT 'PL01',
        plant_name VARCHAR(128),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_users_role (role_id),
        INDEX idx_users_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await ensureColumn(dbConnection, dbName, 'users', 'allow_print_images', 'allow_print_images BOOLEAN DEFAULT FALSE');
    await ensureColumn(dbConnection, dbName, 'users', 'plant_id', "plant_id VARCHAR(64) DEFAULT 'PL01'");
    await ensureColumn(dbConnection, dbName, 'users', 'plant_name', 'plant_name VARCHAR(128)');

    // Enable allow_print_images for admin roles if not yet set
    await dbConnection.query(
      `UPDATE users SET allow_print_images = TRUE WHERE role_id IN ('super_admin', 'admin') AND (allow_print_images IS NULL OR allow_print_images = FALSE)`
    );

    // Seed essential superadmin user with salted scrypt hash (demo users gated behind SEED_DEMO_DATA)
    const defaultUsers = [
      {
        id: 'USR-SUPER-001',
        username: 'superadmin',
        name: 'Super Admin',
        email: 'superadmin@aparnarmc.com',
        password: process.env.DEFAULT_SUPERADMIN_PASSWORD || 'superadmin123',
        roleId: 'super_admin',
        roleName: 'Super Admin',
        department: 'Corporate Administration',
        shift: 'All Shifts',
        allowPrintImages: true,
        plantId: 'all',
        plantName: 'All Plants (Super Admin)',
      },
      ...(process.env.SEED_DEMO_DATA === 'true'
        ? [
            {
              id: 'USR-WEIGH-001',
              username: 'weigh_op',
              name: 'Ramesh Kulkarni (Weighbridge)',
              email: 'weigh.op@aparnarmc.com',
              password: process.env.DEFAULT_WEIGH_PASSWORD || 'weigh123',
              roleId: 'weighbridge_operator',
              roleName: 'Weighbridge In-charge / Operator',
              department: 'Weighbridge Operations',
              shift: 'Morning Shift (06:00 - 14:00)',
              allowPrintImages: false,
              plantId: 'PL01',
              plantName: 'Plant 01 • Shamshabad Central',
            },
          ]
        : []),
    ];

    for (const u of defaultUsers) {
      await dbConnection.query(
        `INSERT IGNORE INTO users (id, username, name, email, password_hash, role_id, role_name, department, shift, status, allow_print_images, plant_id, plant_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
          u.id, u.username, u.name, u.email, hashPassword(u.password),
          u.roleId, u.roleName, u.department, u.shift, u.allowPrintImages, u.plantId, u.plantName,
        ]
      );
    }

    // Auto-upgrade any legacy plaintext passwords on startup
    const [allUsers] = await dbConnection.query('SELECT id, password_hash FROM users');
    for (const u of allUsers) {
      if (u.password_hash && isPlaintextPassword(u.password_hash)) {
        await dbConnection.query('UPDATE users SET password_hash = ? WHERE id = ?', [
          hashPassword(u.password_hash),
          u.id,
        ]);
      }
    }

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS plants (
        id VARCHAR(64) PRIMARY KEY,
        code VARCHAR(64) UNIQUE NOT NULL,
        name VARCHAR(128) NOT NULL,
        location VARCHAR(255) NOT NULL,
        city VARCHAR(64) DEFAULT 'Hyderabad',
        capacity_per_hour INT DEFAULT 120,
        contact_person VARCHAR(128),
        contact_phone VARCHAR(32),
        contact_email VARCHAR(128),
        status VARCHAR(32) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_plants_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const [pCnt] = await dbConnection.query('SELECT COUNT(*) as cnt FROM plants');
    if (process.env.SEED_DEMO_DATA === 'true' && pCnt[0]?.cnt === 0) {
      await dbConnection.query(`
        INSERT IGNORE INTO plants (id, code, name, location, city, capacity_per_hour, contact_person, contact_phone, contact_email, status)
        VALUES
          ('PL01', 'PLANT_001', 'Plant 01 • Shamshabad Central', 'Plot 42, Hardware Park, Shamshabad', 'Hyderabad', 120, 'K. V. Rao', '+91 98490 12345', 'shamshabad.plant@aparna-rmc.com', 'active'),
          ('PL02', 'PLANT_002', 'Plant 02 • Miyapur Metro', 'Sy. No. 108, IDA Bollaram Rd, Miyapur', 'Hyderabad', 90, 'S. N. Reddy', '+91 98490 23456', 'miyapur.plant@aparna-rmc.com', 'active'),
          ('PL03', 'PLANT_003', 'Plant 03 • Gachibowli Tech Zone', 'Nanakramguda Financial District', 'Hyderabad', 150, 'P. Srinivas', '+91 98490 34567', 'gachibowli.plant@aparna-rmc.com', 'active'),
          ('PL04', 'PLANT_004', 'Plant 04 • Medchal Industrial', 'Phase-II IDA, Medchal Highway', 'Hyderabad', 60, 'V. Raman', '+91 98490 45678', 'medchal.plant@aparna-rmc.com', 'maintenance')
      `);
    }

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id VARCHAR(64) PRIMARY KEY,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        module VARCHAR(64) NOT NULL,
        action VARCHAR(64) NOT NULL,
        entity_id VARCHAR(128),
        entity_type VARCHAR(128),
        performed_by JSON,
        details TEXT,
        severity VARCHAR(32) DEFAULT 'info',
        previous_state JSON,
        new_state JSON,
        metadata JSON,
        user_id VARCHAR(64),
        user_name VARCHAR(128),
        status VARCHAR(32) DEFAULT 'SUCCESS',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_audit_timestamp (timestamp),
        INDEX idx_audit_module (module)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'previous_state', 'previous_state JSON');
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'new_state', 'new_state JSON');
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'metadata', 'metadata JSON');
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'user_id', 'user_id VARCHAR(64)');
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'user_name', 'user_name VARCHAR(128)');
    await ensureColumn(dbConnection, dbName, 'audit_logs', 'status', "status VARCHAR(32) DEFAULT 'SUCCESS'");

    // =========================================================================
    // B. Device Configuration Tables
    // =========================================================================
    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS camera_devices (
        id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
        device_id VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        model VARCHAR(100) NOT NULL,
        location VARCHAR(50) NOT NULL,
        plant_id VARCHAR(64) NOT NULL DEFAULT 'PL01',
        ip_address VARCHAR(45) NOT NULL,
        mac_address VARCHAR(17),
        status VARCHAR(20) NOT NULL DEFAULT 'offline',
        last_seen DATETIME,
        firmware VARCHAR(50),
        show_on_dashboard BOOLEAN NOT NULL DEFAULT TRUE,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_device_id (device_id),
        INDEX idx_location (location),
        INDEX idx_plant_id (plant_id),
        INDEX idx_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await ensureColumn(dbConnection, dbName, 'camera_devices', 'show_on_dashboard', 'show_on_dashboard BOOLEAN NOT NULL DEFAULT TRUE');
    await ensureColumn(dbConnection, dbName, 'camera_devices', 'plant_id', "plant_id VARCHAR(64) NOT NULL DEFAULT 'PL01'");

    const [camCount] = await dbConnection.query('SELECT COUNT(*) as cnt FROM camera_devices');
    if (process.env.SEED_DEMO_DATA === 'true' && camCount[0]?.cnt === 0) {
      await dbConnection.query(`
        INSERT INTO camera_devices (device_id, name, model, location, plant_id, ip_address, mac_address, status, firmware, show_on_dashboard, last_seen)
        VALUES
          ('cam_gate_1', 'Main Gate - Entry ANPR Camera', 'Hikvision / ANPR Smart Cam', 'entry', 'PL01', '192.168.0.101', 'AA:BB:CC:DD:EE:01', 'online', 'V5.5.800', TRUE, NOW()),
          ('cam_scale_1', 'Weighbridge Scale Camera', 'Hikvision / IP Network Cam', 'weighbridge', 'PL01', '192.168.0.99', 'AA:BB:CC:DD:EE:02', 'online', 'V5.5.800', TRUE, NOW())
      `);
    }

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS device_rtsp_config (
        id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
        device_id VARCHAR(50) UNIQUE NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        url TEXT,
        direct_url TEXT,
        use_direct_url BOOLEAN NOT NULL DEFAULT TRUE,
        port INT NOT NULL DEFAULT 554,
        username VARCHAR(255),
        password VARCHAR(255),
        stream_path VARCHAR(500) NOT NULL DEFAULT '/ch1/sub/av_stream',
        transport VARCHAR(10) NOT NULL DEFAULT 'tcp',
        reconnect_interval INT NOT NULL DEFAULT 5,
        buffer_size INT NOT NULL DEFAULT 1024,
        low_latency_mode BOOLEAN NOT NULL DEFAULT TRUE,
        hls_proxy_url TEXT,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (device_id) REFERENCES camera_devices(device_id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS device_network_config (
        id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
        device_id VARCHAR(50) UNIQUE NOT NULL,
        ip_address VARCHAR(45) NOT NULL,
        subnet_mask VARCHAR(45) NOT NULL DEFAULT '255.255.255.0',
        gateway VARCHAR(45) NOT NULL,
        primary_dns VARCHAR(45) NOT NULL DEFAULT '8.8.8.8',
        secondary_dns VARCHAR(45) DEFAULT '8.8.4.4',
        dhcp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (device_id) REFERENCES camera_devices(device_id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS anpr_config (
        camera_id VARCHAR(50) NOT NULL PRIMARY KEY,
        enabled TINYINT(1) DEFAULT 1,
        min_confidence DECIMAL(5,4) DEFAULT 0.8500,
        auto_confirm_threshold DECIMAL(5,4) DEFAULT 0.9500,
        capture_interval INT DEFAULT 5,
        region VARCHAR(50) DEFAULT 'IN',
        processing_mode VARCHAR(50) DEFAULT 'edge',
        api_key VARCHAR(255) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS weighbridge_devices (
        id VARCHAR(64) PRIMARY KEY,
        device_code VARCHAR(64) DEFAULT 'VMS',
        display_name VARCHAR(128),
        manufacturer VARCHAR(100),
        model VARCHAR(100),
        serial_number VARCHAR(100),
        capacity_kg INT DEFAULT 50000,
        port VARCHAR(32) DEFAULT 'COM3',
        baud_rate INT DEFAULT 2400,
        interface_type VARCHAR(32) DEFAULT 'RS232',
        data_bits INT DEFAULT 8,
        stop_bits INT DEFAULT 1,
        parity VARCHAR(32) DEFAULT 'none',
        sample_time_ms INT DEFAULT 1000,
        byte_range VARCHAR(32) DEFAULT '1-8',
        unit_type VARCHAR(32) DEFAULT 'Qtl',
        mode VARCHAR(32) DEFAULT 'serial',
        file_path VARCHAR(255),
        tcp_host VARCHAR(64),
        tcp_port INT DEFAULT 4001,
        is_active BOOLEAN DEFAULT TRUE,
        status VARCHAR(32) DEFAULT 'online',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS printer_devices (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(128) NOT NULL,
        model VARCHAR(128),
        type VARCHAR(64) DEFAULT 'thermal_80mm',
        connection_type VARCHAR(64) DEFAULT 'system',
        ip_address VARCHAR(45) NULL,
        port INT DEFAULT 9100,
        paper_size VARCHAR(32) DEFAULT '80mm',
        copies INT DEFAULT 1,
        auto_print_on_completion BOOLEAN DEFAULT FALSE,
        print_qr_code BOOLEAN DEFAULT TRUE,
        print_images BOOLEAN DEFAULT TRUE,
        is_default BOOLEAN DEFAULT FALSE,
        status VARCHAR(32) DEFAULT 'online',
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS ftp_configs (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(128) NOT NULL,
        host VARCHAR(255) NOT NULL,
        port INT DEFAULT 2121,
        username VARCHAR(128) NOT NULL,
        password VARCHAR(255) NOT NULL,
        remote_dir VARCHAR(255) DEFAULT '/',
        secure BOOLEAN DEFAULT FALSE,
        passive BOOLEAN DEFAULT TRUE,
        is_active BOOLEAN DEFAULT TRUE,
        status VARCHAR(32) DEFAULT 'online',
        purpose VARCHAR(64) DEFAULT 'anpr_snapshots',
        last_test_at DATETIME NULL,
        last_test_status VARCHAR(32) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // =========================================================================
    // C. Company & Settings Table
    // =========================================================================
    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS company_settings (
        id VARCHAR(64) PRIMARY KEY,
        company_name VARCHAR(255),
        firm_name VARCHAR(255),
        plant_name VARCHAR(255),
        plant_code VARCHAR(64) DEFAULT 'PLANT_001',
        tagline VARCHAR(255),
        logo_url LONGTEXT,
        address TEXT,
        city VARCHAR(100),
        state VARCHAR(100),
        pincode VARCHAR(20),
        phone VARCHAR(50),
        email VARCHAR(100),
        website VARCHAR(255),
        gstin VARCHAR(50),
        weighbridge_license VARCHAR(100),
        scale_model VARCHAR(100),
        scale_capacity VARCHAR(50),
        scale_division VARCHAR(50),
        currency VARCHAR(10) DEFAULT '₹',
        weighbridge_defaults JSON,
        invoice_terms TEXT,
        weigh_slip_notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(
      `INSERT IGNORE INTO company_settings
       (id, company_name, firm_name, plant_name, plant_code, tagline, address, city, state, pincode, phone, email, gstin, weighbridge_license, scale_model, scale_capacity, scale_division, currency, weighbridge_defaults)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'default_company',
        'Aparna RMC Enterprise',
        'Aparna Ready Mix Concrete Pvt. Ltd.',
        'Plant 01 • Shamshabad Central',
        'PLANT_001',
        'Automated Gate-to-Exit RMC Operations',
        'Survey No. 42, Industrial Estate, Shamshabad',
        'Hyderabad',
        'Telangana',
        '501218',
        '+91 40 2345 6789',
        'ops@aparnarmc.com',
        '36AABCA1234F1Z5',
        'WB-TS-2026-001',
        'Mettler Toledo 8142',
        '60000 kg',
        '10 kg',
        '₹',
        JSON.stringify({}),
      ]
    );

    // =========================================================================
    // D. Cross-Module Operational Columns (anpr_evidence, anpr_events, etc.)
    // =========================================================================
    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS anpr_evidence (
        id VARCHAR(100) PRIMARY KEY,
        event_id VARCHAR(100),
        evidence_type VARCHAR(50) DEFAULT 'IMAGE',
        url TEXT,
        thumbnail_url TEXT,
        angle VARCHAR(50) DEFAULT 'overview',
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        metadata JSON,
        file_size INT DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await dbConnection.query(`
      CREATE TABLE IF NOT EXISTS vehicle_gate_movements (
        id VARCHAR(64) PRIMARY KEY,
        plant_id VARCHAR(64) NOT NULL,
        plant_name VARCHAR(128),
        vehicle_reg_no VARCHAR(50) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'in',
        trip_pattern VARCHAR(20) NULL,
        entry_time DATETIME NULL,
        exit_time DATETIME NULL,
        entry_weight_kg DECIMAL(12,2) NULL,
        exit_weight_kg DECIMAL(12,2) NULL,
        entry_photos_json JSON,
        exit_photos_json JSON,
        operator_id VARCHAR(64),
        operator_name VARCHAR(128),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_vgm_plant (plant_id),
        INDEX idx_vgm_vehicle (vehicle_reg_no),
        INDEX idx_vgm_status (status),
        INDEX idx_vgm_entry_time (entry_time)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await ensureColumn(dbConnection, dbName, 'vehicle_gate_movements', 'trip_pattern', 'trip_pattern VARCHAR(20) NULL AFTER status');
    await dbConnection.query('ALTER TABLE vehicle_gate_movements MODIFY COLUMN entry_time DATETIME NULL').catch(() => {});

    console.log('✅ Database tables created/verified successfully!');
    dbConnection.release();
    return true;
  } catch (error) {
    console.error('❌ Database initialization failed:', error.message);
    return false;
  }
}

export { pool, initPool, testConnection, initializeDatabase };
