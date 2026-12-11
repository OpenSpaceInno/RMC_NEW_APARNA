import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useCompany } from '@/contexts/CompanyContext';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/api';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Building2,
  Image as ImageIcon,
  KeyRound,
  Save,
  Upload,
  Eye,
  EyeOff,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';

async function resizeImageToDataUrl(file: File, maxDim = 1200): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas context unavailable'));
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png', 0.92));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function CompanySettings() {
  const { company, updateCompany, uploadLogo } = useCompany();
  const { isSuperAdmin, hasPermission } = useAuth();

  const canProfile = isSuperAdmin || hasPermission('settings:tab_profile') || hasPermission('config:manage');
  const canBranding = isSuperAdmin || hasPermission('settings:tab_branding') || hasPermission('config:manage');
  const canSecurity = isSuperAdmin || hasPermission('settings:tab_security') || hasPermission('config:manage');
  const canSaveSettings = isSuperAdmin || hasPermission('settings:save') || hasPermission('config:manage');

  const permittedTabs = useMemo(() => {
    const list: string[] = [];
    if (canProfile) list.push('profile');
    if (canBranding) list.push('branding');
    if (canSecurity) list.push('security');
    return list;
  }, [canProfile, canBranding, canSecurity]);

  const [activeTab, setActiveTab] = useState<string>(permittedTabs[0] || 'profile');
  useEffect(() => {
    if (permittedTabs.length > 0 && !permittedTabs.includes(activeTab)) {
      setActiveTab(permittedTabs[0]);
    }
  }, [permittedTabs, activeTab]);

  const [form, setForm] = useState(company);
  const [saving, setSaving] = useState(false);
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Password & Security state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCur, setShowCur] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [changingPass, setChangingPass] = useState(false);

  useEffect(() => {
    setForm(company);
    setLogoPreviewError(false);
  }, [company]);

  const handleSaveAll = async () => {
    if (!canSaveSettings) return;
    setSaving(true);
    try {
      await updateCompany(form);
      toast.success('Company settings saved');
    } catch (err: any) {
      toast.error('Failed to save settings', { description: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleFileSelect = async (file: File) => {
    try {
      const dataUrl = await resizeImageToDataUrl(file, 1200);
      const savedUrl = await uploadLogo(dataUrl);
      setForm((prev) => ({ ...prev, logoUrl: savedUrl }));
      setLogoPreviewError(false);
      toast.success('Company logo uploaded');
    } catch (err: any) {
      toast.error('Logo upload failed', { description: err.message });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword) {
      toast.error('Please enter current and new password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('New password and confirmation do not match.');
      return;
    }
    setChangingPass(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      toast.success('Password changed successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      toast.error('Password update failed', { description: err.message });
    } finally {
      setChangingPass(false);
    }
  };

  if (permittedTabs.length === 0) {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <Card className="border-destructive/30">
          <CardContent className="py-10 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-destructive mx-auto" />
            <h2 className="text-lg font-semibold">No Settings Permissions</h2>
            <p className="text-sm text-muted-foreground">
              Your role does not include access to Company Profile, Branding, or Password & Security.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#263746]">Company & Settings</h1>
          <p className="text-sm text-[#64748B]">
            Configure firm profile, weigh-slip branding, logo, and operator password security.
          </p>
        </div>
        {canSaveSettings && (activeTab === 'profile' || activeTab === 'branding') && (
          <Button onClick={handleSaveAll} disabled={saving}>
            <Save className="h-4 w-4 mr-1.5" />
            {saving ? 'Saving...' : 'Save All Changes'}
          </Button>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          {canProfile && (
            <TabsTrigger value="profile" className="gap-1.5">
              <Building2 className="h-4 w-4" />
              Company Profile
            </TabsTrigger>
          )}
          {canBranding && (
            <TabsTrigger value="branding" className="gap-1.5">
              <ImageIcon className="h-4 w-4" />
              Branding & Logo
            </TabsTrigger>
          )}
          {canSecurity && (
            <TabsTrigger value="security" className="gap-1.5">
              <KeyRound className="h-4 w-4" />
              Password & Security
            </TabsTrigger>
          )}
        </TabsList>

        {canProfile && (
          <TabsContent value="profile">
            <Card>
              <CardHeader>
                <CardTitle>Company & Plant Details</CardTitle>
                <CardDescription>Printed on weighbridge slips, invoices, and the login screen.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label>Firm Name</Label>
                  <Input value={form.firmName || ''} onChange={(e) => setForm({ ...form, firmName: e.target.value })} />
                </div>
                <div>
                  <Label>Company Display Name</Label>
                  <Input value={form.companyName || ''} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
                </div>
                <div>
                  <Label>Plant Name</Label>
                  <Input value={form.plantName || ''} onChange={(e) => setForm({ ...form, plantName: e.target.value })} />
                </div>
                <div>
                  <Label>Plant Code</Label>
                  <Input value={form.plantCode || ''} onChange={(e) => setForm({ ...form, plantCode: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Tagline</Label>
                  <Input value={form.tagline || ''} onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Address</Label>
                  <Textarea rows={2} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                </div>
                <div>
                  <Label>City</Label>
                  <Input value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} />
                </div>
                <div>
                  <Label>State</Label>
                  <Input value={form.state || ''} onChange={(e) => setForm({ ...form, state: e.target.value })} />
                </div>
                <div>
                  <Label>Pincode</Label>
                  <Input value={form.pincode || ''} onChange={(e) => setForm({ ...form, pincode: e.target.value })} />
                </div>
                <div>
                  <Label>Phone</Label>
                  <Input value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
                <div>
                  <Label>Website</Label>
                  <Input value={form.website || ''} onChange={(e) => setForm({ ...form, website: e.target.value })} />
                </div>
                <div>
                  <Label>GSTIN</Label>
                  <Input value={form.gstin || ''} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
                </div>
                <div>
                  <Label>Weighbridge License</Label>
                  <Input value={form.weighbridgeLicense || ''} onChange={(e) => setForm({ ...form, weighbridgeLicense: e.target.value })} />
                </div>
                <div>
                  <Label>Scale Model</Label>
                  <Input value={form.scaleModel || ''} onChange={(e) => setForm({ ...form, scaleModel: e.target.value })} />
                </div>
                <div>
                  <Label>Scale Capacity / Division</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="60000 kg" value={form.scaleCapacity || ''} onChange={(e) => setForm({ ...form, scaleCapacity: e.target.value })} />
                    <Input placeholder="10 kg" value={form.scaleDivision || ''} onChange={(e) => setForm({ ...form, scaleDivision: e.target.value })} />
                  </div>
                </div>
                <div>
                  <Label>Currency Symbol</Label>
                  <Input value={form.currency || '₹'} onChange={(e) => setForm({ ...form, currency: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Invoice Terms</Label>
                  <Textarea rows={2} value={form.invoiceTerms || ''} onChange={(e) => setForm({ ...form, invoiceTerms: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <Label>Weigh Slip Notes</Label>
                  <Textarea rows={2} value={form.weighSlipNotes || ''} onChange={(e) => setForm({ ...form, weighSlipNotes: e.target.value })} />
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {canBranding && (
          <TabsContent value="branding">
            <Card>
              <CardHeader>
                <CardTitle>Branding & Logo</CardTitle>
                <CardDescription>Upload a logo (auto-resized to max 1200px) or provide an image URL.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  className="border-2 border-dashed rounded-lg p-6 text-center cursor-pointer hover:border-primary/60 transition-colors"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) handleFileSelect(file);
                  }}
                >
                  <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                  <p className="text-sm font-medium">Click or drag & drop a logo image here</p>
                  <p className="text-xs text-muted-foreground mt-1">PNG, JPEG, or WEBP (resized up to 1200px)</p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFileSelect(file);
                    }}
                  />
                </div>

                <div>
                  <Label>Logo URL or Data URL</Label>
                  <Input
                    value={form.logoUrl || ''}
                    onChange={(e) => {
                      setLogoPreviewError(false);
                      setForm({ ...form, logoUrl: e.target.value });
                    }}
                    placeholder="https://... or data:image/png;base64,..."
                  />
                </div>

                <div className="p-4 border rounded-lg bg-muted/30 flex items-center gap-4">
                  {form.logoUrl && !logoPreviewError ? (
                    <img
                      src={form.logoUrl}
                      alt="Company Logo Preview"
                      className="h-16 w-auto max-w-[200px] object-contain rounded"
                      onError={() => setLogoPreviewError(true)}
                    />
                  ) : (
                    <div className="h-16 w-16 rounded bg-muted flex items-center justify-center text-muted-foreground">
                      <Building2 className="h-7 w-7" />
                    </div>
                  )}
                  <div>
                    <div className="font-semibold">{form.firmName || form.companyName}</div>
                    <div className="text-xs text-muted-foreground">{form.tagline || form.plantName}</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {canSecurity && (
          <TabsContent value="security">
            <Card className="max-w-lg">
              <CardHeader>
                <CardTitle>Change Password</CardTitle>
                <CardDescription>Verify your current password to set a new salted scrypt password.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleChangePassword} className="space-y-4">
                  <div>
                    <Label>Current Password</Label>
                    <div className="relative">
                      <Input
                        type={showCur ? 'text' : 'password'}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="absolute right-2.5 top-2.5 text-muted-foreground"
                        onClick={() => setShowCur(!showCur)}
                      >
                        {showCur ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <Label>New Password</Label>
                    <div className="relative">
                      <Input
                        type={showNew ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="absolute right-2.5 top-2.5 text-muted-foreground"
                        onClick={() => setShowNew(!showNew)}
                      >
                        {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <Label>Confirm New Password</Label>
                    <Input
                      type={showNew ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={changingPass}>
                    {changingPass ? 'Updating...' : 'Update Password'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
