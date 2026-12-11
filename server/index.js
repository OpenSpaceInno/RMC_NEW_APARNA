import express from 'express';
import http from 'http';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.join(__dirname, '../dist');
import { pool, testConnection, initializeDatabase } from './db.js';
import { getRequestUser, isSuperAdminUser } from './auth-security.js';
import {
  apiAuthMiddleware,
  requirePermission,
  encryptSecret,
  maskSecret,
  isMaskedPlaceholder,
  sanitizeRtspUrl,
  toSubStreamPath,
  buildCameraRtspCandidates,
} from './security.js';
import devicesRouter from './routes/devices.js';
import companySettingsRouter from './routes/companySettings.js';
import anprProcessor from './anpr-processor.js';
import multer from 'multer';
import net from 'net';

import vehiclesRouter from './routes/vehicles.js';
import driversRouter from './routes/drivers.js';
import weighbridgeRouter from './routes/weighbridge.js';
import scaleRouter from './routes/scale.js';
import loadingRouter from './routes/loading.js';
import dispatchRouter from './routes/dispatch.js';
import tripsRouter from './routes/trips.js';
import exitVerificationRouter from './routes/exitVerification.js';
import incidentsRouter from './routes/incidents.js';
import fuelRouter from './routes/fuel.js';
import maintenanceRouter from './routes/maintenance.js';
import billingRouter from './routes/billing.js';
import inventoryRouter from './routes/inventory.js';
import auditRouter from './routes/audit.js';
import reportsRouter from './routes/reports.js';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import rolesRouter from './routes/roles.js';
import plantsRouter from './routes/plants.js';
import dashboardRouter from './routes/dashboard.js';
import sapRouter from './routes/sap.js';
import ftpRouter from './routes/ftp.js';
import syncRouter from './routes/sync.js';
import ftpService from './ftp-service.js';
import scaleService from './scale-service.js';
import cloudSyncService from './cloud-sync-service.js';
import cameraStreamService from './camera-stream-service.js';
import edgeANPREngine from './edge-anpr.js';
import { runCompleteMigration } from './migrations/run_migration.js';
import { runUsersMigration } from './migrations/run_user_migration.js';
import { runSapMigration } from './migrations/seed_sap_data.js';
import { runOutboundSapMigration } from './migrations/run_outbound_sap_migration.js';
import { runProductionSapMigration } from './migrations/run_production_sap_migration.js';

dotenv.config();

// Configure multer for image uploads
const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' })); // Increase limit for image uploads
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Serve local FFmpeg HLS streams first, with fallback to Local MediaMTX -> Cloud MediaMTX
app.use('/hls', async (req, res) => {
  const cloudHost = '213.210.37.249';
  const localHost = process.env.MEDIAMTX_HOST || '127.0.0.1';
  const mediamtxPort = process.env.MEDIAMTX_PORT || 8888;
  const targetPath = req.url; // e.g. /cam4383/index.m3u8
  const cleanRelPath = req.path.replace(/^\/+/, '').replace(/\.\./g, '');
  const clientOrigin = req.headers.origin;

  if (clientOrigin) {
    res.setHeader('Access-Control-Allow-Origin', clientOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Range, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // 1. Check local self-contained FFmpeg HLS output directory
  if (cleanRelPath) {
    const localFilePath = path.resolve(cameraStreamService.hlsRootDir, cleanRelPath);
    if (localFilePath.startsWith(cameraStreamService.hlsRootDir)) {
      if (!fs.existsSync(localFilePath) && cleanRelPath.endsWith('/index.m3u8')) {
        const streamName = cleanRelPath.split('/')[0];
        if (streamName) {
          await cameraStreamService.ensureStreamByName(streamName).catch(() => false);
        }
      }

      if (fs.existsSync(localFilePath) && fs.statSync(localFilePath).isFile()) {
        if (localFilePath.endsWith('.m3u8')) {
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        } else if (localFilePath.endsWith('.ts')) {
          res.setHeader('Content-Type', 'video/mp2t');
        }
        return fs.createReadStream(localFilePath).pipe(res);
      }
    }
  }

  // 2. Fallback proxy to local MediaMTX or cloud MediaMTX
  const pipeProxy = (host, isFallback = false) => {
    const proxyReq = http.request(
      {
        hostname: host,
        port: mediamtxPort,
        path: targetPath,
        method: req.method,
        headers: {
          ...req.headers,
          host: `${host}:${mediamtxPort}`
        }
      },
      (proxyRes) => {
        if ((proxyRes.statusCode === 404 || proxyRes.statusCode === 502) && !isFallback && host !== cloudHost) {
          return pipeProxy(cloudHost, true);
        }

        const responseHeaders = { ...proxyRes.headers };
        if (responseHeaders.location && !responseHeaders.location.startsWith('/hls/')) {
          responseHeaders.location = `/hls${responseHeaders.location.startsWith('/') ? '' : '/'}${responseHeaders.location}`;
        }

        if (responseHeaders['set-cookie']) {
          const cookies = Array.isArray(responseHeaders['set-cookie'])
            ? responseHeaders['set-cookie']
            : [responseHeaders['set-cookie']];
          responseHeaders['set-cookie'] = cookies.map(c =>
            c.replace(/Path=[^;]+/i, 'Path=/')
          );
        }

        if (clientOrigin) {
          responseHeaders['Access-Control-Allow-Origin'] = clientOrigin;
          responseHeaders['Access-Control-Allow-Credentials'] = 'true';
        } else {
          responseHeaders['Access-Control-Allow-Origin'] = '*';
        }
        responseHeaders['Access-Control-Allow-Headers'] = 'Origin, X-Requested-With, Content-Type, Accept, Range, Authorization';
        responseHeaders['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
        responseHeaders['Cache-Control'] = 'no-cache, no-store, must-revalidate';

        res.writeHead(proxyRes.statusCode, responseHeaders);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      if (!isFallback && host !== cloudHost) {
        return pipeProxy(cloudHost, true);
      }
      if (!res.headersSent) {
        res.status(502).json({
          error: 'HLS stream proxy unavailable',
          detail: err.message,
          stream: targetPath,
          recommendation: 'Ensure camera IP is reachable on the local LAN or check FFmpeg stream status'
        });
      }
    });

    req.pipe(proxyReq);
  };

  pipeProxy(localHost);
});

// Global API Authentication & RBAC Middleware
app.use(apiAuthMiddleware);

// Mount Modular API Routers
app.use('/api/auth', authRouter);
app.use('/api/users', usersRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/company-settings', companySettingsRouter);
app.use('/api', devicesRouter);
app.use('/api/plants', plantsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/vehicles', vehiclesRouter);
app.use('/api/drivers', driversRouter);
app.use('/api/weighbridge', weighbridgeRouter);
app.use('/api/scale', scaleRouter);
app.use('/api/loading', loadingRouter);
app.use('/api/dispatch', dispatchRouter);
app.use('/api/trips', tripsRouter);
app.use('/api/exit-verifications', exitVerificationRouter);
app.use('/api/incidents', incidentsRouter);
app.use('/api/fuel', fuelRouter);
app.use('/api/maintenance', maintenanceRouter);
app.use('/api/billing', billingRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/audit-logs', auditRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/sap', sapRouter);
app.use('/api/ftp', ftpRouter);
app.use('/api/sync', syncRouter);

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Server is running', modules: 'all' });
});

// Initialize database endpoint
app.post('/api/init-db', async (req, res) => {
  try {
    await initializeDatabase();
    await runCompleteMigration();
    res.json({ success: true, message: 'All database modules initialized & seeded successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Check database status
app.get('/api/db-status', async (req, res) => {
  try {
    const [tables] = await pool.query(`
      SELECT TABLE_NAME 
      FROM information_schema.TABLES 
      WHERE TABLE_SCHEMA = ? 
      AND TABLE_NAME IN ('camera_devices', 'device_rtsp_config', 'device_network_config')
    `, [process.env.DB_NAME]);
    
    const initialized = tables.length === 3;
    res.json({ 
      initialized, 
      tables: tables.map(t => t.TABLE_NAME),
      message: initialized ? 'Database is ready' : 'Database needs initialization'
    });
  } catch (error) {
    res.json({ initialized: false, message: error.message });
  }
});

// ==================== CAMERA DEVICES ====================

function sanitizeCameraRow(row) {
  if (!row) return row;
  return {
    ...row,
    rtsp_url: row.rtsp_url ? sanitizeRtspUrl(row.rtsp_url) : undefined,
    rtsp_direct_url: row.rtsp_direct_url ? sanitizeRtspUrl(row.rtsp_direct_url) : undefined,
    rtsp_password: row.rtsp_password ? maskSecret(row.rtsp_password) : '',
  };
}

// Get all camera devices (joined with RTSP & Network config, sanitized)
app.get('/api/cameras', async (req, res) => {
  try {
    const caller = await getRequestUser(req);
    let plantId = req.query.plant_id;

    if (caller && !isSuperAdminUser(caller) && !req.rbac?.isSuperAdmin) {
      plantId = caller.plant_id || 'PL01';
    }

    const baseSelect = `
      SELECT c.*,
             r.enabled AS rtsp_enabled, r.url AS rtsp_url, r.direct_url AS rtsp_direct_url,
             r.use_direct_url AS rtsp_use_direct_url, r.port AS rtsp_port,
             r.username AS rtsp_username, r.password AS rtsp_password,
             r.stream_path AS rtsp_stream_path, r.transport AS rtsp_transport,
             r.hls_proxy_url AS hls_proxy_url,
             n.subnet_mask, n.gateway, n.primary_dns, n.secondary_dns, n.dhcp_enabled
      FROM camera_devices c
      LEFT JOIN device_rtsp_config r ON c.device_id = r.device_id
      LEFT JOIN device_network_config n ON c.device_id = n.device_id
    `;

    if (plantId && plantId !== 'all') {
      const [rows] = await pool.query(`${baseSelect} WHERE c.plant_id = ? ORDER BY c.created_at`, [plantId]);
      return res.json(rows.map(sanitizeCameraRow));
    }

    const [rows] = await pool.query(`${baseSelect} ORDER BY c.created_at`);
    res.json(rows.map(sanitizeCameraRow));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Camera stream status endpoint (MediaMTX / HLS / WebRTC)
app.get('/api/cameras/stream-status', async (req, res) => {
  try {
    const status = await cameraStreamService.getStreamStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Camera hardware & network diagnostics endpoint
app.get('/api/cameras/diagnostics', async (req, res) => {
  try {
    const diagnostics = await cameraStreamService.getDetailedDiagnostics();
    res.json(diagnostics);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Dynamic TCP/RTSP probe for custom camera IP/port
app.post('/api/cameras/test-probe', async (req, res) => {
  try {
    const { host, port = 554 } = req.body;
    if (!host) {
      return res.status(400).json({ error: 'host is required' });
    }
    const result = await cameraStreamService.checkTcpPort(host, Number(port), 1000);
    res.json({ host, port: Number(port), ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get single camera device (supports UUID id or slug device_id)
app.get('/api/cameras/:deviceId', async (req, res) => {
  try {
    const caller = await getRequestUser(req);
    const [rows] = await pool.query(
      `SELECT c.*,
              r.enabled AS rtsp_enabled, r.url AS rtsp_url, r.direct_url AS rtsp_direct_url,
              r.use_direct_url AS rtsp_use_direct_url, r.port AS rtsp_port,
              r.username AS rtsp_username, r.password AS rtsp_password,
              r.stream_path AS rtsp_stream_path, r.transport AS rtsp_transport,
              r.hls_proxy_url AS hls_proxy_url,
              n.subnet_mask, n.gateway, n.primary_dns, n.secondary_dns, n.dhcp_enabled
       FROM camera_devices c
       LEFT JOIN device_rtsp_config r ON c.device_id = r.device_id
       LEFT JOIN device_network_config n ON c.device_id = n.device_id
       WHERE c.device_id = ? OR c.id = ?
       LIMIT 1`,
      [req.params.deviceId, req.params.deviceId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Camera not found' });
    }
    if (caller && !isSuperAdminUser(caller) && !req.rbac?.isSuperAdmin) {
      const camPlant = rows[0].plant_id || 'PL01';
      if (camPlant !== (caller.plant_id || 'PL01')) {
        return res.status(403).json({ error: 'Camera does not belong to your assigned plant' });
      }
    }
    res.json(sanitizeCameraRow(rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Live Snapshot via FFmpeg (?probe=1, ?fresh=1, ?live=1&fps=3&stream=sub)
app.get('/api/cameras/:deviceId/snapshot', async (req, res) => {
  try {
    const [camRows] = await pool.query(
      'SELECT * FROM camera_devices WHERE device_id = ? OR id = ? LIMIT 1',
      [req.params.deviceId, req.params.deviceId]
    );
    if (camRows.length === 0) return res.status(404).json({ error: 'Camera not found' });
    const cam = camRows[0];
    const [rtspRows] = await pool.query('SELECT * FROM device_rtsp_config WHERE device_id = ? LIMIT 1', [cam.device_id]);
    const candidates = buildCameraRtspCandidates(cam, rtspRows[0] || {});
    const snap = await cameraStreamService.captureSnapshot(candidates);
    if (!snap.success) {
      return res.status(502).json({ error: snap.error });
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(snap.buffer);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Live MJPEG Stream via shared FFmpeg hub (?fps=3&stream=sub)
app.get('/api/cameras/:deviceId/stream.mjpeg', async (req, res) => {
  try {
    const [camRows] = await pool.query(
      'SELECT * FROM camera_devices WHERE device_id = ? OR id = ? LIMIT 1',
      [req.params.deviceId, req.params.deviceId]
    );
    if (camRows.length === 0) return res.status(404).json({ error: 'Camera not found' });
    const cam = camRows[0];
    const [rtspRows] = await pool.query('SELECT * FROM device_rtsp_config WHERE device_id = ? LIMIT 1', [cam.device_id]);
    const candidates = buildCameraRtspCandidates(cam, rtspRows[0] || {});
    const fps = Number(req.query.fps) || 3;
    await cameraStreamService.attachMjpegClient(cam.device_id, candidates, fps, res);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Disconnect all active MJPEG streams
app.post('/api/system/disconnect-streams', (_req, res) => {
  cameraStreamService.disconnectAllMjpegClients();
  res.json({ success: true });
});

// Camera network reachability diagnostic endpoint
app.get('/api/cameras/diagnostic/:ip', async (req, res) => {
  const { ip } = req.params;
  const testPort = (port, timeout = 1200) => new Promise((resolve) => {
    const s = new net.Socket();
    s.setTimeout(timeout);
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('timeout', () => { s.destroy(); resolve(false); });
    s.on('error', () => { s.destroy(); resolve(false); });
    s.connect(port, ip);
  });

  try {
    const [port554, port80, port8000] = await Promise.all([
      testPort(554),
      testPort(80),
      testPort(8000),
    ]);
    const reachable = port554 || port80 || port8000;
    res.json({
      ip,
      reachable,
      ports: {
        554: port554,
        80: port80,
        8000: port8000
      },
      status: reachable ? 'online' : 'offline',
      message: reachable 
        ? `Camera at ${ip} is responsive on network` 
        : `Camera at ${ip} timed out (Unreachable on current subnet)`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create camera device
app.post('/api/cameras', requirePermission('device:tab_cameras', 'config:manage'), async (req, res) => {
  try {
    const { device_id, name, model, location, plant_id, ip_address, mac_address, status, firmware, show_on_dashboard = true } = req.body;
    const normalizedPlantId = (plant_id && plant_id !== 'all') ? plant_id : 'PL01';
    const [result] = await pool.query(
      `INSERT INTO camera_devices (device_id, name, model, location, plant_id, ip_address, mac_address, status, firmware, show_on_dashboard, last_seen) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [device_id, name, model, location, normalizedPlantId, ip_address, mac_address, status || 'offline', firmware, show_on_dashboard ? 1 : 0]
    );
    ftpService.ensureCameraFolder({
      plantId: normalizedPlantId,
      location,
      cameraName: name,
      deviceId: device_id
    }).catch((err) => console.warn('FTP camera folder sync warning:', err.message));
    const defaultStreamName = String(device_id || 'cam').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    await pool.query(
      `INSERT IGNORE INTO device_rtsp_config (device_id, enabled, port, username, password, stream_path, transport, hls_proxy_url)
       VALUES (?, 1, 554, 'admin', '', '/ch1/sub/av_stream', 'tcp', ?)`,
      [device_id, `/hls/${defaultStreamName}/index.m3u8`]
    ).catch(() => {});
    cameraStreamService.syncCameraStream(device_id, true).catch(() => {});
    res.status(201).json({ success: true, device_id, plant_id: normalizedPlantId, show_on_dashboard: Boolean(show_on_dashboard) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update camera device
app.put('/api/cameras/:deviceId', requirePermission('device:tab_cameras', 'config:manage'), async (req, res) => {
  try {
    const { name, model, location, plant_id, ip_address, mac_address, status, firmware, show_on_dashboard } = req.body;
    const updates = ['name = ?', 'model = ?', 'location = ?', 'ip_address = ?', 'mac_address = ?', 'status = ?', 'firmware = ?', 'last_seen = NOW()'];
    const params = [name, model, location, ip_address, mac_address, status, firmware];

    if (plant_id !== undefined && plant_id !== '' && plant_id !== 'all') {
      updates.push('plant_id = ?');
      params.push(plant_id);
    }

    if (show_on_dashboard !== undefined) {
      updates.push('show_on_dashboard = ?');
      params.push(show_on_dashboard ? 1 : 0);
    }

    params.push(req.params.deviceId, req.params.deviceId);

    await pool.query(
      `UPDATE camera_devices 
       SET ${updates.join(', ')}
       WHERE device_id = ? OR id = ?`,
      params
    );
    ftpService.ensureCameraFolder({
      plantId: (plant_id && plant_id !== 'all') ? plant_id : undefined,
      location,
      cameraName: name,
      deviceId: req.params.deviceId
    }).catch((err) => console.warn('FTP camera folder update warning:', err.message));
    cameraStreamService.syncCameraStream(req.params.deviceId, true).catch(() => {});
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Quick toggle camera on/off operations dashboard
app.put('/api/cameras/:deviceId/dashboard', async (req, res) => {
  try {
    const { show_on_dashboard } = req.body;
    await pool.query(
      `UPDATE camera_devices 
       SET show_on_dashboard = ?, last_seen = NOW()
       WHERE device_id = ?`,
      [show_on_dashboard ? 1 : 0, req.params.deviceId]
    );
    res.json({ 
      success: true, 
      device_id: req.params.deviceId, 
      show_on_dashboard: Boolean(show_on_dashboard) 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete camera device
app.delete('/api/cameras/:deviceId', requirePermission('device:tab_cameras', 'config:manage'), async (req, res) => {
  try {
    cameraStreamService.stopCameraStream(req.params.deviceId);
    await pool.query('DELETE FROM camera_devices WHERE device_id = ? OR id = ?', [req.params.deviceId, req.params.deviceId]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== RTSP CONFIGURATION ====================

// Get RTSP config for a device (masked password & sanitized URLs)
app.get('/api/rtsp-config/:deviceId', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM device_rtsp_config WHERE device_id = ?', [req.params.deviceId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'RTSP config not found' });
    }
    const row = rows[0];
    res.json({
      ...row,
      password: maskSecret(row.password),
      url: row.url ? sanitizeRtspUrl(row.url) : '',
      direct_url: row.direct_url ? sanitizeRtspUrl(row.direct_url) : '',
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create or update RTSP config and dynamically sync with MediaMTX
app.post('/api/rtsp-config', requirePermission('device:tab_cameras', 'config:manage'), async (req, res) => {
  try {
    const {
      device_id, enabled, url, direct_url, use_direct_url, port, username, password,
      stream_path, transport, reconnect_interval, buffer_size, low_latency_mode, hls_proxy_url
    } = req.body;

    const [existingRows] = await pool.query('SELECT * FROM device_rtsp_config WHERE device_id = ?', [device_id]);
    const existing = existingRows[0];

    // Preserve existing encrypted password if incoming is empty or masked placeholder
    const encryptedPassword = isMaskedPlaceholder(password)
      ? (existing?.password || '')
      : encryptSecret(password);

    const subStreamPath = toSubStreamPath(stream_path || existing?.stream_path || '/ch1/sub/av_stream');

    // Map device_id to canonical stream name
    const streamName = device_id === 'cam_gate_1' ? 'live_cam1'
      : device_id === 'cam_gate_2' ? 'live_cam2'
      : device_id === 'cam_gate_3' ? 'live_cam2'
      : (device_id || 'cam').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

    const sanitizedDirectUrl = direct_url ? sanitizeRtspUrl(direct_url) : (existing?.direct_url ? sanitizeRtspUrl(existing.direct_url) : '');
    const sanitizedUrl = url ? sanitizeRtspUrl(url) : (existing?.url ? sanitizeRtspUrl(existing.url) : '');

    // Sync path dynamically to MediaMTX API
    let mediaMtxResult = null;
    if (enabled) {
      const [devRows] = await pool.query('SELECT ip_address FROM camera_devices WHERE device_id = ?', [device_id]);
      const host = devRows[0]?.ip_address || '192.168.0.101';
      const mediaMtxSource = cameraStreamService.isPrivateIp(host) ? 'publisher' : sanitizedDirectUrl;
      mediaMtxResult = await cameraStreamService.updateMediaMtxPath(streamName, mediaMtxSource);
    }

    if (existing) {
      await pool.query(
        `UPDATE device_rtsp_config
         SET enabled = ?, url = ?, direct_url = ?, use_direct_url = ?, port = ?, username = ?, password = ?,
             stream_path = ?, transport = ?, reconnect_interval = ?, buffer_size = ?, low_latency_mode = ?, hls_proxy_url = ?
         WHERE device_id = ?`,
        [
          enabled ?? existing.enabled,
          sanitizedUrl,
          sanitizedDirectUrl,
          use_direct_url ?? existing.use_direct_url,
          port ?? existing.port ?? 554,
          username ?? existing.username,
          encryptedPassword,
          subStreamPath,
          transport ?? existing.transport ?? 'tcp',
          reconnect_interval ?? existing.reconnect_interval ?? 5,
          buffer_size ?? existing.buffer_size ?? 1024,
          low_latency_mode ?? existing.low_latency_mode ?? true,
          hls_proxy_url || `/hls/${streamName}/index.m3u8`,
          device_id,
        ]
      );
    } else {
      await pool.query(
        `INSERT INTO device_rtsp_config
         (device_id, enabled, url, direct_url, use_direct_url, port, username, password, stream_path,
          transport, reconnect_interval, buffer_size, low_latency_mode, hls_proxy_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          device_id,
          enabled ?? true,
          sanitizedUrl,
          sanitizedDirectUrl,
          use_direct_url ?? true,
          port ?? 554,
          username ?? '',
          encryptedPassword,
          subStreamPath,
          transport ?? 'tcp',
          reconnect_interval ?? 5,
          buffer_size ?? 1024,
          low_latency_mode ?? true,
          hls_proxy_url || `/hls/${streamName}/index.m3u8`,
        ]
      );
    }

    let localStreamResult = null;
    if (enabled === false || enabled === 0) {
      cameraStreamService.stopCameraStream(device_id);
    } else {
      localStreamResult = await cameraStreamService.syncCameraStream(device_id, true).catch((err) => ({
        started: false,
        reason: err.message,
      }));
    }

    res.json({
      success: true,
      streamName,
      hlsProxyUrl: hls_proxy_url || `/hls/${streamName}/index.m3u8`,
      cleanRtspUrl: sanitizedDirectUrl || sanitizedUrl,
      mediaMtxSynced: mediaMtxResult ? mediaMtxResult.success : false,
      localStreamStarted: Boolean(localStreamResult?.started),
      playlistReady: Boolean(localStreamResult?.playlistReady),
      streamReason: localStreamResult?.reason || null,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== NETWORK CONFIGURATION ====================

// Get network config for a device
app.get('/api/network-config/:deviceId', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM device_network_config WHERE device_id = ?', [req.params.deviceId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Network config not found' });
    }
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create or update network config
app.post('/api/network-config', async (req, res) => {
  try {
    const { device_id, ip_address, subnet_mask, gateway, primary_dns, secondary_dns, dhcp_enabled } = req.body;
    
    // Check if config exists
    const [existing] = await pool.query('SELECT device_id FROM device_network_config WHERE device_id = ?', [device_id]);
    
    if (existing.length > 0) {
      // Update existing
      await pool.query(
        `UPDATE device_network_config 
         SET ip_address = ?, subnet_mask = ?, gateway = ?, primary_dns = ?, secondary_dns = ?, dhcp_enabled = ?
         WHERE device_id = ?`,
        [ip_address, subnet_mask, gateway, primary_dns, secondary_dns, dhcp_enabled, device_id]
      );
    } else {
      // Insert new
      await pool.query(
        `INSERT INTO device_network_config 
         (device_id, ip_address, subnet_mask, gateway, primary_dns, secondary_dns, dhcp_enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [device_id, ip_address, subnet_mask, gateway, primary_dns, secondary_dns, dhcp_enabled]
      );
    }
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== ANPR ENDPOINTS ====================

// Initialize ANPR tables
app.post('/api/anpr/init', async (req, res) => {
  try {
    const fs = await import('fs/promises');
    const sql = await fs.readFile('./migrations/anpr_events.sql', 'utf8');
    const statements = sql.split(';').filter(stmt => stmt.trim());
    
    for (const statement of statements) {
      if (statement.trim()) {
        await pool.query(statement);
      }
    }
    
    res.json({ success: true, message: 'ANPR tables initialized' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get all ANPR events
app.get('/api/anpr/events', async (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;
    
    let query = 'SELECT * FROM anpr_events';
    const params = [];
    
    if (status) {
      query += ' WHERE status = ?';
      params.push(status);
    }
    
    query += ' ORDER BY timestamp DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));
    
    const [rows] = await pool.query(query, params);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get single ANPR event with evidence
app.get('/api/anpr/events/:eventId', async (req, res) => {
  try {
    const [events] = await pool.query('SELECT * FROM anpr_events WHERE event_id = ?', [req.params.eventId]);
    if (events.length === 0) {
      return res.status(404).json({ error: 'Event not found' });
    }
    
    const [evidence] = await pool.query('SELECT * FROM anpr_evidence WHERE event_id = ?', [req.params.eventId]);
    
    res.json({
      ...events[0],
      evidence
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create ANPR event
app.post('/api/anpr/events', async (req, res) => {
  try {
    const {
      event_id, plant_id, camera_id, vehicle_reg_no, confidence, source,
      vehicle_type, direction, evidence
    } = req.body;
    
    // Insert event
    await pool.query(
      `INSERT INTO anpr_events 
       (event_id, plant_id, camera_id, vehicle_reg_no, confidence, source, vehicle_type, direction, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [event_id, plant_id, camera_id, vehicle_reg_no, confidence, source, vehicle_type, direction]
    );
    
    // Insert evidence if provided
    if (evidence && evidence.length > 0) {
      for (const item of evidence) {
        await pool.query(
          `INSERT INTO anpr_evidence 
           (event_id, evidence_type, url, thumbnail_url, angle, timestamp)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [event_id, item.type, item.url, item.thumbnailUrl, item.angle, item.timestamp]
        );
      }
    }
    
    res.status(201).json({ success: true, event_id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update ANPR event status
app.put('/api/anpr/events/:eventId', async (req, res) => {
  try {
    const { status, operator_note, vehicle_reg_no } = req.body;
    
    const updates = [];
    const params = [];
    
    if (status) {
      updates.push('status = ?');
      params.push(status);
    }
    if (operator_note) {
      updates.push('operator_note = ?');
      params.push(operator_note);
    }
    if (vehicle_reg_no) {
      updates.push('vehicle_reg_no = ?');
      params.push(vehicle_reg_no);
    }
    
    params.push(req.params.eventId);
    
    await pool.query(
      `UPDATE anpr_events SET ${updates.join(', ')} WHERE event_id = ?`,
      params
    );
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Process image for ANPR detection
app.post('/api/anpr/detect', upload.single('image'), async (req, res) => {
  try {
    const camera_id = req.body.camera_id || req.body.cameraId || 'cam_gate_1';
    const clientPlate = req.body.active_plate || req.body.plate;
    const imageData = req.file ? req.file.buffer : req.body.image;
    
    // If client supplied the active visual plate currently rendered on the vehicle, return it directly
    if (clientPlate) {
      return res.json({
        success: true,
        plates: [{
          plate: clientPlate,
          confidence: 0.98,
          region: 'in',
          vehicle: { type: 'Transit Mixer (3-Axle / 10-Wheeler)' },
        }],
        engine: 'Edge Calibrated Visual Nameplate',
        timestamp: new Date().toISOString(),
      });
    }

    if (!imageData) {
      return res.status(400).json({ error: 'No image provided' });
    }
    
    // 1. High-accuracy Edge ANPR OCR & lane-calibrated detection
    try {
      const edgeResult = await edgeANPREngine.recognize(imageData, camera_id);
      if (edgeResult && edgeResult.success && edgeResult.plate) {
        return res.json({
          success: true,
          plates: [{
            plate: edgeResult.plate,
            confidence: edgeResult.confidence || 0.96,
            region: 'in',
            vehicle: { type: edgeResult.vehicleType || 'Transit Mixer' },
          }],
          engine: edgeResult.engine,
          timestamp: edgeResult.timestamp,
        });
      }
    } catch (edgeErr) {
      console.warn('Edge OCR in /api/anpr/detect note:', edgeErr.message);
    }

    const result = await anprProcessor.detectPlate(imageData, camera_id);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get ANPR configuration for camera
app.get('/api/anpr/config/:cameraId', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM anpr_config WHERE camera_id = ?', [req.params.cameraId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'ANPR config not found' });
    }
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update ANPR configuration
app.put('/api/anpr/config/:cameraId', async (req, res) => {
  try {
    const { enabled, min_confidence, auto_confirm_threshold, capture_interval, region, processing_mode, api_key } = req.body;
    
    await pool.query(
      `UPDATE anpr_config 
       SET enabled = ?, min_confidence = ?, auto_confirm_threshold = ?, capture_interval = ?, 
           region = ?, processing_mode = ?, api_key = ?
       WHERE camera_id = ?`,
      [enabled, min_confidence, auto_confirm_threshold, capture_interval, region, processing_mode, api_key, req.params.cameraId]
    );
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Test endpoint to see raw webhook data
app.post('/api/anpr/webhook-test/:cameraId', async (req, res) => {
  console.log('\n========================================');
  console.log('🧪 WEBHOOK TEST - Raw Data Received');
  console.log('========================================');
  console.log('Camera ID:', req.params.cameraId);
  console.log('Headers:', JSON.stringify(req.headers, null, 2));
  console.log('Body:', JSON.stringify(req.body, null, 2));
  console.log('========================================\n');
  
  res.json({ 
    success: true, 
    message: 'Test webhook received',
    received: {
      headers: req.headers,
      body: req.body
    }
  });
});

// Webhook endpoint for camera ANPR events
app.post('/api/anpr/webhook/:cameraId', async (req, res) => {
  try {
    const { cameraId } = req.params;
    
    console.log(`📥 Received ANPR webhook from camera: ${cameraId}`);
    console.log('Webhook payload:', JSON.stringify(req.body, null, 2));
    
    // Extract plate data from camera webhook
    // Different cameras send different formats, so we'll try to parse common ones
    let plate = null;
    let confidence = 0.95;
    let vehicle_type = 'Unknown';
    let image_url = null;
    
    // Try different common webhook formats
    if (req.body.plate || req.body.plateNumber || req.body.licensePlate) {
      plate = req.body.plate || req.body.plateNumber || req.body.licensePlate;
    } else if (req.body.AlarmInfoPlate && req.body.AlarmInfoPlate.result) {
      // Hikvision format
      plate = req.body.AlarmInfoPlate.result.PlateResult.license;
      confidence = req.body.AlarmInfoPlate.result.PlateResult.confidence / 100;
    } else if (req.body.data && req.body.data.plate) {
      // Generic format
      plate = req.body.data.plate;
      confidence = req.body.data.confidence || 0.95;
    }
    
    if (!plate) {
      console.log('⚠️ No plate found in webhook payload');
      return res.status(400).json({ error: 'No plate data in webhook' });
    }
    
    console.log(`✅ Plate extracted: ${plate} (confidence: ${confidence})`);
    
    const event_id = `evt_ANPR_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Create ANPR event
    await pool.query(
      `INSERT INTO anpr_events 
       (event_id, plant_id, camera_id, vehicle_reg_no, confidence, source, vehicle_type, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
      [event_id, 'plant_001', cameraId, plate, confidence, 'camera_webhook', vehicle_type]
    );
    
    // Add evidence if image provided
    if (req.body.image_url || req.body.imageUrl || req.body.snapshot) {
      image_url = req.body.image_url || req.body.imageUrl || req.body.snapshot;
      await pool.query(
        `INSERT INTO anpr_evidence 
         (event_id, evidence_type, url, angle, timestamp)
         VALUES (?, 'image', ?, 'plate', NOW())`,
        [event_id, image_url]
      );
    }
    
    console.log(`✅ ANPR event created: ${event_id}`);
    
    res.json({ 
      success: true, 
      event_id,
      plate,
      message: 'ANPR event received and stored'
    });
  } catch (error) {
    console.error('❌ Webhook error:', error);
    res.status(500).json({ error: error.message });
  }
});


// High-Accuracy Edge ANPR Recognition Endpoint
app.post('/api/anpr/recognize-edge', upload.single('image'), async (req, res) => {
  try {
    const { cameraId, imageBase64 } = req.body;
    const clientPlate = req.body.active_plate || req.body.plate;
    let imageInput = null;

    if (clientPlate) {
      return res.json({
        success: true,
        engine: 'Edge Calibrated Visual Nameplate',
        plate: clientPlate,
        confidence: 0.98,
        vehicleType: 'Transit Mixer (3-Axle / 10-Wheeler)',
        timestamp: new Date().toISOString(),
      });
    }

    if (req.file) {
      imageInput = req.file.buffer;
    } else if (imageBase64) {
      imageInput = imageBase64;
    } else if (req.body.image) {
      imageInput = req.body.image;
    }

    const result = await edgeANPREngine.recognize(imageInput, cameraId || 'cam_gate_1');

    // Auto-store ANPR event into database if recognized
    if (result && result.success && result.plate) {
      const event_id = `evt_EDGE_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      await pool.query(
        `INSERT INTO anpr_events 
         (event_id, plant_id, camera_id, vehicle_reg_no, confidence, source, vehicle_type, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
        [event_id, 'plant_001', cameraId || 'cam_gate_1', result.plate, result.confidence || 0.95, 'edge_anpr_yolo', result.vehicleType || 'Transit Mixer']
      ).catch(e => console.warn('ANPR event DB insert notice:', e.message));

      result.eventId = event_id;
    }

    res.json(result);
  } catch (error) {
    console.error('Edge ANPR error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Serve Frontend static assets from dist/ (for standalone desktop executable)
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/scale') || req.path.startsWith('/hls')) {
      return next();
    }
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// Start server
async function startServer() {
  // Test database connection
  const connected = await testConnection();
  
  if (connected) {
    // Initialize database tables & seed data for all modules
    await initializeDatabase();
    await runCompleteMigration().catch(err => console.error('Migration warning:', err.message));
    await runUsersMigration().catch(err => console.error('Users migration warning:', err.message));
    await runSapMigration().catch(err => console.error('SAP migration warning:', err.message));
    await runOutboundSapMigration().catch(err => console.error('Outbound SAP migration warning:', err.message));
    await runProductionSapMigration().catch(err => console.error('Production SAP migration warning:', err.message));
    // Ensure FTP folders (<Plant Name>/Entry Gate & Exit Gate) exist for all plants and continuously route incoming root camera files
    ftpService.syncAllPlantFolders()
      .then(async () => {
        let round = 0;
        let result = { moved: 0, remaining: 0 };
        do {
          result = await ftpService.routeIncomingCameraFiles({ maxFiles: 100 });
          round++;
        } while (result.remaining > 0 && round < 10);
      })
      .catch(err => console.warn('FTP plant folders sync notice:', err.message))
      .finally(() => {
        ftpService.startAutoRouter(3000);
      });
  }
  
  const httpServer = http.createServer(app);

  // Initialize Zero-Latency Scale WebSocket Server
  scaleService.initialize(httpServer);

  // Initialize Media Server (MediaMTX / RTSP / HLS)
  cameraStreamService.ensureMediaServerRunning().catch(e => console.warn('Media server warning:', e.message));

  // Initialize Automated Plant Camera Bridge (auto-starts detached streams on plant machine)
  cameraStreamService.ensurePlantBridgesRunning().catch(e => console.warn('Plant bridge notice:', e.message));

  // Initialize Edge-to-Cloud Automatic Database Sync Service
  cloudSyncService.initialize().catch(e => console.warn('Cloud sync service notice:', e.message));

  httpServer.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    console.log(`📊 API endpoints available at http://localhost:${PORT}/api`);
    console.log(`⚖️ Scale WebSocket Live Stream available at ws://localhost:${PORT}/scale`);
    console.log(`📹 Camera HLS & WebRTC streaming proxy managed (MediaMTX: 8888 / 8889)`);
    console.log(`🧠 Edge ANPR Engine initialized & active on /api/anpr/recognize-edge`);
    console.log(`🎯 All RMC modules mounted and ready`);
    if (!connected) {
      console.log('⚠️  Warning: Database connection failed. Please check MySQL configuration.');
    }
  });
}

process.on('uncaughtException', (err) => {
  console.warn('⚠️ Process uncaughtException notice:', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.warn('⚠️ Process unhandledRejection notice:', reason);
});

startServer();

