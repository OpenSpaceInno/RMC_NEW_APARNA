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
import { Printer, Plus, Edit3, Trash2, Star, TestTube2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

export function PrinterManager() {
  const [printers, setPrinters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);

  const [form, setForm] = useState({
    name: '',
    model: 'Epson TM-T88VI',
    type: 'thermal_80mm',
    connectionType: 'system',
    ipAddress: '',
    port: 9100,
    paperSize: '80mm',
    copies: 1,
    autoPrintOnCompletion: false,
    printQrCode: true,
    printImages: true,
    isDefault: false,
  });

  const loadPrinters = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getPrinters();
      setPrinters(Array.isArray(data) ? data : []);
    } catch (err: any) {
      toast.error('Failed to load printers', { description: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPrinters();
  }, [loadPrinters]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      model: 'Epson TM-T88VI',
      type: 'thermal_80mm',
      connectionType: 'system',
      ipAddress: '',
      port: 9100,
      paperSize: '80mm',
      copies: 1,
      autoPrintOnCompletion: false,
      printQrCode: true,
      printImages: true,
      isDefault: printers.length === 0,
    });
    setDialogOpen(true);
  };

  const openEdit = (p: any) => {
    setEditing(p);
    setForm({
      name: p.name || '',
      model: p.model || '',
      type: p.type || 'thermal_80mm',
      connectionType: p.connectionType || 'system',
      ipAddress: p.ipAddress || '',
      port: Number(p.port || 9100),
      paperSize: p.paperSize || '80mm',
      copies: Number(p.copies || 1),
      autoPrintOnCompletion: Boolean(p.autoPrintOnCompletion),
      printQrCode: Boolean(p.printQrCode),
      printImages: Boolean(p.printImages),
      isDefault: Boolean(p.isDefault),
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('Printer name is required');
      return;
    }
    try {
      if (editing) {
        await api.updatePrinter(editing.id, form);
        toast.success('Printer updated');
      } else {
        await api.createPrinter(form);
        toast.success('Printer added');
      }
      setDialogOpen(false);
      loadPrinters();
    } catch (err: any) {
      toast.error('Failed to save printer', { description: err.message });
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      await api.setDefaultPrinter(id);
      toast.success('Default slip printer updated');
      loadPrinters();
    } catch (err: any) {
      toast.error('Failed to set default printer', { description: err.message });
    }
  };

  const handleTest = async (id: string) => {
    try {
      const res = await api.testPrinter(id);
      toast.success('Test Print Queued', { description: res.message });
    } catch (err: any) {
      toast.error('Test print failed', { description: err.message });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deletePrinter(id);
      toast.success('Printer deleted');
      loadPrinters();
    } catch (err: any) {
      toast.error('Failed to delete printer', { description: err.message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Slip Printers</h3>
          <p className="text-sm text-muted-foreground">
            Configure thermal 80mm, A5, or dot-matrix slip printers, QR codes, and snapshot printing.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadPrinters} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            Add Printer
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {printers.map((p) => (
          <Card key={p.id} className={p.isDefault ? 'border-primary/60' : ''}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Printer className="h-4 w-4 text-primary" />
                    {p.name}
                  </CardTitle>
                  <CardDescription className="text-xs mt-1">
                    {p.model || p.type} • {p.paperSize} • {p.copies} copy/copies
                  </CardDescription>
                </div>
                {p.isDefault && <Badge>Default</Badge>}
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">QR: {p.printQrCode ? 'On' : 'Off'}</Badge>
                <Badge variant="outline">Images: {p.printImages ? 'On' : 'Off'}</Badge>
                <Badge variant="outline">Auto-Print: {p.autoPrintOnCompletion ? 'On' : 'Off'}</Badge>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {!p.isDefault && (
                  <Button size="sm" variant="outline" onClick={() => handleSetDefault(p.id)}>
                    <Star className="h-3.5 w-3.5 mr-1" />
                    Set Default
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => handleTest(p.id)}>
                  <TestTube2 className="h-3.5 w-3.5 mr-1" />
                  Test Print
                </Button>
                <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                  <Edit3 className="h-3.5 w-3.5 mr-1" />
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => handleDelete(p.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {!loading && printers.length === 0 && (
          <Card className="col-span-full">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No printers configured yet. Click "Add Printer" to register one.
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Printer' : 'Add Slip Printer'}</DialogTitle>
            <DialogDescription>Configure printer type, paper size, and slip options.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-2">
            <div>
              <Label>Printer Name</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Gate Thermal Printer" />
            </div>
            <div>
              <Label>Model</Label>
              <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </div>
            <div>
              <Label>Printer Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="thermal_80mm">Thermal 80mm</SelectItem>
                  <SelectItem value="a5_laser">A5 Laser</SelectItem>
                  <SelectItem value="dot_matrix">Dot Matrix</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Paper Size</Label>
              <Select value={form.paperSize} onValueChange={(v) => setForm({ ...form, paperSize: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="80mm">80mm</SelectItem>
                  <SelectItem value="A5">A5</SelectItem>
                  <SelectItem value="A4">A4</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Copies</Label>
              <Input type="number" min={1} max={5} value={form.copies} onChange={(e) => setForm({ ...form, copies: Number(e.target.value) })} />
            </div>
            <div>
              <Label>Network IP (Optional)</Label>
              <Input value={form.ipAddress} onChange={(e) => setForm({ ...form, ipAddress: e.target.value })} placeholder="192.168.0.200" />
            </div>
            <div className="col-span-2 flex items-center justify-between pt-1">
              <Label>Print QR Code on Slip</Label>
              <Switch checked={form.printQrCode} onCheckedChange={(v) => setForm({ ...form, printQrCode: v })} />
            </div>
            <div className="col-span-2 flex items-center justify-between">
              <Label>Print Vehicle Snapshots</Label>
              <Switch checked={form.printImages} onCheckedChange={(v) => setForm({ ...form, printImages: v })} />
            </div>
            <div className="col-span-2 flex items-center justify-between">
              <Label>Auto-Print on Completion</Label>
              <Switch checked={form.autoPrintOnCompletion} onCheckedChange={(v) => setForm({ ...form, autoPrintOnCompletion: v })} />
            </div>
            <div className="col-span-2 flex items-center justify-between">
              <Label>Set as Default Printer</Label>
              <Switch checked={form.isDefault} onCheckedChange={(v) => setForm({ ...form, isDefault: v })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>Save Printer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
