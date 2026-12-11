import React, { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';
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
import { FolderSync, Plus, Edit3, Trash2, CheckCircle2, Wifi, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

export function FtpConfigManager() {
  const [profiles, setProfiles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);

  const [form, setForm] = useState({
    name: '',
    host: '',
    port: 2121,
    username: '',
    password: '',
    remoteDir: '/',
    secure: false,
    passive: true,
    purpose: 'anpr_snapshots',
    isActive: true,
  });

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getFtpConfigs();
      setProfiles(Array.isArray(data) ? data : []);
    } catch (err: any) {
      toast.error('Failed to load FTP profiles', { description: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      host: '',
      port: 2121,
      username: '',
      password: '',
      remoteDir: '/',
      secure: false,
      passive: true,
      purpose: 'anpr_snapshots',
      isActive: true,
    });
    setDialogOpen(true);
  };

  const openEdit = (f: any) => {
    setEditing(f);
    setForm({
      name: f.name || '',
      host: f.host || '',
      port: Number(f.port || 2121),
      username: f.username || '',
      password: f.password || '',
      remoteDir: f.remoteDir || '/',
      secure: Boolean(f.secure),
      passive: f.passive !== undefined ? Boolean(f.passive) : true,
      purpose: f.purpose || 'anpr_snapshots',
      isActive: Boolean(f.isActive),
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name || !form.host || !form.username) {
      toast.error('Name, Host, and Username are required.');
      return;
    }
    try {
      if (editing) {
        await api.updateFtpConfigProfile(editing.id, form);
        toast.success('FTP profile updated');
      } else {
        await api.createFtpConfigProfile(form);
        toast.success('FTP profile created');
      }
      setDialogOpen(false);
      loadProfiles();
    } catch (err: any) {
      toast.error('Failed to save FTP profile', { description: err.message });
    }
  };

  const handleTest = async (profile: any) => {
    setTestingId(profile.id || 'dialog');
    try {
      const res = await api.testFtpConfigProfile(profile);
      if (res.success) {
        toast.success('FTP Connection Successful', { description: res.message });
      } else {
        toast.error('FTP Connection Failed', { description: res.error });
      }
      loadProfiles();
    } catch (err: any) {
      toast.error('FTP Test Failed', { description: err.message });
    } finally {
      setTestingId(null);
    }
  };

  const handleActivate = async (id: string) => {
    try {
      await api.activateFtpConfigProfile(id);
      toast.success('FTP profile activated');
      loadProfiles();
    } catch (err: any) {
      toast.error('Failed to activate profile', { description: err.message });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteFtpConfigProfile(id);
      toast.success('FTP profile deleted');
      loadProfiles();
    } catch (err: any) {
      toast.error('Failed to delete profile', { description: err.message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">FTP Storage Profiles</h3>
          <p className="text-sm text-muted-foreground">
            Encrypted FTP/FTPS profiles for ANPR snapshot archiving and remote evidence sync.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadProfiles} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            Add FTP Profile
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {profiles.map((f) => (
          <Card key={f.id} className={f.isActive ? 'border-primary/60' : ''}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <FolderSync className="h-4 w-4 text-primary" />
                    {f.name}
                  </CardTitle>
                  <CardDescription className="text-xs font-mono mt-1">
                    {f.username}@{f.host}:{f.port} {f.remoteDir}
                  </CardDescription>
                </div>
                <Badge variant={f.isActive ? 'default' : 'secondary'}>
                  {f.isActive ? 'Active' : 'Standby'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{f.purpose}</Badge>
                <Badge variant="outline">{f.secure ? 'FTPS' : 'FTP'}</Badge>
                {f.lastTestStatus && (
                  <Badge variant={f.lastTestStatus === 'success' ? 'default' : 'destructive'}>
                    Last Test: {f.lastTestStatus}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleTest(f)}
                  disabled={testingId === f.id}
                >
                  <Wifi className="h-3.5 w-3.5 mr-1" />
                  Test Connection
                </Button>
                {!f.isActive && (
                  <Button size="sm" onClick={() => handleActivate(f.id)}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                    Activate
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => openEdit(f)}>
                  <Edit3 className="h-3.5 w-3.5 mr-1" />
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => handleDelete(f.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {!loading && profiles.length === 0 && (
          <Card className="col-span-full">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No FTP profiles configured yet. Click "Add FTP Profile" to create one.
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit FTP Profile' : 'Add FTP Profile'}</DialogTitle>
            <DialogDescription>Credentials are encrypted at rest with AES-256-GCM.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-2">
            <div>
              <Label>Profile Name</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Primary ANPR FTP" />
            </div>
            <div>
              <Label>Purpose</Label>
              <Select value={form.purpose} onValueChange={(v) => setForm({ ...form, purpose: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="anpr_snapshots">ANPR Snapshots</SelectItem>
                  <SelectItem value="weigh_slips">Weigh Slips Backup</SelectItem>
                  <SelectItem value="reports">Reports Archive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Host</Label>
              <Input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="213.210.37.249" />
            </div>
            <div>
              <Label>Port</Label>
              <Input type="number" value={form.port} onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} />
            </div>
            <div>
              <Label>Username</Label>
              <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </div>
            <div>
              <Label>Password</Label>
              <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Leave masked to keep existing" />
            </div>
            <div className="col-span-2">
              <Label>Remote Directory</Label>
              <Input value={form.remoteDir} onChange={(e) => setForm({ ...form, remoteDir: e.target.value })} />
            </div>
            <div className="col-span-2 flex items-center justify-between pt-1">
              <Label>Use FTPS (TLS)</Label>
              <Switch checked={form.secure} onCheckedChange={(v) => setForm({ ...form, secure: v })} />
            </div>
            <div className="col-span-2 flex items-center justify-between">
              <Label>Passive Mode</Label>
              <Switch checked={form.passive} onCheckedChange={(v) => setForm({ ...form, passive: v })} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => handleTest(editing ? { ...form, id: editing.id } : form)}>
              Test Connection
            </Button>
            <Button onClick={handleSave}>Save Profile</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
