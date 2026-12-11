import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { CameraManager } from '@/components/device/CameraManager';
import { WeighbridgeScaleManager } from '@/components/device/WeighbridgeScaleManager';
import { PrinterManager } from '@/components/device/PrinterManager';
import { FtpConfigManager } from '@/components/device/FtpConfigManager';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { Camera, Scale, Printer, FolderSync, ShieldAlert } from 'lucide-react';

export default function DeviceConfig() {
  const { isSuperAdmin, hasPermission } = useAuth();

  const canCameras = isSuperAdmin || hasPermission('device:tab_cameras') || hasPermission('config:manage');
  const canScale = isSuperAdmin || hasPermission('device:tab_scale') || hasPermission('config:manage');
  const canPrinters = isSuperAdmin || hasPermission('device:tab_printers') || hasPermission('config:manage');
  const canFtp = isSuperAdmin || hasPermission('device:tab_ftp') || hasPermission('config:manage');

  const permittedTabs = useMemo(() => {
    const list: string[] = [];
    if (canCameras) list.push('cameras');
    if (canScale) list.push('scale');
    if (canPrinters) list.push('printers');
    if (canFtp) list.push('ftp');
    return list;
  }, [canCameras, canScale, canPrinters, canFtp]);

  const [activeTab, setActiveTab] = useState<string>(permittedTabs[0] || 'cameras');

  useEffect(() => {
    if (permittedTabs.length > 0 && !permittedTabs.includes(activeTab)) {
      setActiveTab(permittedTabs[0]);
    }
  }, [permittedTabs, activeTab]);

  if (permittedTabs.length === 0) {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <Card className="border-destructive/30">
          <CardContent className="py-10 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-destructive mx-auto" />
            <h2 className="text-lg font-semibold">No Device Configuration Permissions</h2>
            <p className="text-sm text-muted-foreground">
              Your role does not include access to Cameras, Weighbridge Indicator, Slip Printers, or FTP Profiles.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#263746]">Device Configuration Hub</h1>
        <p className="text-sm text-[#64748B]">
          Unified hardware control for ANPR IP cameras, weighbridge indicators, slip printers, and FTP storage.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full max-w-2xl grid-cols-4">
          {canCameras && (
            <TabsTrigger value="cameras" className="gap-1.5">
              <Camera className="h-4 w-4" />
              Cameras
            </TabsTrigger>
          )}
          {canScale && (
            <TabsTrigger value="scale" className="gap-1.5">
              <Scale className="h-4 w-4" />
              Weighbridge
            </TabsTrigger>
          )}
          {canPrinters && (
            <TabsTrigger value="printers" className="gap-1.5">
              <Printer className="h-4 w-4" />
              Slip Printers
            </TabsTrigger>
          )}
          {canFtp && (
            <TabsTrigger value="ftp" className="gap-1.5">
              <FolderSync className="h-4 w-4" />
              FTP Profiles
            </TabsTrigger>
          )}
        </TabsList>

        {canCameras && (
          <TabsContent value="cameras">
            <CameraManager />
          </TabsContent>
        )}
        {canScale && (
          <TabsContent value="scale">
            <WeighbridgeScaleManager />
          </TabsContent>
        )}
        {canPrinters && (
          <TabsContent value="printers">
            <PrinterManager />
          </TabsContent>
        )}
        {canFtp && (
          <TabsContent value="ftp">
            <FtpConfigManager />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
