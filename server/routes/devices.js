import express from 'express';
import * as ftp from 'basic-ftp';
import { pool } from '../db.js';
import scaleService from '../scale-service.js';
import {
  encryptSecret,
  decryptSecret,
  maskSecret,
  isMaskedPlaceholder,
  requirePermission,
  getCallerRbacContext,
} from '../security.js';

const router = express.Router();

async function logDeviceAudit(req, action, entityId, entityType, details, severity = 'info') {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const id = `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const performedBy = ctx?.user
      ? { id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }
      : { id: 'system', name: 'System', role: 'system' };
    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'device', ?, ?, ?, ?, ?, ?, ?, ?, 'SUCCESS')`,
      [id, action, entityId, entityType, JSON.stringify(performedBy), details, severity, performedBy.id, performedBy.name]
    );
  } catch {
    // non-fatal
  }
}

function reloadLiveScaleService(deviceRow) {
  if (!deviceRow || !scaleService || typeof scaleService.updateConfig !== 'function') return;
  const modeMap = {
    serial: 'serial',
    tcp: 'tcp',
    file_monitor: 'file_monitor',
  };
  scaleService.updateConfig({
    indicatorModel: deviceRow.model || deviceRow.display_name || 'Mettler Toledo 8142',
    connectionMode: modeMap[deviceRow.mode] || 'serial',
    serialPort: deviceRow.port || 'COM3',
    baudRate: Number(deviceRow.baud_rate) || 2400,
    tcpHost: deviceRow.tcp_host || '192.168.0.150',
    tcpPort: Number(deviceRow.tcp_port) || 4001,
    unit: deviceRow.unit_type || 'kg',
    updateIntervalMs: Number(deviceRow.sample_time_ms) || 1000,
  });
}

// ============================================================================
// 1. WEIGHBRIDGE SCALE DEVICES (/api/weighbridge-devices)
// ============================================================================

const formatScaleDevice = (r) => ({
  id: r.id,
  deviceCode: r.device_code,
  displayName: r.display_name || r.device_code,
  manufacturer: r.manufacturer || '',
  model: r.model || '',
  serialNumber: r.serial_number || '',
  capacityKg: Number(r.capacity_kg || 50000),
  port: r.port || 'COM3',
  baudRate: Number(r.baud_rate || 2400),
  interfaceType: r.interface_type || 'RS232',
  dataBits: Number(r.data_bits || 8),
  stopBits: Number(r.stop_bits || 1),
  parity: r.parity || 'none',
  sampleTimeMs: Number(r.sample_time_ms || 1000),
  byteRange: r.byte_range || '1-8',
  unitType: r.unit_type || 'Qtl',
  mode: r.mode || 'serial',
  filePath: r.file_path || '',
  tcpHost: r.tcp_host || '',
  tcpPort: Number(r.tcp_port || 4001),
  isActive: Boolean(r.is_active),
  status: r.status || 'online',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

router.get('/weighbridge-devices', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM weighbridge_devices ORDER BY is_active DESC, created_at ASC');
    res.json(rows.map(formatScaleDevice));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/weighbridge-devices', requirePermission('device:tab_scale', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const d = req.body;
    const id = d.id || `wb_${Date.now()}`;
    const isActive = d.isActive !== undefined ? Boolean(d.isActive) : true;

    await conn.beginTransaction();
    if (isActive) {
      await conn.query('UPDATE weighbridge_devices SET is_active = FALSE');
    }

    await conn.query(
      `INSERT INTO weighbridge_devices
       (id, device_code, display_name, manufacturer, model, serial_number, capacity_kg,
        port, baud_rate, interface_type, data_bits, stop_bits, parity, sample_time_ms,
        byte_range, unit_type, mode, file_path, tcp_host, tcp_port, is_active, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        d.deviceCode || 'VMS',
        d.displayName || d.deviceCode || 'Weighbridge Indicator',
        d.manufacturer || '',
        d.model || '',
        d.serialNumber || '',
        Number(d.capacityKg) || 50000,
        d.port || 'COM3',
        Number(d.baudRate) || 2400,
        d.interfaceType || 'RS232',
        Number(d.dataBits) || 8,
        Number(d.stopBits) || 1,
        d.parity || 'none',
        Number(d.sampleTimeMs) || 1000,
        d.byteRange || '1-8',
        d.unitType || 'Qtl',
        d.mode || 'serial',
        d.filePath || null,
        d.tcpHost || null,
        Number(d.tcpPort) || 4001,
        isActive,
        d.status || 'online',
      ]
    );
    await conn.commit();

    const [created] = await pool.query('SELECT * FROM weighbridge_devices WHERE id = ?', [id]);
    if (isActive && created[0]) reloadLiveScaleService(created[0]);
    await logDeviceAudit(req, 'CREATE_WEIGHBRIDGE_DEVICE', id, 'WEIGHBRIDGE_DEVICE', `Created weighbridge indicator '${created[0]?.display_name}'`);
    res.status(201).json(formatScaleDevice(created[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.put('/weighbridge-devices/:id', requirePermission('device:tab_scale', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const d = req.body;
    const [existingRows] = await conn.query('SELECT * FROM weighbridge_devices WHERE id = ?', [id]);
    if (existingRows.length === 0) return res.status(404).json({ error: 'Weighbridge device not found' });
    const ex = existingRows[0];

    const isActive = d.isActive !== undefined ? Boolean(d.isActive) : Boolean(ex.is_active);
    await conn.beginTransaction();
    if (isActive) {
      await conn.query('UPDATE weighbridge_devices SET is_active = FALSE WHERE id != ?', [id]);
    }

    await conn.query(
      `UPDATE weighbridge_devices
       SET device_code = ?, display_name = ?, manufacturer = ?, model = ?, serial_number = ?,
           capacity_kg = ?, port = ?, baud_rate = ?, interface_type = ?, data_bits = ?,
           stop_bits = ?, parity = ?, sample_time_ms = ?, byte_range = ?, unit_type = ?,
           mode = ?, file_path = ?, tcp_host = ?, tcp_port = ?, is_active = ?, status = ?
       WHERE id = ?`,
      [
        d.deviceCode ?? ex.device_code,
        d.displayName ?? ex.display_name,
        d.manufacturer ?? ex.manufacturer,
        d.model ?? ex.model,
        d.serialNumber ?? ex.serial_number,
        d.capacityKg !== undefined ? Number(d.capacityKg) : ex.capacity_kg,
        d.port ?? ex.port,
        d.baudRate !== undefined ? Number(d.baudRate) : ex.baud_rate,
        d.interfaceType ?? ex.interface_type,
        d.dataBits !== undefined ? Number(d.dataBits) : ex.data_bits,
        d.stopBits !== undefined ? Number(d.stopBits) : ex.stop_bits,
        d.parity ?? ex.parity,
        d.sampleTimeMs !== undefined ? Number(d.sampleTimeMs) : ex.sample_time_ms,
        d.byteRange ?? ex.byte_range,
        d.unitType ?? ex.unit_type,
        d.mode ?? ex.mode,
        d.filePath !== undefined ? d.filePath : ex.file_path,
        d.tcpHost !== undefined ? d.tcpHost : ex.tcp_host,
        d.tcpPort !== undefined ? Number(d.tcpPort) : ex.tcp_port,
        isActive,
        d.status ?? ex.status,
        id,
      ]
    );
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM weighbridge_devices WHERE id = ?', [id]);
    if (isActive && updated[0]) reloadLiveScaleService(updated[0]);
    await logDeviceAudit(req, 'UPDATE_WEIGHBRIDGE_DEVICE', id, 'WEIGHBRIDGE_DEVICE', `Updated weighbridge indicator '${updated[0]?.display_name}'`);
    res.json(formatScaleDevice(updated[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.delete('/weighbridge-devices/:id', requirePermission('device:tab_scale', 'config:manage'), async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM weighbridge_devices WHERE id = ?', [id]);
    await logDeviceAudit(req, 'DELETE_WEIGHBRIDGE_DEVICE', id, 'WEIGHBRIDGE_DEVICE', `Deleted weighbridge device '${id}'`, 'warning');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/weighbridge-devices/:id/activate', requirePermission('device:tab_scale', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const [rows] = await conn.query('SELECT * FROM weighbridge_devices WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Weighbridge device not found' });

    await conn.beginTransaction();
    await conn.query('UPDATE weighbridge_devices SET is_active = FALSE');
    await conn.query("UPDATE weighbridge_devices SET is_active = TRUE, status = 'online' WHERE id = ?", [id]);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM weighbridge_devices WHERE id = ?', [id]);
    reloadLiveScaleService(updated[0]);
    await logDeviceAudit(req, 'ACTIVATE_WEIGHBRIDGE_DEVICE', id, 'WEIGHBRIDGE_DEVICE', `Activated weighbridge indicator '${updated[0]?.display_name}'`);
    res.json({ success: true, device: formatScaleDevice(updated[0]) });
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

// ============================================================================
// 2. PRINTERS (/api/printers)
// ============================================================================

const formatPrinter = (r) => ({
  id: r.id,
  name: r.name,
  model: r.model || '',
  type: r.type || 'thermal_80mm',
  connectionType: r.connection_type || 'system',
  ipAddress: r.ip_address || '',
  port: Number(r.port || 9100),
  paperSize: r.paper_size || '80mm',
  copies: Number(r.copies || 1),
  autoPrintOnCompletion: Boolean(r.auto_print_on_completion),
  printQrCode: Boolean(r.print_qr_code),
  printImages: Boolean(r.print_images),
  isDefault: Boolean(r.is_default),
  status: r.status || 'online',
  notes: r.notes || '',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

router.get('/printers', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM printer_devices ORDER BY is_default DESC, created_at ASC');
    res.json(rows.map(formatPrinter));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/printers', requirePermission('device:tab_printers', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const p = req.body;
    if (!p.name) return res.status(400).json({ error: 'Printer name is required' });
    const id = p.id || `prt_${Date.now()}`;
    const isDefault = Boolean(p.isDefault);

    await conn.beginTransaction();
    if (isDefault) {
      await conn.query('UPDATE printer_devices SET is_default = FALSE');
    }

    await conn.query(
      `INSERT INTO printer_devices
       (id, name, model, type, connection_type, ip_address, port, paper_size, copies,
        auto_print_on_completion, print_qr_code, print_images, is_default, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        p.name,
        p.model || '',
        p.type || 'thermal_80mm',
        p.connectionType || 'system',
        p.ipAddress || null,
        Number(p.port) || 9100,
        p.paperSize || '80mm',
        Number(p.copies) || 1,
        Boolean(p.autoPrintOnCompletion),
        p.printQrCode !== undefined ? Boolean(p.printQrCode) : true,
        p.printImages !== undefined ? Boolean(p.printImages) : true,
        isDefault,
        p.status || 'online',
        p.notes || null,
      ]
    );
    await conn.commit();

    const [created] = await pool.query('SELECT * FROM printer_devices WHERE id = ?', [id]);
    await logDeviceAudit(req, 'CREATE_PRINTER', id, 'PRINTER', `Added printer '${p.name}'`);
    res.status(201).json(formatPrinter(created[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.put('/printers/:id', requirePermission('device:tab_printers', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const p = req.body;
    const [existingRows] = await conn.query('SELECT * FROM printer_devices WHERE id = ?', [id]);
    if (existingRows.length === 0) return res.status(404).json({ error: 'Printer not found' });
    const ex = existingRows[0];

    const isDefault = p.isDefault !== undefined ? Boolean(p.isDefault) : Boolean(ex.is_default);
    await conn.beginTransaction();
    if (isDefault) {
      await conn.query('UPDATE printer_devices SET is_default = FALSE WHERE id != ?', [id]);
    }

    await conn.query(
      `UPDATE printer_devices
       SET name = ?, model = ?, type = ?, connection_type = ?, ip_address = ?, port = ?,
           paper_size = ?, copies = ?, auto_print_on_completion = ?, print_qr_code = ?,
           print_images = ?, is_default = ?, status = ?, notes = ?
       WHERE id = ?`,
      [
        p.name ?? ex.name,
        p.model ?? ex.model,
        p.type ?? ex.type,
        p.connectionType ?? ex.connection_type,
        p.ipAddress !== undefined ? p.ipAddress : ex.ip_address,
        p.port !== undefined ? Number(p.port) : ex.port,
        p.paperSize ?? ex.paper_size,
        p.copies !== undefined ? Number(p.copies) : ex.copies,
        p.autoPrintOnCompletion !== undefined ? Boolean(p.autoPrintOnCompletion) : Boolean(ex.auto_print_on_completion),
        p.printQrCode !== undefined ? Boolean(p.printQrCode) : Boolean(ex.print_qr_code),
        p.printImages !== undefined ? Boolean(p.printImages) : Boolean(ex.print_images),
        isDefault,
        p.status ?? ex.status,
        p.notes !== undefined ? p.notes : ex.notes,
        id,
      ]
    );
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM printer_devices WHERE id = ?', [id]);
    await logDeviceAudit(req, 'UPDATE_PRINTER', id, 'PRINTER', `Updated printer '${updated[0]?.name}'`);
    res.json(formatPrinter(updated[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.delete('/printers/:id', requirePermission('device:tab_printers', 'config:manage'), async (req, res) => {
  try {
    await pool.query('DELETE FROM printer_devices WHERE id = ?', [req.params.id]);
    await logDeviceAudit(req, 'DELETE_PRINTER', req.params.id, 'PRINTER', `Deleted printer '${req.params.id}'`, 'warning');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/printers/:id/default', requirePermission('device:tab_printers', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const [rows] = await conn.query('SELECT * FROM printer_devices WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Printer not found' });

    await conn.beginTransaction();
    await conn.query('UPDATE printer_devices SET is_default = FALSE');
    await conn.query('UPDATE printer_devices SET is_default = TRUE WHERE id = ?', [id]);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM printer_devices WHERE id = ?', [id]);
    res.json({ success: true, printer: formatPrinter(updated[0]) });
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.post('/printers/:id/test', requirePermission('device:tab_printers', 'config:manage'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM printer_devices WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Printer not found' });
    const printer = formatPrinter(rows[0]);
    await logDeviceAudit(req, 'TEST_PRINTER', printer.id, 'PRINTER', `Test print triggered for '${printer.name}'`);
    res.json({
      success: true,
      message: `Test print queued for '${printer.name}' (${printer.paperSize}, ${printer.copies} copy/copies).`,
      printer,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 3. FTP PROFILES (/api/ftp-configs)
// ============================================================================

const formatFtpConfig = (r) => ({
  id: r.id,
  name: r.name,
  host: r.host,
  port: Number(r.port || 2121),
  username: r.username,
  password: maskSecret(r.password),
  remoteDir: r.remote_dir || '/',
  secure: Boolean(r.secure),
  passive: Boolean(r.passive),
  isActive: Boolean(r.is_active),
  status: r.status || 'online',
  purpose: r.purpose || 'anpr_snapshots',
  lastTestAt: r.last_test_at,
  lastTestStatus: r.last_test_status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

router.get('/ftp-configs', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM ftp_configs ORDER BY is_active DESC, created_at ASC');
    res.json(rows.map(formatFtpConfig));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/ftp-configs', requirePermission('device:tab_ftp', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const f = req.body;
    if (!f.name || !f.host || !f.username) {
      return res.status(400).json({ error: 'Name, host, and username are required' });
    }
    const id = f.id || `ftp_${Date.now()}`;
    const isActive = f.isActive !== undefined ? Boolean(f.isActive) : true;
    const encryptedPass = f.password && !isMaskedPlaceholder(f.password) ? encryptSecret(f.password) : '';

    await conn.beginTransaction();
    if (isActive) {
      await conn.query('UPDATE ftp_configs SET is_active = FALSE');
    }

    await conn.query(
      `INSERT INTO ftp_configs
       (id, name, host, port, username, password, remote_dir, secure, passive, is_active, status, purpose)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        f.name,
        f.host,
        Number(f.port) || 2121,
        f.username,
        encryptedPass,
        f.remoteDir || '/',
        Boolean(f.secure),
        f.passive !== undefined ? Boolean(f.passive) : true,
        isActive,
        f.status || 'online',
        f.purpose || 'anpr_snapshots',
      ]
    );
    await conn.commit();

    const [created] = await pool.query('SELECT * FROM ftp_configs WHERE id = ?', [id]);
    await logDeviceAudit(req, 'CREATE_FTP_CONFIG', id, 'FTP_CONFIG', `Created FTP profile '${f.name}'`);
    res.status(201).json(formatFtpConfig(created[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.put('/ftp-configs/:id', requirePermission('device:tab_ftp', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const f = req.body;
    const [existingRows] = await conn.query('SELECT * FROM ftp_configs WHERE id = ?', [id]);
    if (existingRows.length === 0) return res.status(404).json({ error: 'FTP profile not found' });
    const ex = existingRows[0];

    const isActive = f.isActive !== undefined ? Boolean(f.isActive) : Boolean(ex.is_active);
    const nextPassword =
      f.password && !isMaskedPlaceholder(f.password)
        ? encryptSecret(f.password)
        : ex.password;

    await conn.beginTransaction();
    if (isActive) {
      await conn.query('UPDATE ftp_configs SET is_active = FALSE WHERE id != ?', [id]);
    }

    await conn.query(
      `UPDATE ftp_configs
       SET name = ?, host = ?, port = ?, username = ?, password = ?,
           remote_dir = ?, secure = ?, passive = ?, is_active = ?, status = ?, purpose = ?
       WHERE id = ?`,
      [
        f.name ?? ex.name,
        f.host ?? ex.host,
        f.port !== undefined ? Number(f.port) : ex.port,
        f.username ?? ex.username,
        nextPassword,
        f.remoteDir ?? ex.remote_dir,
        f.secure !== undefined ? Boolean(f.secure) : Boolean(ex.secure),
        f.passive !== undefined ? Boolean(f.passive) : Boolean(ex.passive),
        isActive,
        f.status ?? ex.status,
        f.purpose ?? ex.purpose,
        id,
      ]
    );
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM ftp_configs WHERE id = ?', [id]);
    await logDeviceAudit(req, 'UPDATE_FTP_CONFIG', id, 'FTP_CONFIG', `Updated FTP profile '${updated[0]?.name}'`);
    res.json(formatFtpConfig(updated[0]));
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.delete('/ftp-configs/:id', requirePermission('device:tab_ftp', 'config:manage'), async (req, res) => {
  try {
    await pool.query('DELETE FROM ftp_configs WHERE id = ?', [req.params.id]);
    await logDeviceAudit(req, 'DELETE_FTP_CONFIG', req.params.id, 'FTP_CONFIG', `Deleted FTP profile '${req.params.id}'`, 'warning');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/ftp-configs/:id/activate', requirePermission('device:tab_ftp', 'config:manage'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const [rows] = await conn.query('SELECT * FROM ftp_configs WHERE id = ?', [id]);
    if (rows.length === 0) return res.status(404).json({ error: 'FTP profile not found' });

    await conn.beginTransaction();
    await conn.query('UPDATE ftp_configs SET is_active = FALSE');
    await conn.query("UPDATE ftp_configs SET is_active = TRUE, status = 'online' WHERE id = ?", [id]);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM ftp_configs WHERE id = ?', [id]);
    res.json({ success: true, config: formatFtpConfig(updated[0]) });
  } catch (error) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: error.message });
  } finally {
    conn.release();
  }
});

router.post('/ftp-configs/test', requirePermission('device:tab_ftp', 'config:manage'), async (req, res) => {
  const client = new ftp.Client(8000);
  client.ftp.verbose = false;
  try {
    const { id, host, port = 2121, username, password, remoteDir = '/', secure = false } = req.body;
    let resolvedPassword = password;

    if (id && isMaskedPlaceholder(password)) {
      const [rows] = await pool.query('SELECT password FROM ftp_configs WHERE id = ? LIMIT 1', [id]);
      if (rows.length > 0) {
        resolvedPassword = decryptSecret(rows[0].password);
      }
    } else {
      resolvedPassword = decryptSecret(password || '');
    }

    if (!host || !username) {
      return res.status(400).json({ success: false, error: 'Host and username are required for FTP test.' });
    }

    await client.access({
      host,
      port: Number(port) || 2121,
      user: username,
      password: resolvedPassword || '',
      secure: Boolean(secure),
    });

    const list = await client.list(remoteDir || '/');
    if (id) {
      await pool.query(
        "UPDATE ftp_configs SET last_test_at = NOW(), last_test_status = 'success', status = 'online' WHERE id = ?",
        [id]
      );
    }

    res.json({
      success: true,
      message: `Connected to ${host}:${port} (${list.length} entries in '${remoteDir || '/'}').`,
      entriesCount: list.length,
    });
  } catch (error) {
    if (req.body?.id) {
      await pool.query(
        "UPDATE ftp_configs SET last_test_at = NOW(), last_test_status = 'failed', status = 'error' WHERE id = ?",
        [req.body.id]
      ).catch(() => {});
    }
    res.status(400).json({ success: false, error: error.message || 'FTP connection failed' });
  } finally {
    client.close();
  }
});

export default router;
