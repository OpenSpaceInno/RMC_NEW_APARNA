// Physical IP Cameras & RTSP Feeds Service
// Self-healing local FFmpeg -> HLS stream supervisor + MediaMTX/MJPEG/Snapshot support

import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import { fileURLToPath } from 'url';
import { pool } from './db.js';
import { buildCameraRtspCandidates } from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveStreamName(deviceId = '') {
  if (!deviceId) return 'live_cam1';
  if (deviceId === 'cam_gate_1') return 'live_cam1';
  if (deviceId === 'cam_gate_2' || deviceId === 'cam_gate_3') return 'live_cam2';
  return String(deviceId).replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'cam';
}

function findBinaryRecursive(baseDir, binaryName, maxDepth = 4) {
  if (!baseDir || !fs.existsSync(baseDir) || maxDepth < 0) return null;
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(baseDir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === binaryName.toLowerCase()) {
        return fullPath;
      }
    }
    if (maxDepth > 0) {
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const found = findBinaryRecursive(path.join(baseDir, entry.name), binaryName, maxDepth - 1);
          if (found) return found;
        }
      }
    }
  } catch {
    // ignore permission errors
  }
  return null;
}

export class CameraStreamService {
  constructor() {
    this.mediaMtxProcess = null;

    const candidateRoots = [
      path.resolve(__dirname, '..'),
      path.resolve(process.cwd()),
      path.resolve(process.cwd(), '..'),
      path.resolve(__dirname, '../..'),
    ];

    this.rootDir = candidateRoots.find((dir) => fs.existsSync(path.join(dir, 'mediamtx.exe'))) || path.resolve(__dirname, '..');
    this.exePath = path.join(this.rootDir, 'mediamtx.exe');
    this.configPath = path.join(this.rootDir, 'mediamtx.yml');
    this.hlsRootDir = process.env.HLS_LIVE_DIR
      ? path.resolve(process.env.HLS_LIVE_DIR)
      : path.join(__dirname, 'hls_live');
    this.isRunning = false;

    /** @type {Map<string, { deviceId: string, streamName: string, ip: string, proc: import('child_process').ChildProcess | null, stopped: boolean, restartTimer: any, starting: boolean, codec: string | null, lastError: string | null, startedAt: number }>} */
    this.hlsWorkers = new Map();
    /** @type {Map<string, { deviceId: string, streamName: string, proc: import('child_process').ChildProcess | null, stopped: boolean, restartTimer: any, lastError: string | null, startedAt: number }>} */
    this.cloudRelays = new Map();
    this.bridgeWorkers = new Map();
    this._mjpegHubs = new Map();
    this._watchdogTimer = null;
    this._cachedBinaries = {};

    try {
      fs.mkdirSync(this.hlsRootDir, { recursive: true });
    } catch {
      // ignore
    }

    this.streamEndpoints = {
      hlsPort: 8888,
      webrtcPort: 8889,
      rtspPort: 8554,
      apiPort: 9997,
    };

    const cleanupOnExit = () => {
      this.stopAllStreams();
    };
    process.once('exit', cleanupOnExit);
    process.once('SIGINT', () => {
      cleanupOnExit();
      process.exit(0);
    });
    process.once('SIGTERM', () => {
      cleanupOnExit();
      process.exit(0);
    });
  }

  setHlsRootDir(dir) {
    if (!dir) return;
    this.hlsRootDir = path.resolve(dir);
    try {
      fs.mkdirSync(this.hlsRootDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  isCloudServerMode() {
    return String(process.env.IS_CLOUD_SERVER || '').toLowerCase() === 'true';
  }

  getCloudRtmpBase() {
    if (this.isCloudServerMode() || String(process.env.CLOUD_STREAM_RELAY || '').toLowerCase() === 'false') {
      return '';
    }
    return String(process.env.CLOUD_RTMP_TARGET || 'rtmp://213.210.37.249:1935').replace(/\/+$/, '');
  }

  hasPlaylistSegments(playlistPath) {
    try {
      if (!playlistPath || !fs.existsSync(playlistPath)) return false;
      const content = fs.readFileSync(playlistPath, 'utf8');
      return /\.ts\b/i.test(content);
    } catch {
      return false;
    }
  }

  async probeHttpHls(streamName, timeoutMs = 2000) {
    const cleanName = String(streamName || '').replace(/^\/+|\/+$/g, '');
    if (!cleanName) return false;

    const primaryHost = process.env.MEDIAMTX_HOST || '127.0.0.1';
    const port = Number(process.env.MEDIAMTX_PORT || this.streamEndpoints.hlsPort || 8888);
    const candidates = primaryHost === '213.210.37.249'
      ? [primaryHost]
      : [primaryHost, '213.210.37.249'];

    const checkHost = async (host) => {
      try {
        const res = await fetch(`http://${host}:${port}/${cleanName}/index.m3u8`, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return false;
        const body = await res.text();
        return body.includes('#EXTM3U');
      } catch {
        return false;
      }
    };

    for (const host of candidates) {
      if (await checkHost(host)) return true;
    }
    return false;
  }

  getBinaryPath(name = 'ffmpeg') {
    if (this._cachedBinaries[name] && fs.existsSync(this._cachedBinaries[name])) {
      return this._cachedBinaries[name];
    }

    const exeName = process.platform === 'win32' ? `${name}.exe` : name;
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetPkgRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    const foundWinget = findBinaryRecursive(wingetPkgRoot, exeName, 4);
    if (foundWinget) {
      this._cachedBinaries[name] = foundWinget;
      return foundWinget;
    }

    // Check local server/project directory
    for (const dir of [__dirname, this.rootDir, path.join(this.rootDir, 'bin')]) {
      const candidate = path.join(dir, exeName);
      if (fs.existsSync(candidate)) {
        this._cachedBinaries[name] = candidate;
        return candidate;
      }
    }

    return exeName;
  }

  getFfmpegPath() {
    return this.getBinaryPath('ffmpeg');
  }

  getFfprobePath() {
    return this.getBinaryPath('ffprobe');
  }

  async isPortOpen(port) {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(800);
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });
      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });
      const targetHost = process.env.MEDIAMTX_HOST || '127.0.0.1';
      socket.connect(port, targetHost);
    });
  }

  async ensureMediaServerRunning() {
    const isHlsUp = await this.isPortOpen(this.streamEndpoints.hlsPort);
    if (isHlsUp) {
      this.isRunning = true;
      console.log(`📹 MediaMTX media server active on port ${this.streamEndpoints.hlsPort} (HLS)`);
      return true;
    }

    if (!fs.existsSync(this.exePath)) {
      console.log(`📹 Self-contained FFmpeg HLS engine active (serving local live streams at /hls/<stream>/index.m3u8)`);
      return false;
    }

    try {
      this.mediaMtxProcess = spawn(this.exePath, [this.configPath], {
        cwd: this.rootDir,
        stdio: 'ignore',
        detached: true,
      });
      this.mediaMtxProcess.unref();
      this.isRunning = true;
      console.log('✅ MediaMTX spawned successfully.');
      return true;
    } catch (err) {
      console.error('Failed to spawn MediaMTX:', err.message);
      return false;
    }
  }

  /**
   * Probe an RTSP URL with FFmpeg to verify auth/stream path and detect video codec (h264 vs hevc)
   */
  async probeRtspStream(url) {
    const ffmpegBin = this.getFfmpegPath();
    return new Promise((resolve) => {
      let stderr = '';
      const proc = spawn(
        ffmpegBin,
        ['-rtsp_transport', 'tcp', '-timeout', '4000000', '-i', url, '-t', '0.5', '-f', 'null', '-'],
        { windowsHide: true }
      );
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch { }
        resolve({ ok: false, codec: null, error: 'RTSP probe timeout' });
      }, 6500);

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        resolve({ ok: false, codec: null, error: err.message });
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        const videoMatch = stderr.match(/Video:\s*([a-zA-Z0-9_]+)/i);
        const hasInput = /Input #0/i.test(stderr) && Boolean(videoMatch);
        if (hasInput || code === 0) {
          resolve({
            ok: true,
            codec: videoMatch ? videoMatch[1].toLowerCase() : 'unknown',
            error: null,
          });
        } else {
          const authErr = /401|Unauthorized/i.test(stderr);
          resolve({
            ok: false,
            codec: null,
            error: authErr ? '401 Unauthorized' : (stderr.split('\n').slice(-3).join(' ').trim() || `Exit ${code}`),
          });
        }
      });
    });
  }

  getStreamPlaylistPath(streamName) {
    return path.join(this.hlsRootDir, streamName, 'index.m3u8');
  }

  getStreamDir(streamName) {
    return path.join(this.hlsRootDir, streamName);
  }

  /**
   * Stop an active camera HLS worker cleanly
   */
  stopCloudRelay(deviceId) {
    const relay = this.cloudRelays.get(deviceId);
    if (!relay) return;
    relay.stopped = true;
    if (relay.restartTimer) {
      clearTimeout(relay.restartTimer);
      relay.restartTimer = null;
    }
    if (relay.proc && !relay.proc.killed) {
      try {
        relay.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.cloudRelays.delete(deviceId);
  }

  stopCameraStream(deviceId) {
    this.stopCloudRelay(deviceId);
    const worker = this.hlsWorkers.get(deviceId);
    if (!worker) return;
    worker.stopped = true;
    if (worker.restartTimer) {
      clearTimeout(worker.restartTimer);
      worker.restartTimer = null;
    }
    if (worker.proc && !worker.proc.killed) {
      try {
        worker.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.hlsWorkers.delete(deviceId);
  }

  stopAllStreams() {
    for (const deviceId of Array.from(this.cloudRelays.keys())) {
      this.stopCloudRelay(deviceId);
    }
    for (const deviceId of Array.from(this.hlsWorkers.keys())) {
      this.stopCameraStream(deviceId);
    }
    this.disconnectAllMjpegClients();
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
  }

  startCloudRelay(cam, streamName, playlistPath) {
    const cloudRtmpBase = this.getCloudRtmpBase();
    if (!cloudRtmpBase || !cam?.device_id || !streamName || !playlistPath) return;

    const parentWorker = this.hlsWorkers.get(cam.device_id);
    if (!parentWorker || parentWorker.stopped) return;

    const workingUrl = parentWorker.workingUrl;
    if (!workingUrl) return;

    const existing = this.cloudRelays.get(cam.device_id);
    if (existing && !existing.stopped && (existing.proc || existing.restartTimer)) {
      return;
    }
    if (existing) {
      this.stopCloudRelay(cam.device_id);
    }

    const rtmpUrl = `${cloudRtmpBase}/${streamName}`;
    const ffmpegBin = this.getFfmpegPath();
    const isH264 = Boolean(parentWorker.isH264);
    const transport = parentWorker.transport === 'udp' ? 'udp' : 'tcp';
    const videoArgs = isH264
      ? ['-c:v', 'copy']
      : [
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-tune', 'zerolatency',
          '-profile:v', 'baseline',
          '-level', '3.1',
          '-g', '25',
          '-keyint_min', '25',
          '-sc_threshold', '0',
          '-b:v', '1000k',
          '-maxrate', '1400k',
          '-bufsize', '2000k',
          '-pix_fmt', 'yuv420p',
        ];

    const relayArgs = [
      '-loglevel', 'warning',
      '-rtsp_transport', transport,
      '-fflags', '+genpts+nobuffer+discardcorrupt',
      '-flags', 'low_delay',
      '-timeout', '8000000',
      '-i', workingUrl,
      ...videoArgs,
      '-an',
      '-f', 'flv',
      rtmpUrl,
    ];

    const relay = {
      deviceId: cam.device_id,
      streamName,
      proc: null,
      stopped: false,
      restartTimer: null,
      lastError: null,
      startedAt: Date.now(),
    };
    this.cloudRelays.set(cam.device_id, relay);

    const scheduleRetry = (delayMs = 5000) => {
      if (relay.stopped || relay.restartTimer) return;
      const activeParent = this.hlsWorkers.get(cam.device_id);
      if (!activeParent || activeParent.stopped) {
        this.cloudRelays.delete(cam.device_id);
        return;
      }
      relay.restartTimer = setTimeout(() => {
        relay.restartTimer = null;
        if (!relay.stopped) launchRelay();
      }, delayMs);
    };

    const launchRelay = () => {
      if (relay.stopped) return;
      const activeParent = this.hlsWorkers.get(cam.device_id);
      if (!activeParent || activeParent.stopped) {
        this.cloudRelays.delete(cam.device_id);
        return;
      }

      console.log(`☁️ [CloudRelay] Pushing ${cam.name || cam.device_id} -> ${rtmpUrl} [mode=${isH264 ? 'copy' : 'h264-transcode'}]`);
      const proc = spawn(
        ffmpegBin,
        relayArgs,
        {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
        }
      );

      relay.proc = proc;
      relay.startedAt = Date.now();

      let errTail = '';
      proc.stderr?.on('data', (chunk) => {
        errTail = (errTail + chunk.toString()).slice(-400);
      });

      proc.on('exit', (code) => {
        relay.proc = null;
        if (relay.stopped) return;
        relay.lastError = errTail.trim() || `FFmpeg cloud relay exited with code ${code}`;
        console.warn(`⚠️ [CloudRelay:${cam.device_id}] Disconnected (${relay.lastError}). Retrying in 5s...`);
        scheduleRetry(5000);
      });

      proc.on('error', (err) => {
        relay.proc = null;
        if (relay.stopped) return;
        relay.lastError = err.message;
        console.warn(`⚠️ [CloudRelay:${cam.device_id}] Spawn error (${err.message}). Retrying in 6s...`);
        scheduleRetry(6000);
      });
    };

    launchRelay();
  }

  /**
   * Start or restart the persistent self-healing FFmpeg -> HLS worker for a configured camera
   */
  async syncCameraStream(deviceId, forceRestart = false) {
    if (!deviceId) return { started: false, reason: 'Missing deviceId' };

    const [camRows] = await pool.query('SELECT * FROM camera_devices WHERE device_id = ? OR id = ? LIMIT 1', [deviceId, deviceId]);
    if (!camRows || camRows.length === 0) {
      this.stopCameraStream(deviceId);
      return { started: false, reason: 'Camera not found' };
    }
    const cam = camRows[0];
    const [rtspRows] = await pool.query('SELECT * FROM device_rtsp_config WHERE device_id = ? LIMIT 1', [cam.device_id]);
    const rtsp = rtspRows[0] || { enabled: 1, port: 554, stream_path: '/ch1/sub/av_stream' };

    if (rtsp.enabled === 0 || rtsp.enabled === false) {
      this.stopCameraStream(cam.device_id);
      return { started: false, reason: 'RTSP disabled' };
    }

    const streamName = resolveStreamName(cam.device_id);
    const existing = this.hlsWorkers.get(cam.device_id);
    if (existing && !forceRestart && !existing.stopped && existing.proc && !existing.proc.killed) {
      return { started: true, streamName, alreadyRunning: true };
    }

    if (forceRestart || existing) {
      this.stopCameraStream(cam.device_id);
    }

    const ip = cam.ip_address;
    const port = Number(rtsp.port) || 554;
    if (!ip) return { started: false, reason: 'Missing camera IP' };

    const expectedHlsUrl = `/hls/${streamName}/index.m3u8`;
    if (rtspRows.length > 0 && rtsp.hls_proxy_url !== expectedHlsUrl) {
      await pool.query('UPDATE device_rtsp_config SET hls_proxy_url = ? WHERE device_id = ?', [expectedHlsUrl, cam.device_id]).catch(() => { });
    }

    // Cloud VPS cannot reach plant-local 192.168.x.x cameras directly; never mark them offline from Cloud!
    if (this.isCloudServerMode() && this.isPrivateIp(ip)) {
      const cloudActive = await this.probeHttpHls(streamName).catch(() => false);
      return {
        started: cloudActive,
        streamName,
        hlsUrl: expectedHlsUrl,
        cloudRelay: true,
        playlistReady: cloudActive,
        reason: cloudActive ? null : 'Awaiting Plant PC / Electron edge relay to push live stream',
      };
    }

    const tcpCheck = await this.checkTcpPort(ip, port, 1200);
    if (!tcpCheck.reachable) {
      await pool.query("UPDATE camera_devices SET status = 'offline' WHERE device_id = ?", [cam.device_id]).catch(() => { });
      return { started: false, streamName, reason: tcpCheck.error || 'Camera IP unreachable on LAN' };
    }

    await pool.query("UPDATE camera_devices SET status = 'online', last_seen = NOW() WHERE device_id = ?", [cam.device_id]).catch(() => { });

    const candidates = buildCameraRtspCandidates(cam, rtsp);
    if (candidates.length === 0) {
      return { started: false, streamName, reason: 'No valid RTSP URL candidates' };
    }

    // Find first working RTSP URL and inspect codec
    let workingUrl = null;
    let detectedCodec = null;
    let lastProbeErr = null;
    for (const candidate of candidates) {
      const probe = await this.probeRtspStream(candidate);
      if (probe.ok) {
        workingUrl = candidate;
        detectedCodec = probe.codec;
        break;
      }
      lastProbeErr = probe.error;
    }

    if (!workingUrl) {
      console.warn(`⚠️ [LiveStream:${cam.device_id}] Could not open RTSP stream on ${ip}:${port} (${lastProbeErr || 'unknown'})`);
      return { started: false, streamName, reason: lastProbeErr || 'RTSP handshake failed' };
    }

    const streamDir = this.getStreamDir(streamName);
    try {
      fs.mkdirSync(streamDir, { recursive: true });
      // Clean stale segments from prior runs so browser never plays old segments
      for (const f of fs.readdirSync(streamDir)) {
        if (f.endsWith('.ts') || f.endsWith('.m3u8')) {
          fs.unlinkSync(path.join(streamDir, f));
        }
      }
    } catch {
      // ignore cleanup issues
    }

    const playlistPath = this.getStreamPlaylistPath(streamName);
    const segPattern = path.join(streamDir, 'seg_%05d.ts');
    const ffmpegBin = this.getFfmpegPath();
    const isH264 = detectedCodec === 'h264';

    const videoArgs = isH264
      ? ['-c:v', 'copy']
      : [
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-profile:v', 'baseline',
        '-level', '3.1',
        '-g', '25',
        '-keyint_min', '25',
        '-sc_threshold', '0',
        '-b:v', '1500k',
        '-maxrate', '2000k',
        '-bufsize', '3000k',
        '-pix_fmt', 'yuv420p',
      ];

    const ffmpegArgs = [
      '-loglevel', 'warning',
      '-rtsp_transport', rtsp.transport === 'udp' ? 'udp' : 'tcp',
      '-fflags', '+genpts+nobuffer+discardcorrupt',
      '-flags', 'low_delay',
      '-timeout', '8000000',
      '-i', workingUrl,
      ...videoArgs,
      '-an',
      '-f', 'hls',
      '-hls_time', '1',
      '-hls_list_size', '5',
      '-hls_flags', 'delete_segments+append_list+independent_segments+omit_endlist',
      '-hls_allow_cache', '0',
      '-hls_segment_filename', segPattern,
      playlistPath,
    ];

    const worker = {
      deviceId: cam.device_id,
      streamName,
      ip,
      workingUrl,
      isH264,
      transport: rtsp.transport === 'udp' ? 'udp' : 'tcp',
      proc: null,
      stopped: false,
      restartTimer: null,
      starting: true,
      codec: detectedCodec,
      lastError: null,
      startedAt: Date.now(),
    };
    this.hlsWorkers.set(cam.device_id, worker);

    const launch = () => {
      if (worker.stopped) return;
      console.log(`📹 [LiveStream] Starting HLS worker for ${cam.name} (${cam.device_id}) -> /hls/${streamName}/index.m3u8 [codec=${detectedCodec}, mode=${isH264 ? 'copy' : 'h264-transcode'}]`);
      const proc = spawn(ffmpegBin, ffmpegArgs, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      worker.proc = proc;
      worker.startedAt = Date.now();
      worker.starting = false;

      let errTail = '';
      proc.stderr?.on('data', (chunk) => {
        errTail = (errTail + chunk.toString()).slice(-400);
      });

      proc.on('exit', (code) => {
        worker.proc = null;
        if (worker.stopped) return;
        worker.lastError = errTail.trim() || `FFmpeg exited with code ${code}`;
        console.warn(`⚠️ [LiveStream:${cam.device_id}] Stream interrupted (code ${code}). Auto-reconnecting in 3s...`);
        worker.restartTimer = setTimeout(() => {
          worker.restartTimer = null;
          if (!worker.stopped) launch();
        }, 3000);
      });

      proc.on('error', (err) => {
        worker.proc = null;
        if (worker.stopped) return;
        worker.lastError = err.message;
        console.warn(`⚠️ [LiveStream:${cam.device_id}] Process error (${err.message}). Retrying in 5s...`);
        worker.restartTimer = setTimeout(() => {
          worker.restartTimer = null;
          if (!worker.stopped) launch();
        }, 5000);
      });
    };

    launch();

    // Wait briefly (up to 4s) for first playlist segment so callers get immediate live playback
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (this.hasPlaylistSegments(playlistPath)) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    // Automatically relay local camera stream up to Cloud MediaMTX (213.210.37.249:1935)
    this.startCloudRelay(cam, streamName, playlistPath);

    return {
      started: true,
      streamName,
      hlsUrl: expectedHlsUrl,
      codec: detectedCodec,
      playlistReady: fs.existsSync(playlistPath),
    };
  }

  /**
   * Ensure all configured cameras in DB are streaming and supervise stale/disconnected streams
   */
  async ensurePlantBridgesRunning() {
    if (this.isCloudServerMode()) {
      console.log('☁️ [LiveStream] Cloud server mode active — proxying live HLS feeds via MediaMTX (private LAN probes disabled)');
      return true;
    }
    try {
      const [cams] = await pool.query(
        `SELECT c.device_id, c.name, c.ip_address, r.enabled
         FROM camera_devices c
         LEFT JOIN device_rtsp_config r ON c.device_id = r.device_id
         ORDER BY c.created_at ASC`
      );

      for (const cam of cams) {
        if (cam.enabled === 0 || cam.enabled === false) continue;
        this.syncCameraStream(cam.device_id).catch((err) =>
          console.warn(`Stream sync warning for ${cam.device_id}:`, err.message)
        );
      }

      // Start background supervisor watchdog (once) to revive stalled streams or newly reachable cameras
      if (!this._watchdogTimer) {
        this._watchdogTimer = setInterval(() => {
          this.superviseCameraStreams().catch(() => { });
        }, 20000);
        this._watchdogTimer.unref?.();
      }
      return true;
    } catch (err) {
      console.warn('ensurePlantBridgesRunning warning:', err.message);
      return false;
    }
  }

  async superviseCameraStreams() {
    if (this.isCloudServerMode()) return;
    const [cams] = await pool.query(
      `SELECT c.device_id, c.ip_address, r.enabled
       FROM camera_devices c
       LEFT JOIN device_rtsp_config r ON c.device_id = r.device_id`
    ).catch(() => [[]]);

    const activeIds = new Set(cams.map((c) => c.device_id));
    for (const id of Array.from(this.hlsWorkers.keys())) {
      if (!activeIds.has(id)) {
        this.stopCameraStream(id);
      }
    }

    for (const cam of cams) {
      if (cam.enabled === 0 || cam.enabled === false) {
        this.stopCameraStream(cam.device_id);
        continue;
      }

      const worker = this.hlsWorkers.get(cam.device_id);
      if (!worker) {
        // Retry cameras that were previously offline/not yet started
        this.syncCameraStream(cam.device_id).catch(() => { });
        continue;
      }

      // Detect frozen FFmpeg worker where index.m3u8 hasn't been touched in >25 seconds
      const playlistPath = this.getStreamPlaylistPath(worker.streamName);
      if (worker.proc && Date.now() - worker.startedAt > 25000) {
        let stale = false;
        try {
          if (!fs.existsSync(playlistPath)) {
            stale = true;
          } else {
            const stat = fs.statSync(playlistPath);
            if (Date.now() - stat.mtimeMs > 25000) stale = true;
          }
        } catch {
          stale = true;
        }
        if (stale) {
          console.warn(`🔄 [Watchdog] Stream ${worker.streamName} stalled >25s; restarting FFmpeg worker...`);
          this.syncCameraStream(cam.device_id, true).catch(() => { });
        } else if (this.getCloudRtmpBase() && !this.cloudRelays.has(cam.device_id) && this.hasPlaylistSegments(playlistPath)) {
          this.startCloudRelay({ device_id: cam.device_id, name: worker.streamName }, worker.streamName, playlistPath);
        }
      }
    }
  }

  async ensureStreamByName(streamName) {
    const cleanTarget = String(streamName || '').toLowerCase();
    if (!cleanTarget) return false;

    if (this.isCloudServerMode()) {
      return await this.probeHttpHls(cleanTarget).catch(() => false);
    }

    for (const w of this.hlsWorkers.values()) {
      if (w.streamName === cleanTarget && w.proc && !w.proc.killed) {
        return true;
      }
    }

    const [cams] = await pool.query('SELECT device_id FROM camera_devices').catch(() => [[]]);
    for (const cam of cams) {
      if (resolveStreamName(cam.device_id) === cleanTarget) {
        const res = await this.syncCameraStream(cam.device_id);
        return Boolean(res?.started);
      }
    }
    return false;
  }

  async checkTcpPort(host, port = 554, timeoutMs = 600) {
    const start = Date.now();
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(timeoutMs);
      socket.on('connect', () => {
        const latencyMs = Date.now() - start;
        socket.destroy();
        resolve({ reachable: true, latencyMs });
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve({ reachable: false, error: 'Connection timed out (Host unreachable / Cable unplugged)' });
      });
      socket.on('error', (err) => {
        socket.destroy();
        resolve({ reachable: false, error: err.message });
      });
      socket.connect(port, host);
    });
  }

  async getDetailedDiagnostics() {
    const baseStatus = await this.getStreamStatus();
    const isCloud = this.isCloudServerMode();
    const cameraProbes = await Promise.all(
      baseStatus.physicalCameras.map(async (cam) => {
        if (isCloud && this.isPrivateIp(cam.ip)) {
          const relayLive = Boolean(cam.streamActive);
          return {
            ...cam,
            online: relayLive,
            latencyMs: null,
            probeError: relayLive ? null : 'Private plant LAN camera — start Plant PC / Electron app to relay live video',
          };
        }
        const probe = await this.checkTcpPort(cam.ip, 554, 700);
        return {
          ...cam,
          online: probe.reachable,
          latencyMs: probe.latencyMs || null,
          probeError: probe.error || null,
        };
      })
    );

    const allCamerasOffline = cameraProbes.length > 0 && cameraProbes.every((c) => !c.online);
    const recommendation = allCamerasOffline
      ? (isCloud
        ? 'No plant relays active on cloud MediaMTX yet. Open the desktop app on the Plant PC to stream LAN cameras.'
        : 'Cameras are currently unreachable on the local subnet.')
      : (isCloud
        ? 'Cloud MediaMTX relay streams active.'
        : 'Physical cameras connected and streaming via local FFmpeg HLS.');

    return {
      timestamp: new Date().toISOString(),
      mediaServerActive: baseStatus.mediaServerActive,
      recommendation,
      cameraProbes,
      networkSummary: {
        allCamerasOffline,
        activeHlsUrls: baseStatus.protocols.hls.urls,
      },
    };
  }

  async getStreamStatus() {
    const isCloud = this.isCloudServerMode();
    const hlsOpen = await this.isPortOpen(this.streamEndpoints.hlsPort);
    const webrtcOpen = await this.isPortOpen(this.streamEndpoints.webrtcPort);
    const rtspOpen = await this.isPortOpen(this.streamEndpoints.rtspPort);

    let physicalCameras = [];
    const hlsUrls = {};

    try {
      const [rows] = await pool.query('SELECT * FROM camera_devices ORDER BY created_at');
      if (Array.isArray(rows)) {
        physicalCameras = await Promise.all(
          rows.map(async (r) => {
            const safePath = resolveStreamName(r.device_id);
            const hlsUrl = `/hls/${safePath}/index.m3u8`;
            const worker = this.hlsWorkers.get(r.device_id);
            const relay = this.cloudRelays.get(r.device_id);
            const playlistReady = fs.existsSync(this.getStreamPlaylistPath(safePath));
            const streamActive = isCloud
              ? await this.probeHttpHls(safePath).catch(() => false)
              : Boolean(worker?.proc && !worker.proc.killed && playlistReady);
            hlsUrls[safePath] = hlsUrl;
            return {
              id: r.device_id,
              name: r.name,
              ip: r.ip_address,
              location: r.location,
              hlsProxy: hlsUrl,
              streamActive,
              cloudRelayActive: isCloud ? streamActive : Boolean(relay?.proc && !relay.proc.killed),
              codec: worker?.codec || (streamActive && isCloud ? 'h264' : null),
            };
          })
        );
      }
    } catch (e) {
      console.warn('Physical camera DB query notice:', e.message);
    }

    return {
      mode: isCloud ? 'cloud' : 'edge',
      mediaServerActive: hlsOpen || this.hlsWorkers.size > 0,
      localHlsActiveCount: this.hlsWorkers.size,
      cloudRelayActiveCount: isCloud
        ? physicalCameras.filter((c) => c.streamActive).length
        : Array.from(this.cloudRelays.values()).filter((r) => r.proc && !r.proc.killed).length,
      protocols: {
        hls: {
          port: this.streamEndpoints.hlsPort,
          active: hlsOpen || this.hlsWorkers.size > 0,
          urls: hlsUrls,
        },
        webrtc: {
          port: this.streamEndpoints.webrtcPort,
          active: webrtcOpen,
          urls: {},
        },
        rtsp: {
          port: this.streamEndpoints.rtspPort,
          active: rtspOpen,
        },
      },
      physicalCameras,
    };
  }

  isPrivateIp(ip) {
    if (!ip) return false;
    return (
      ip.startsWith('192.168.') ||
      ip.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ||
      ip === '127.0.0.1' ||
      ip.toLowerCase() === 'localhost'
    );
  }

  sanitizeRtspUrl(url) {
    if (!url || !url.startsWith('rtsp://')) return url;
    try {
      const withoutProto = url.slice(7);
      const lastAt = withoutProto.lastIndexOf('@');
      if (lastAt === -1) return url;
      const userinfo = withoutProto.substring(0, lastAt);
      const hostAndPath = withoutProto.substring(lastAt + 1);
      const colonIdx = userinfo.indexOf(':');
      if (colonIdx === -1) return url;
      const user = userinfo.substring(0, colonIdx);
      const pass = userinfo.substring(colonIdx + 1);
      const cleanPass = pass.includes('%') ? pass : encodeURIComponent(pass);
      return `rtsp://${user}:${cleanPass}@${hostAndPath}`;
    } catch {
      return url;
    }
  }

  async updateMediaMtxPath(pathName, sourceUrl) {
    const targetHost = process.env.MEDIAMTX_HOST || '127.0.0.1';
    const apiPort = this.streamEndpoints.apiPort || 9997;
    const cleanUrl = this.sanitizeRtspUrl(sourceUrl);

    const isPublisher = !cleanUrl || cleanUrl === 'publisher';
    const payload = JSON.stringify(
      isPublisher
        ? {
            source: 'publisher',
            overridePublisher: true,
          }
        : {
            source: cleanUrl,
            sourceProtocol: 'tcp',
            sourceOnDemand: true,
            overridePublisher: true,
          }
    );

    const sendRequest = (method, urlPath) =>
      new Promise((resolve) => {
        const req = http.request(
          {
            hostname: targetHost,
            port: apiPort,
            path: urlPath,
            method,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            },
            timeout: 1500,
          },
          (res) => {
            let data = '';
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => resolve({ status: res.statusCode, data }));
          }
        );
        req.on('error', (err) => resolve({ status: 500, error: err.message }));
        req.on('timeout', () => {
          req.destroy();
          resolve({ status: 408, error: 'Timeout' });
        });
        req.write(payload);
        req.end();
      });

    try {
      let res = await sendRequest('PATCH', `/v3/config/paths/patch/${pathName}`);
      if (res.status === 404) {
        res = await sendRequest('POST', `/v3/config/paths/add/${pathName}`);
      }
      return { success: res.status >= 200 && res.status < 300, ...res };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  disconnectAllMjpegClients() {
    if (this._mjpegHubs) {
      for (const [, hub] of this._mjpegHubs.entries()) {
        for (const client of hub.clients) {
          try { client.end(); } catch { }
        }
        hub.clients.clear();
        if (hub.proc && !hub.proc.killed) {
          try { hub.proc.kill('SIGKILL'); } catch { }
        }
      }
      this._mjpegHubs.clear();
    }
  }

  async captureSnapshot(rtspCandidates = []) {
    const ffmpegBin = this.getFfmpegPath();
    for (const url of rtspCandidates) {
      try {
        const isRtsp = String(url).toLowerCase().startsWith('rtsp://');
        const inputFlags = isRtsp ? ['-rtsp_transport', 'tcp', '-timeout', '5000000'] : [];
        const buffer = await new Promise((resolve, reject) => {
          const proc = spawn(
            ffmpegBin,
            [
              ...inputFlags,
              '-y',
              '-i', url,
              '-frames:v', '1',
              '-f', 'image2pipe',
              '-vcodec', 'mjpeg',
              'pipe:1',
            ],
            { windowsHide: true }
          );

          const chunks = [];
          const timer = setTimeout(() => {
            try { proc.kill('SIGKILL'); } catch { }
            reject(new Error('Snapshot timeout'));
          }, 7000);

          proc.stdout.on('data', (d) => chunks.push(d));
          proc.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          proc.on('close', (code) => {
            clearTimeout(timer);
            const buf = Buffer.concat(chunks);
            if (code === 0 && buf.length > 0) resolve(buf);
            else reject(new Error(`FFmpeg exited with code ${code}`));
          });
        });
        return { success: true, buffer, url };
      } catch {
        // try next candidate
      }
    }
    return { success: false, error: 'Unable to capture snapshot from camera RTSP stream' };
  }

  async attachMjpegClient(deviceId, rtspCandidates = [], fps = 3, res) {
    if (!this._mjpegHubs) this._mjpegHubs = new Map();
    const ffmpegBin = this.getFfmpegPath();

    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Connection: 'keep-alive',
    });

    let hub = this._mjpegHubs.get(deviceId);
    if (!hub) {
      hub = { clients: new Set(), proc: null, buffer: Buffer.alloc(0) };
      this._mjpegHubs.set(deviceId, hub);

      // Find first working RTSP candidate (or use RTMP/HTTP relay URL directly)
      let activeUrl = rtspCandidates[0];
      for (const cand of rtspCandidates) {
        if (!String(cand).toLowerCase().startsWith('rtsp://')) {
          activeUrl = cand;
          break;
        }
        const p = await this.probeRtspStream(cand);
        if (p.ok) {
          activeUrl = cand;
          break;
        }
      }

      if (activeUrl) {
        const isRtsp = String(activeUrl).toLowerCase().startsWith('rtsp://');
        const inputFlags = isRtsp ? ['-rtsp_transport', 'tcp', '-timeout', '5000000'] : [];
        const proc = spawn(
          ffmpegBin,
          [
            ...inputFlags,
            '-i', activeUrl,
            '-vf', `fps=${Math.max(1, Math.min(10, Number(fps) || 3))}`,
            '-f', 'mpjpeg',
            '-q:v', '5',
            'pipe:1',
          ],
          { windowsHide: true }
        );
        hub.proc = proc;

        proc.stdout.on('data', (chunk) => {
          for (const client of hub.clients) {
            try { client.write(chunk); } catch { }
          }
        });

        proc.on('close', () => {
          for (const client of hub.clients) {
            try { client.end(); } catch { }
          }
          hub.clients.clear();
          this._mjpegHubs.delete(deviceId);
        });
      }
    }

    hub.clients.add(res);
    res.on('close', () => {
      hub.clients.delete(res);
      if (hub.clients.size === 0) {
        if (hub.proc && !hub.proc.killed) {
          try { hub.proc.kill('SIGKILL'); } catch { }
        }
        this._mjpegHubs.delete(deviceId);
      }
    });
  }
}

export const cameraStreamService = new CameraStreamService();
export default cameraStreamService;
