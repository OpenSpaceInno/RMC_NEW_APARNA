import React, { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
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
import { Scale, Plus, Edit3, Trash2, CheckCircle2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

export function WeighbridgeScaleManager() {
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);

  const [form, setForm] = useState({
    deviceCode: 'VMS',
    displayName: 'Main Weighbridge Indicator',
    manufacturer: 'Mettler Toledo',
    model: '8142',
    capacityKg: 60000,
    port: 'COM3',
    baudRate: 2400,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    unitType: 'kg',
    mode: 'serial',
    filePath: '',
    tcpHost: '192.168.0.150',
    tcpPort: 4001,
    isActive: true,
  });

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getWeighbridgeDevices();
      setDevices(Array.isArray(data) ? data : []);
    } catch (err: any) {
      toast.error('Failed to load weighbridge indicators', { description: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      deviceCode: 'VMS',
      displayName: 'Main Weighbridge Indicator',
      manufacturer: 'Mettler Toledo',
      model: '8142',
      capacityKg: 60000,
      port: 'COM3',
      baudRate: 2400,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      unitType: 'kg',
      mode: 'serial',
      filePath: '',
      tcpHost: '192.168.0.150',
      tcpPort: 4001,
      isActive: true,
    });
    setDialogOpen(true);
  };

  const openEdit = (d: any) => {
    setEditing(d);
    setForm({
      deviceCode: d.deviceCode || 'VMS',
      displayName: d.displayName || '',
      manufacturer: d.manufacturer || '',
      model: d.model || '',
      capacityKg: Number(d.capacityKg || 50000),
      port: d.port || 'COM3',
      baudRate: Number(d.baudRate || 2400),
      dataBits: Number(d.dataBits || 8),
      stopBits: Number(d.stopBits || 1),
      parity: d.parity || 'none',
      unitType: d.unitType || 'Qtl',
      mode: d.mode || 'serial',
      filePath: d.filePath || '',
      tcpHost: d.tcpHost || '192.168.0.150',
      tcpPort: Number(d.tcpPort || 4001),
      isActive: Boolean(d.isActive),
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    try {
      if (editing) {
        await api.updateWeighbridgeDevice(editing.id, form);
        toast.success('Weighbridge indicator updated & synced');
      } else {
        await api.createWeighbridgeDevice(form);
        toast.success('Weighbridge indicator added & synced');
      }
      setDialogOpen(false);
      loadDevices();
    } catch (err: any) {
      toast.error('Failed to save weighbridge indicator', { description: err.message });
    }
  };

  const handleActivate = async (id: string) => {
    try {
      await api.activateWeighbridgeDevice(id);
      toast.success('Weighbridge indicator activated & hot-reloaded');
      loadDevices();
    } catch (err: any) {
      toast.error('Failed to activate device', { description: err.message });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteWeighbridgeDevice(id);
      toast.success('Weighbridge indicator deleted');
      loadDevices();
    } catch (err: any) {
      toast.error('Failed to delete device', { description: err.message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Weighbridge Indicators</h3>
          <p className="text-sm text-muted-foreground">
            Configure RS-232 serial, TCP, or file-monitor scale indicators. Activating hot-reloads the live scale stream.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadDevices} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            Add Indicator
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {devices.map((d) => (
          <Card key={d.id} className={d.isActive ? 'border-primary/60' : ''}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Scale className="h-4 w-4 text-primary" />
                    {d.displayName || d.deviceCode}
                  </CardTitle>
                  <CardDescription className="text-xs font-mono mt-1">
                    {d.deviceCode} • {d.mode.toUpperCase()} • {d.mode === 'tcp' ? `${d.tcpHost}:${d.tcpPort}` : `${d.port} @ ${d.baudRate} baud`}
                  </CardDescription>
                </div>
                <Badge variant={d.isActive ? 'default' : 'secondary'}>
                  {d.isActive ? 'Active' : 'Standby'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 text-muted-foreground">
                <div>Capacity: <span className="text-foreground font-medium">{d.capacityKg} kg</span></div>
                <div>Unit: <span className="text-foreground font-medium">{d.unitType}</span></div>
                <div>Format: <span className="text-foreground font-medium">{d.dataBits}-{d.parity}-{d.stopBits}</span></div>
              </div>
              <div className="flex gap-2 pt-1">
                {!d.isActive && (
                  <Button size="sm" onClick={() => handleActivate(d.id)}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                    Activate
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => openEdit(d)}>
                  <Edit3 className="h-3.5 w-3.5 mr-1" />
                  Edit
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => handleDelete(d.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {!loading && devices.length === 0 && (
          <Card className="col-span-full">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No weighbridge indicators configured yet. Click "Add Indicator" to create one.
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Weighbridge Indicator' : 'Add Weighbridge Indicator'}</DialogTitle>
            <DialogDescription>Configure serial, file-monitor, or TCP indicator parameters.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-2">
            <div>
              <Label>Device Code</Label>
              <Input value={form.deviceCode} onChange={(e) => setForm({ ...form, deviceCode: e.target.value })} />
            </div>
            <div>
              <Label>Display Name</Label>
              <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </div>
            <div>
              <Label>Connection Mode</Label>
              <Select value={form.mode} onValueChange={(v) => setForm({ ...form, mode: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="serial">Serial (RS-232)</SelectItem>
                  <SelectItem value="tcp">TCP / Ethernet</SelectItem>
                  <SelectItem value="file_monitor">File Monitor</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Unit</Label>
              <Select value={form.unitType} onValueChange={(v) => setForm({ ...form, unitType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="kg">kg</SelectItem>
                  <SelectItem value="Qtl">Qtl</SelectItem>
                  <SelectItem value="MT">MT</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {form.mode === 'serial' && (
              <>
                <div>
                  <Label>COM Port</Label>
                  <Input value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
                </div>
                <div>
                  <Label>Baud Rate</Label>
                  <Select value={String(form.baudRate)} onValueChange={(v) => setForm({ ...form, baudRate: Number(v) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2400">2400</SelectItem>
                      <SelectItem value="4800">4800</SelectItem>
                      <SelectItem value="9600">9600</SelectItem>
                      <SelectItem value="19200">19200</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Data Bits</Label>
                  <Input type="number" value={form.dataBits} onChange={(e) => setForm({ ...form, dataBits: Number(e.target.value) })} />
                </div>
                <div>
                  <Label>Stop Bits</Label>
                  <Input type="number" value={form.stopBits} onChange={(e) => setForm({ ...form, stopBits: Number(e.target.value) })} />
                </div>
              </>
            )}
            {form.mode === 'tcp' && (
              <>
                <div>
                  <Label>TCP Host</Label>
                  <Input value={form.tcpHost} onChange={(e) => setForm({ ...form, tcpHost: e.target.value })} />
                </div>
                <div>
                  <Label>TCP Port</Label>
                  <Input type="number" value={form.tcpPort} onChange={(e) => setForm({ ...form, tcpPort: Number(e.target.value) })} />
                </div>
              </>
            )}
            {form.mode === 'file_monitor' && (
              <div className="col-span-2">
                <Label>Monitor File Path</Label>
                <Input value={form.filePath} onChange={(e) => setForm({ ...form, filePath: e.target.value })} placeholder="C:\Scale\weight.txt" />
              </div>
            )}
            <div>
              <Label>Capacity (kg)</Label>
              <Input type="number" value={form.capacityKg} onChange={(e) => setForm({ ...form, capacityKg: Number(e.target.value) })} />
            </div>
            <div>
              <Label>Parity</Label>
              <Select value={form.parity} onValueChange={(v) => setForm({ ...form, parity: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="even">Even</SelectItem>
                  <SelectItem value="odd">Odd</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>Save Indicator</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
