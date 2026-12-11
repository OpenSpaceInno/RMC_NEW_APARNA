import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api, getAuthStorage } from '@/lib/api';
import { resolveCameraStreamPair, attachHlsStream } from '@/lib/cameraStream';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Camera,
  Plus,
  Edit3,
  Trash2,
  Wifi,
  RefreshCw,
  Eye,
  ScanLine,
  CheckCircle2,
  XCircle,
  Factory,
} from 'lucide-react';
import { toast } from 'sonner';

interface CameraRow {
  id?: string;
  device_id: string;
  name: string;
  model: string;
  location: string;
  plant_id?: string;
  ip_address: string;
  mac_address?: string;
  status: string;
  firmware?: string;
  rtsp_port?: number;
  rtsp_username?: string;
  rtsp_password?: string;
  rtsp_stream_path?: string;
  rtsp_transport?: string;
  rtsp_enabled?: boolean;
  hls_proxy_url?: string;
}

function CameraLivePreview({
  deviceId,
  hlsProxyUrl,
  name,
  revision,
}: {
  deviceId: string;
  hlsProxyUrl?: string;
  name: string;
  revision: number;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [liveState, setLiveState] = useState<'connecting' | 'live' | 'retrying'>('connecting');

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setLiveState('connecting');
    const defaultStream =
      deviceId === 'cam_gate_1'
        ? 'live_cam1'
        : deviceId === 'cam_gate_2' || deviceId === 'cam_gate_3'
        ? 'live_cam2'
        : deviceId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'live_cam1';
    const pair = resolveCameraStreamPair(hlsProxyUrl || `/hls/${defaultStream}/index.m3u8`, defaultStream);

    const unmount = attachHlsStream({
      video,
      urlOrPair: pair,
      onConnected: () => setLiveState('live'),
      onError: () => setLiveState('retrying'),
      timeoutMs: 12000,
      autoReconnect: true,
    });

    return () => unmount();
  }, [deviceId, hlsProxyUrl, revision]);

  return (
    <div className="relative rounded-lg border border-[#E2E8F0] bg-slate-950 overflow-hidden aspect-video">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="w-full h-full object-cover"
      />
      <div className="absolute top-2 left-2 flex items-center gap-1.5 bg-black/75 backdrop-blur-xs px-2 py-0.5 rounded text-[10px] font-semibold text-white">
        <span
          className={`h-2 w-2 rounded-full ${
            liveState === 'live'
              ? 'bg-emerald-400 animate-pulse'
              : liveState === 'retrying'
              ? 'bg-amber-400 animate-ping'
              : 'bg-sky-400 animate-pulse'
          }`}
        />
        <span>
          {liveState === 'live'
            ? `LIVE • ${name}`
            : liveState === 'retrying'
            ? 'Reconnecting Live Stream...'
            : 'Starting Live Stream...'}
        </span>
      </div>
    </div>
  );
}

function broadcastCameraSync() {
  try {
    const ch = new BroadcastChannel('rmc_camera_sync');
    ch.postMessage({ type: 'cameras_updated', timestamp: Date.now() });
    ch.close();
  } catch {
    // BroadcastChannel not supported
  }
}

export function CameraManager() {
  const { plants, activePlant, refreshPlants, isSuperAdmin, user } = useAuth();
  const [cameras, setCameras] = useState<CameraRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CameraRow | null>(null);
  const [diagResult, setDiagResult] = useState<Record<string, any>>({});
  const [snapshotUrl, setSnapshotUrl] = useState<Record<string, string>>({});
  const [probingId, setProbingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [streamRevision, setStreamRevision] = useState(0);

  const effectivePlantId = isSuperAdmin
    ? (activePlant?.id || 'all')
    : (user?.plantId && user.plantId !== 'all' ? user.plantId : (activePlant?.id || 'PL01'));

  const [form, setForm] = useState({
    device_id: '',
    name: '',
    model: 'Hikvision / ANPR Smart Cam',
    location: 'entry',
    plant_id: 'PL01',
    ip_address: '192.168.0.101',
    port: 554,
    username: 'admin',
    password: '',
    stream_path: '/ch1/sub/av_stream',
    transport: 'tcp',
    enabled: true,
    anprEnabled: true,
    minConfidence: 0.85,
    autoConfirmThreshold: 0.95,
  });

  useEffect(() => {
    refreshPlants();
  }, [refreshPlants]);

  const loadCameras = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getCameras(effectivePlantId);
      const list = Array.isArray(data) ? data : [];
      const scoped =
        effectivePlantId && effectivePlantId !== 'all'
          ? list.filter((c) => (c.plant_id || 'PL01') === effectivePlantId)
          : list;
      setCameras(scoped);
    } catch (err: any) {
      toast.error('Failed to load cameras', { description: err.message });
    } finally {
      setLoading(false);
    }
  }, [effectivePlantId]);

  useEffect(() => {
    loadCameras();
  }, [loadCameras]);

  const getPlantLabel = (plantId?: string) => {
    const found = plants.find((p) => p.id === plantId);
    return found ? `${found.name} (${found.code})` : (plantId || 'PL01');
  };

  const formatLocationLabel = (loc?: string) => {
    const lower = String(loc || '').toLowerCase();
    if (lower === 'exit' || lower === 'exit gate') return 'Exit Gate';
    return 'Entry Gate';
  };

  const openCreate = () => {
    setEditing(null);
    const defaultPlant =
      effectivePlantId && effectivePlantId !== 'all'
        ? effectivePlantId
        : (plants[0]?.id || 'PL01');
    setForm({
      device_id: `cam_${Date.now().toString().slice(-4)}`,
      name: '',
      model: 'Hikvision / ANPR Smart Cam',
      location: 'entry',
      plant_id: defaultPlant,
      ip_address: '192.168.0.105',
      port: 554,
      username: 'admin',
      password: 'Password@123',
      stream_path: '/ch1/sub/av_stream',
      transport: 'tcp',
      enabled: true,
      anprEnabled: true,
      minConfidence: 0.85,
      autoConfirmThreshold: 0.95,
    });
    setDialogOpen(true);
  };

  const openEdit = async (cam: CameraRow) => {
    setEditing(cam);
    let anpr: any = {};
    try {
      anpr = await api.getANPRConfig(cam.device_id);
    } catch {
      // ignore
    }
    const normalizedLoc = String(cam.location || '').toLowerCase() === 'exit' ? 'exit' : 'entry';
    setForm({
      device_id: cam.device_id,
      name: cam.name,
      model: cam.model || 'Hikvision / ANPR Smart Cam',
      location: normalizedLoc,
      plant_id: cam.plant_id || plants[0]?.id || 'PL01',
      ip_address: cam.ip_address,
      port: cam.rtsp_port || 554,
      username: cam.rtsp_username || 'admin',
      password: cam.rtsp_password || '',
      stream_path: cam.rtsp_stream_path || '/ch1/sub/av_stream',
      transport: cam.rtsp_transport || 'tcp',
      enabled: cam.rtsp_enabled ?? true,
      anprEnabled: anpr?.enabled !== undefined ? Boolean(anpr.enabled) : true,
      minConfidence: Number(anpr?.min_confidence ?? 0.85),
      autoConfirmThreshold: Number(anpr?.auto_confirm_threshold ?? 0.95),
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.device_id || !form.name || !form.ip_address) {
      toast.error('Device ID, Name, and IP Address are required.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.updateCamera(editing.device_id, {
          name: form.name,
          model: form.model,
          location: form.location,
          plant_id: form.plant_id,
          ip_address: form.ip_address,
          status: editing.status || 'online',
        });
      } else {
        await api.createCamera({
          device_id: form.device_id,
          name: form.name,
          model: form.model,
          location: form.location,
          plant_id: form.plant_id,
          ip_address: form.ip_address,
          status: 'online',
        });
      }

      const rtspRes: any = await api.saveRTSPConfig({
        device_id: form.device_id,
        enabled: form.enabled,
        port: Number(form.port) || 554,
        username: form.username,
        password: form.password,
        stream_path: form.stream_path,
        transport: form.transport,
        use_direct_url: false,
      });

      await api.updateANPRConfig(form.device_id, {
        enabled: form.anprEnabled ? 1 : 0,
        min_confidence: Number(form.minConfidence),
        auto_confirm_threshold: Number(form.autoConfirmThreshold),
      }).catch(() => {});

      broadcastCameraSync();
      setStreamRevision((r) => r + 1);
      toast.success(
        rtspRes?.localStreamStarted
          ? `Camera saved & Live stream running (${form.name})`
          : editing
          ? 'Camera updated & FTP gate folder synced'
          : 'Camera added & FTP gate folder synced'
      );
      setDialogOpen(false);
      loadCameras();
    } catch (err: any) {
      toast.error('Failed to save camera', { description: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (deviceId: string) => {
    try {
      await api.deleteCamera(deviceId);
      broadcastCameraSync();
      toast.success('Camera deleted');
      loadCameras();
    } catch (err: any) {
      toast.error('Failed to delete camera', { description: err.message });
    }
  };

  const runDiagnostics = async (cam: CameraRow) => {
    try {
      const res = await api.testCameraNetwork(cam.ip_address);
      setDiagResult((prev) => ({ ...prev, [cam.device_id]: res }));
      if (res.reachable) {
        toast.success(`${cam.name} reachable`, { description: res.message });
      } else {
        toast.warning(`${cam.name} unreachable`, { description: res.message });
      }
    } catch (err: any) {
      toast.error('Diagnostic failed', { description: err.message });
    }
  };

  const probeSnapshot = (cam: CameraRow) => {
    setProbingId(cam.device_id);
    const base = import.meta.env.VITE_API_URL || '/api';
    const token = getAuthStorage()?.getItem('rmc_auth_token') || '';
    const url = `${base}/cameras/${encodeURIComponent(cam.device_id)}/snapshot?probe=1&fresh=1&stream=sub&t=${Date.now()}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
    setSnapshotUrl((prev) => ({ ...prev, [cam.device_id]: url }));
    setTimeout(() => setProbingId(null), 1200);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">Cameras & RTSP Streams</h3>
          <p className="text-sm text-muted-foreground">
            Assign cameras to a plant&apos;s Entry Gate or Exit Gate. Captured images route to that plant&apos;s FTP folder automatically.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadCameras} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            Add Camera
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cameras.map((cam) => {
          const diag = diagResult[cam.device_id];
          const snap = snapshotUrl[cam.device_id];
          return (
            <Card key={cam.device_id} className="overflow-hidden">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Camera className="h-4 w-4 text-primary" />
                      {cam.name}
                    </CardTitle>
                    <CardDescription className="font-mono text-xs mt-1">
                      {cam.device_id} • {cam.ip_address}:{cam.rtsp_port || 554}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline">{formatLocationLabel(cam.location)}</Badge>
                    <Badge variant={cam.status === 'online' ? 'default' : 'secondary'}>
                      {cam.status}
                    </Badge>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground pt-1">
                  <Factory className="h-3.5 w-3.5 text-amber-500" />
                  <span>{getPlantLabel(cam.plant_id)}</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <CameraLivePreview
                  deviceId={cam.device_id}
                  hlsProxyUrl={cam.hls_proxy_url}
                  name={cam.name}
                  revision={streamRevision}
                />

                <div className="text-xs text-muted-foreground font-mono truncate">
                  Stream: {cam.rtsp_stream_path || '/ch1/sub/av_stream'} ({cam.rtsp_transport || 'tcp'})
                </div>

                {diag && (
                  <div className="p-2 rounded bg-muted/60 border text-xs flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      {diag.reachable ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-red-500" />
                      )}
                      554: {diag.ports?.[554] ? 'Open' : 'Closed'} | 80: {diag.ports?.[80] ? 'Open' : 'Closed'}
                    </span>
                  </div>
                )}

                {snap && (
                  <div className="rounded border bg-black/90 overflow-hidden aspect-video flex items-center justify-center">
                    <img
                      src={snap}
                      alt={`${cam.name} snapshot`}
                      className="w-full h-full object-contain"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                        toast.error(`Snapshot probe failed for ${cam.name}`);
                      }}
                    />
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="outline" size="sm" onClick={() => runDiagnostics(cam)}>
                    <Wifi className="h-3.5 w-3.5 mr-1" />
                    Test 554/80
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => probeSnapshot(cam)}
                    disabled={probingId === cam.device_id}
                  >
                    <Eye className="h-3.5 w-3.5 mr-1" />
                    Snapshot Probe
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openEdit(cam)}>
                    <Edit3 className="h-3.5 w-3.5 mr-1" />
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={() => handleDelete(cam.device_id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {!loading && cameras.length === 0 && (
          <Card className="col-span-full">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No cameras configured for this plant yet. Click &quot;Add Camera&quot; to assign an Entry Gate or Exit Gate camera.
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Camera & RTSP' : 'Add Camera'}</DialogTitle>
            <DialogDescription>
              Assign the camera to a Plant and Gate (Entry Gate or Exit Gate) so FTP snapshots route to the right folder.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 py-2">
            <div>
              <Label>Device ID</Label>
              <Input
                value={form.device_id}
                disabled={Boolean(editing)}
                onChange={(e) => setForm({ ...form, device_id: e.target.value })}
                placeholder="cam_gate_1"
              />
            </div>
            <div>
              <Label>Location</Label>
              <Select value={form.location} onValueChange={(v) => setForm({ ...form, location: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="entry">Entry Gate</SelectItem>
                  <SelectItem value="exit">Exit Gate</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label>Assigned Plant</Label>
              <Select
                value={form.plant_id}
                disabled={!isSuperAdmin}
                onValueChange={(v) => setForm({ ...form, plant_id: v })}
              >
                <SelectTrigger><SelectValue placeholder="Select Plant" /></SelectTrigger>
                <SelectContent>
                  {plants.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label>Camera Name</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Main Gate - Entry ANPR"
              />
            </div>
            <div>
              <Label>IP Address</Label>
              <Input
                value={form.ip_address}
                onChange={(e) => setForm({ ...form, ip_address: e.target.value })}
              />
            </div>
            <div>
              <Label>RTSP Port</Label>
              <Input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label>Username</Label>
              <Input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </div>
            <div>
              <Label>Password</Label>
              <Input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="Leave masked to keep existing"
              />
            </div>
            <div className="col-span-2">
              <Label>Stream Path (Sub-Stream Recommended)</Label>
              <Input
                value={form.stream_path}
                onChange={(e) => setForm({ ...form, stream_path: e.target.value })}
                placeholder="/ch1/sub/av_stream"
              />
            </div>
            <div className="col-span-2 pt-2 border-t flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ScanLine className="h-4 w-4 text-primary" />
                <Label>Enable Edge ANPR Detection</Label>
              </div>
              <Switch
                checked={form.anprEnabled}
                onCheckedChange={(v) => setForm({ ...form, anprEnabled: v })}
              />
            </div>
            <div>
              <Label>Min Confidence (0-1)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={form.minConfidence}
                onChange={(e) => setForm({ ...form, minConfidence: Number(e.target.value) })}
              />
            </div>
            <div>
              <Label>Auto-Confirm Threshold</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={form.autoConfirmThreshold}
                onChange={(e) => setForm({ ...form, autoConfirmThreshold: Number(e.target.value) })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? 'Connecting Stream...' : 'Save Camera'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
