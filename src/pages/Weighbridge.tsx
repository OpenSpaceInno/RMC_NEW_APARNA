import React, { useState, useEffect, useRef, useCallback } from "react";
import { 
  Camera, 
  RefreshCw, 
  X, 
  Scale, 
  Truck,
  Video,
  LayoutGrid
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWeighbridge } from "@/hooks/useWeighbridge";
import { useGateCameras, PlantCameraFeed } from "@/hooks/useGateCameras";
import { useAuth } from "@/contexts/AuthContext";
import { api, getAuthStorage } from "@/lib/api";
import { resolveCameraStreamPair, attachHlsStream } from "@/lib/cameraStream";
import { toast } from "sonner";

interface WeighbridgeCameraCardProps {
  cam: PlantCameraFeed;
  idx: number;
  isVisible: boolean;
  isSingleFocused: boolean;
  currentWeight: { weight: number; stable: boolean };
  onRegisterCapture: (camId: string, captureFn: () => string) => void;
}

// Dedicated Camera Card: isolates video ref & HLS lifecycle from scale weight state ticks
const WeighbridgeCameraCard = React.memo(({
  cam,
  idx,
  isVisible,
  isSingleFocused,
  currentWeight,
  onRegisterCapture,
}: WeighbridgeCameraCardProps) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isLiveStreamPlaying, setIsLiveStreamPlaying] = useState(false);

  // HLS attachment: ONLY re-runs if cam.id or cam.hlsUrl changes (NEVER on scale weight updates)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let destroyed = false;

    const handlePlaying = () => {
      if (!destroyed && (video.readyState >= 2 || video.videoWidth > 0) && !video.paused) {
        setIsLiveStreamPlaying(true);
      }
    };

    const handleWaiting = () => {
      if (!destroyed && (video.readyState < 2 || video.videoWidth === 0 || video.paused)) {
        setIsLiveStreamPlaying(false);
      }
    };

    let lastTime = -1;
    const stallWatcher = setInterval(() => {
      if (destroyed || !video) return;
      if (video.videoWidth > 0 && !video.paused && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        setIsLiveStreamPlaying(true);
      } else if (video.paused || video.ended || video.videoWidth === 0) {
        setIsLiveStreamPlaying(false);
      }
    }, 2000);

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('loadeddata', handlePlaying);
    video.addEventListener('canplay', handlePlaying);
    video.addEventListener('timeupdate', handlePlaying);
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('stalled', handleWaiting);
    video.addEventListener('pause', handleWaiting);
    video.addEventListener('ended', handleWaiting);
    const handleVideoError = () => {
      if (!destroyed) setIsLiveStreamPlaying(false);
    };
    video.addEventListener('error', handleVideoError);

    const streamPair = resolveCameraStreamPair(cam.hlsUrl || '', cam.id);
    const unmountHls = attachHlsStream({
      video,
      urlOrPair: streamPair,
      onConnected: () => {
        if (!destroyed) {
          setIsLiveStreamPlaying(true);
        }
      },
      onError: () => {
        if (!destroyed) setIsLiveStreamPlaying(false);
      },
      autoReconnect: true,
      timeoutMs: 15000,
    });

    return () => {
      destroyed = true;
      clearInterval(stallWatcher);
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('loadeddata', handlePlaying);
      video.removeEventListener('canplay', handlePlaying);
      video.removeEventListener('timeupdate', handlePlaying);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('stalled', handleWaiting);
      video.removeEventListener('pause', handleWaiting);
      video.removeEventListener('ended', handleWaiting);
      video.removeEventListener('error', handleVideoError);
      unmountHls();
    };
  }, [cam.id, cam.hlsUrl]);

  // Register frame capture callback from live <video>
  useEffect(() => {
    onRegisterCapture(cam.id, () => {
      if (videoRef.current && videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0) {
        try {
          const c = document.createElement('canvas');
          c.width = 640;
          c.height = 360;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.drawImage(videoRef.current, 0, 0, 640, 360);
            return c.toDataURL('image/jpeg', 0.85);
          }
        } catch (e) {}
      }
      return '';
    });
  }, [cam.id, onRegisterCapture]);

  const badgeText = isLiveStreamPlaying ? 'LIVE IP CAMERA' : 'CONNECTING...';
  const badgeClass = isLiveStreamPlaying
    ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
    : 'bg-amber-50 text-amber-700 border-amber-300';

  return (
    <div
      className={`space-y-1.5 w-full ${isVisible ? 'block' : 'hidden'} ${isSingleFocused ? 'max-w-4xl mx-auto' : ''}`}
    >
      <div className="flex justify-between items-center text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-bold text-slate-800 truncate">
            CAM 0{idx + 1}: {cam.name}
          </span>
          <span className="font-mono text-[10px] text-slate-500 font-semibold shrink-0">
            ({cam.ipAddress || cam.ip_address})
          </span>
        </div>
        <Badge
          variant="outline"
          className={`text-[9px] flex items-center gap-1 shrink-0 ${badgeClass}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isLiveStreamPlaying ? 'bg-emerald-600 animate-ping' : 'bg-amber-500 animate-pulse'
            }`}
          />
          <span>{badgeText}</span>
        </Badge>
      </div>

      <div className="relative rounded overflow-hidden border border-[#bca182] bg-slate-950 aspect-video shadow-inner group">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover block"
        />

        {!isLiveStreamPlaying && (
          <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center text-slate-200 p-4 text-center">
            <Video className="h-8 w-8 text-[#F28C00] animate-pulse mb-2" />
            <p className="text-xs font-semibold">Connecting Live Camera Stream...</p>
            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
              {cam.name} • {cam.ipAddress || cam.ip_address}
            </p>
          </div>
        )}

        <div className="absolute bottom-1.5 left-1.5 right-1.5 bg-black/75 backdrop-blur-xs px-2 py-1 rounded text-[10px] text-white flex justify-between items-center">
          {cam.isANPR ? (
            <>
              <span className="font-mono text-emerald-400 font-bold">
                {cam.location}
              </span>
              <span className="text-slate-300 font-mono">
                {isLiveStreamPlaying ? 'LIVE • RTSP' : 'CONNECTING'}
              </span>
            </>
          ) : (
            <>
              <span className="font-mono text-amber-300 font-bold">
                {cam.location} • {(currentWeight.weight / 1000).toFixed(2)} MT
              </span>
              <span
                className={`font-mono text-[10px] font-bold ${
                  currentWeight.stable ? 'text-emerald-400' : 'text-amber-400 animate-pulse'
                }`}
              >
                {currentWeight.stable
                  ? `${currentWeight.weight.toLocaleString()} KG (STABLE)`
                  : `${currentWeight.weight.toLocaleString()} KG (MOTION)`}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
});

const Weighbridge = () => {
  const { currentWeight } = useWeighbridge();
  const { cameras, initialized: camerasInitialized, effectivePlantId } = useGateCameras();
  const { activePlant } = useAuth();

  const [vehicleNumber, setVehicleNumber] = useState<string>("");
  const [isCheckingFtp, setIsCheckingFtp] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [autoDetectedState, setAutoDetectedState] = useState<{
    suggestedDirection: 'in' | 'out';
    reason: string;
    plantName?: string;
  } | null>(null);
  const [selectedDirection, setSelectedDirection] = useState<'in' | 'out'>('in');
  const [directionOverridden, setDirectionOverridden] = useState(false);

  // Selected camera view: 'all' | <device_id>
  const [selectedCamera, setSelectedCamera] = useState<string>('all');

  // FTP Evidence state for latest Entry Gate snapshot
  const [ftpEvidence, setFtpEvidence] = useState<{
    plate: string;
    filename: string;
    imageUrl: string;
    timestamp: string;
    remotePath?: string;
  } | null>(null);
  const lastAutoPlateRef = useRef<string>("");

  // Registry of frame capture callbacks from camera cards
  const captureMapRef = useRef<Record<string, () => string>>({});
  const registerCapture = useCallback((camId: string, fn: () => string) => {
    captureMapRef.current[camId] = fn;
  }, []);

  const lastDetectedFilenameRef = useRef<string | null>(null);
  const hasAlertedMatchRef = useRef<string | null>(null);

  // Reset selected camera if plant cameras change and selected ID is no longer present
  useEffect(() => {
    if (selectedCamera !== 'all' && !cameras.some((c) => c.id === selectedCamera)) {
      setSelectedCamera('all');
    }
  }, [cameras, selectedCamera]);

  // Resolve API image URLs
  const resolveImageUrl = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
      return url;
    }
    const backendBase = (import.meta.env.VITE_API_URL || '/api').replace(/\/api$/, '');
    const full = `${backendBase}${url.startsWith('/') ? '' : '/'}${url}`;
    const token = getAuthStorage()?.getItem('rmc_auth_token');
    if (token && full.includes('/api/') && !full.includes('token=')) {
      return `${full}${full.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    }
    return full;
  };

  // Retrieve latest vehicle image & plate strictly from active plant's Entry Gate FTP folder
  const handleGetVehicleNumber = useCallback(async (isManual = true) => {
    if (!camerasInitialized) return;

    try {
      if (isManual) setIsCheckingFtp(true);
      const res = await api.getLatestFtpPlate({
        plantId: effectivePlantId,
        gateType: 'entry',
      });

      if (res && res.success && res.filename) {
        const fullImg = resolveImageUrl(res.imageUrl);
        const timeStr = res.lastModified ? new Date(res.lastModified).toLocaleTimeString() : new Date().toLocaleTimeString();
        const storedPath = res.remotePath || res.filename;
        const matchKey = `${res.plate || ''}_${storedPath}`;
        const isNewMatch = hasAlertedMatchRef.current !== matchKey;

        lastDetectedFilenameRef.current = storedPath;

        const newEvidence = {
          plate: res.plate || '',
          filename: res.filename,
          imageUrl: fullImg || res.imageUrl || '',
          timestamp: timeStr,
          remotePath: storedPath,
        };

        setFtpEvidence(newEvidence);
        if (res.plate) {
          lastAutoPlateRef.current = res.plate;
          setVehicleNumber(res.plate);
        } else if (isNewMatch && lastAutoPlateRef.current) {
          setVehicleNumber((prev) => (prev === lastAutoPlateRef.current ? '' : prev));
          lastAutoPlateRef.current = '';
        }

        // Show the alert ONLY ONCE after matching this vehicle/evidence
        if (isNewMatch) {
          hasAlertedMatchRef.current = matchKey;
          toast.success(
            res.plate
              ? `Vehicle Number Retrieved: ${res.plate}`
              : `Latest Entry Gate FTP Photo Loaded`,
            {
              description: `Stored in ${storedPath}`,
              duration: 3500,
            }
          );
        }
      } else {
        setFtpEvidence(null);
        if (isManual) {
          toast.info("No incoming vehicle images found in this plant's Entry Gate FTP folder yet.");
        }
      }
    } catch (err: any) {
      if (isManual) {
        toast.error('Vehicle Number Check Error: ' + (err.message || 'Failed to read FTP'));
      }
    } finally {
      if (isManual) setIsCheckingFtp(false);
    }
  }, [camerasInitialized, effectivePlantId]);

  // Auto-detect suggested IN or OUT state whenever vehicle plate or plant changes
  useEffect(() => {
    setDirectionOverridden(false);
    const cleanPlate = vehicleNumber.trim().toUpperCase();
    const timer = setTimeout(() => {
      api.getVehicleGateState({
        plantId: effectivePlantId !== 'all' ? effectivePlantId : cameras[0]?.plantId,
        vehicleRegNo: cleanPlate,
        latestGateType: cameras.find((c) => c.id === selectedCamera)?.rawLocation || '',
      })
        .then((res) => {
          setAutoDetectedState({
            suggestedDirection: res.suggestedDirection,
            reason: res.reason,
            plantName: res.plantName,
          });
          setSelectedDirection(res.suggestedDirection);
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [vehicleNumber, effectivePlantId, cameras, selectedCamera]);

  // Capture Vehicles: stores Entry Gate & Exit Gate photos directly in respective Plant FTP folders & logs IN/OUT
  const handleCaptureVehicles = async () => {
    if (cameras.length === 0) {
      toast.error("No cameras assigned to this plant", {
        description: "Super Admin can assign cameras to this plant in Device Config.",
      });
      return;
    }

    setIsCapturing(true);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const currentPlate = vehicleNumber.trim().toUpperCase() || ftpEvidence?.plate?.trim().toUpperCase() || "UNVERIFIED";

    const angleForCamera = (cam: PlantCameraFeed, idx: number) => {
      if (cam.isANPR || cam.rawLocation === 'entry') return 'front';
      if (cam.rawLocation === 'exit' || cam.rawLocation === 'weighbridge') return idx === 0 ? 'front' : 'back';
      return idx === 0 ? 'front' : idx === 1 ? 'back' : 'top';
    };

    const fetchServerSnapshot = async (camId: string): Promise<string> => {
      try {
        const snapUrl = resolveImageUrl(`/api/cameras/${encodeURIComponent(camId)}/snapshot?fresh=1`);
        if (!snapUrl) return "";
        const resp = await fetch(snapUrl);
        if (!resp.ok) return "";
        const blob = await resp.blob();
        return await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : "");
          reader.onerror = () => resolve("");
          reader.readAsDataURL(blob);
        });
      } catch {
        return "";
      }
    };

    try {
      const uploadMetaQueue: Array<{
        cameraId: string;
        cameraName: string;
        plantId?: string;
        gateType: string;
        angle: string;
        filename: string;
      }> = [];

      const frameResults = await Promise.all(
        cameras.map(async (cam, idx) => {
          const angle = angleForCamera(cam, idx);
          const labelPrefix = angle === 'front' ? 'Front' : angle === 'back' ? 'Back' : 'Top';
          const gateTag = (cam.rawLocation || cam.location || 'entry').toLowerCase().includes('exit') || (cam.rawLocation || '').toLowerCase() === 'weighbridge'
            ? 'ExitGate'
            : 'EntryGate';
          const filePrefix = currentPlate === 'UNVERIFIED' ? 'CAPTURE' : currentPlate;
          const filename = `${filePrefix}_${gateTag}_${labelPrefix}_${cam.id}_${timestamp}.jpg`;
          const getImg = captureMapRef.current[cam.id];
          let imgData = getImg ? getImg() : "";
          if (!imgData) {
            imgData = await fetchServerSnapshot(cam.id);
          }
          if (!imgData && cam.isANPR && ftpEvidence?.imageUrl) {
            imgData = ftpEvidence.imageUrl;
          }
          return { cam, angle, filename, imgData };
        })
      );

      const uploadPromises: Promise<any>[] = [];
      for (const item of frameResults) {
        if (!item.imgData) continue;
        const gateLocation = item.cam.rawLocation || item.cam.location || 'entry';
        uploadMetaQueue.push({
          cameraId: item.cam.id,
          cameraName: item.cam.name,
          plantId: item.cam.plantId,
          gateType: gateLocation,
          angle: item.angle,
          filename: item.filename,
        });
        uploadPromises.push(
          api.uploadToFtp({
            image: item.imgData,
            filename: item.filename,
            targetUser: 'demo',
            vehicleRegNo: currentPlate,
            angle: item.angle,
            weight: currentWeight.weight,
            cameraId: item.cam.id,
            plantId: item.cam.plantId,
            cameraName: item.cam.name,
            cameraIp: item.cam.ipAddress || item.cam.ip_address || '192.168.0.100',
            gateType: gateLocation,
          }).catch(err => {
            console.warn(`${item.cam.name} FTP upload warning:`, err);
            return null;
          })
        );
      }

      const uploadResults = await Promise.allSettled(uploadPromises);
      let uploadedCount = 0;
      const uploadedRecords: Array<{
        cameraId?: string;
        cameraName?: string;
        plantId?: string;
        gateType?: string;
        angle?: string;
        filename?: string;
        remotePath?: string;
        ftpUrl?: string;
        httpProxyUrl?: string;
      }> = [];

      uploadResults.forEach((res, idx) => {
        if (res.status === 'fulfilled' && res.value?.remotePath) {
          uploadedCount++;
          uploadedRecords.push({
            cameraId: uploadMetaQueue[idx]?.cameraId,
            cameraName: uploadMetaQueue[idx]?.cameraName,
            plantId: uploadMetaQueue[idx]?.plantId,
            gateType: uploadMetaQueue[idx]?.gateType,
            angle: uploadMetaQueue[idx]?.angle,
            filename: res.value.filename || uploadMetaQueue[idx]?.filename,
            remotePath: res.value.remotePath,
            ftpUrl: res.value.ftpUrl,
            httpProxyUrl: res.value.httpProxyUrl,
          });
        }
      });

      if (uploadedCount > 0) {
        const targetPlantId = effectivePlantId !== 'all' ? effectivePlantId : uploadedRecords[0]?.plantId;
        let detectedDir: 'in' | 'out' = autoDetectedState?.suggestedDirection || 'in';
        let resolvedPlantName = activePlant?.id !== 'all' ? activePlant?.name : autoDetectedState?.plantName;

        try {
          const stateRes = await api.getVehicleGateState({
            plantId: targetPlantId,
            vehicleRegNo: currentPlate,
            latestGateType: uploadedRecords[0]?.gateType || '',
          });
          detectedDir = stateRes.suggestedDirection;
          resolvedPlantName = stateRes.plantName || resolvedPlantName;
        } catch {
          // keep fallback auto-detection
        }

        const finalDirection: 'in' | 'out' = directionOverridden ? selectedDirection : detectedDir;
        try {
          const eventRes = await api.recordWeighbridgeCaptureEvent({
            plantId: targetPlantId,
            plantName: resolvedPlantName,
            vehicleRegNo: currentPlate,
            direction: finalDirection,
            weightKg: currentWeight.weight || null,
            capturedPhotos: uploadedRecords,
          });
          setDirectionOverridden(false);
          if (eventRes?.success) {
            api.getVehicleGateState({
              plantId: targetPlantId,
              vehicleRegNo: currentPlate,
            }).then((res) => {
              setAutoDetectedState({
                suggestedDirection: res.suggestedDirection,
                reason: res.reason,
                plantName: res.plantName,
              });
              setSelectedDirection(res.suggestedDirection);
            }).catch(() => {});
          }
        } catch (evErr: any) {
          console.warn('Movement log notice:', evErr?.message);
        }

        toast.success(`Stored ${uploadedCount} Photo(s) in Plant FTP`, {
          description: 'Photos saved to their respective plant gate folders.',
          duration: 3000,
        });
      } else {
        toast.error("FTP Upload Failed: Could not store captured image(s) in plant FTP folder.");
      }
    } catch (err: any) {
      toast.error("Capture Warning: " + (err.message || "Failed to upload to FTP location"));
    } finally {
      setIsCapturing(false);
    }
  };



  // Poll camera FTP for vehicle plate on initial load
  useEffect(() => {
    handleGetVehicleNumber(false);
    const interval = setInterval(() => handleGetVehicleNumber(false), 5000);
    return () => clearInterval(interval);
  }, [handleGetVehicleNumber]);

  const handleImageError = () => {
    if (ftpEvidence && ftpEvidence.imageUrl.startsWith('/api')) {
      const fallbackBase = import.meta.env.VITE_API_URL
        ? import.meta.env.VITE_API_URL.replace(/\/api$/, '')
        : import.meta.env.DEV
        ? 'http://localhost:3001'
        : '';
      if (fallbackBase) {
        const fallbackUrl = `${fallbackBase}${ftpEvidence.imageUrl}`;
        if (ftpEvidence.imageUrl !== fallbackUrl) {
          setFtpEvidence(prev => prev ? { ...prev, imageUrl: fallbackUrl } : null);
        }
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* ===================== CAMERAS IMAGE FEEDS & VEHICLE TELEMETRY CAPTURES ===================== */}
      <div className="border border-[#bca182] bg-[#fdf9f4] p-4 sm:p-5 rounded-md shadow-sm space-y-4">
        {/* Header Bar: Title on the left, Camera 1, 2, 3 buttons on the right */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#d6c4ae] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded bg-slate-900 text-white shadow-xs">
              <Camera className="h-4 w-4" />
            </div>
            <h2 className="font-bold text-sm sm:text-base uppercase tracking-wide text-slate-900">
              Live Cameras Image Feeds & Vehicle Telemetry Captures
            </h2>
          </div>

          {/* Camera Selection Buttons for ONLY this plant's cameras */}
          <div className="flex flex-wrap items-center gap-1.5">
            {cameras.length > 1 && (
              <Button
                type="button"
                size="sm"
                variant={selectedCamera === 'all' ? 'default' : 'outline'}
                onClick={() => setSelectedCamera('all')}
                className={`h-8 text-xs font-semibold cursor-pointer shadow-xs ${
                  selectedCamera === 'all'
                    ? 'bg-[#263746] text-white hover:bg-[#1E2C38]'
                    : 'bg-white text-[#263746] border-[#E2E8F0] hover:bg-[#F3F5F7]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5 mr-1.5" />
                <span>All Cameras ({cameras.length})</span>
              </Button>
            )}

            {cameras.map((cam, idx) => (
              <Button
                key={cam.id}
                type="button"
                size="sm"
                variant={selectedCamera === cam.id ? 'default' : 'outline'}
                onClick={() => setSelectedCamera(cam.id)}
                className={`h-8 text-xs font-semibold cursor-pointer shadow-xs ${
                  selectedCamera === cam.id
                    ? 'bg-[#263746] text-white hover:bg-[#1E2C38]'
                    : 'bg-white text-[#263746] border-[#E2E8F0] hover:bg-[#F3F5F7]'
                }`}
              >
                {cam.isANPR ? (
                  <Video className="h-3.5 w-3.5 mr-1.5 text-emerald-600" />
                ) : (
                  <Scale className="h-3.5 w-3.5 mr-1.5 text-blue-600" />
                )}
                <span>{cam.name || `Camera ${idx + 1}`}</span>
              </Button>
            ))}
          </div>
        </div>

        {/* Camera Feeds Display: Strictly scoped to active plant's camera_devices */}
        {!camerasInitialized ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            Loading cameras for {activePlant?.id === 'all' ? 'All Plants' : (activePlant?.name || 'plant')}...
          </div>
        ) : cameras.length === 0 ? (
          <div className="border border-dashed border-[#c8aa86] rounded-lg p-10 text-center bg-white/70">
            <Camera className="h-10 w-10 mx-auto mb-3 text-slate-400" />
            <p className="text-sm font-semibold text-slate-800">
              No Cameras Assigned to {activePlant?.id === 'all' ? 'Any Plant' : (activePlant?.name || 'This Plant')}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Super Admin can register or assign cameras to this plant in Device Config.
            </p>
          </div>
        ) : (
          <div
            className={
              selectedCamera === 'all' && cameras.length > 1
                ? cameras.length === 2
                  ? 'grid grid-cols-1 md:grid-cols-2 gap-3.5'
                  : 'grid grid-cols-1 md:grid-cols-3 gap-3.5'
                : 'flex flex-col items-center'
            }
          >
            {cameras.map((cam, idx) => (
              <WeighbridgeCameraCard
                key={cam.id}
                cam={cam}
                idx={idx}
                isVisible={selectedCamera === 'all' || selectedCamera === cam.id}
                isSingleFocused={selectedCamera === cam.id || cameras.length === 1}
                currentWeight={currentWeight}
                onRegisterCapture={registerCapture}
              />
            ))}
          </div>
        )}

        {/* ===================== ACTION BUTTONS: MOVED BELOW CAMERA LIST IN BIGGER SIZE ===================== */}
        <div className="pt-2">
          <div className="bg-white/95 p-4 sm:p-5 rounded-lg border border-[#c8aa86] shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
            {/* Recent Entry Gate FTP Snapshot + Active Vehicle Registration Number */}
            <div className="flex flex-wrap items-center gap-3.5">
              {ftpEvidence?.imageUrl ? (
                <div
                  onClick={() => setPreviewImage(ftpEvidence.imageUrl)}
                  title="Click to enlarge latest Entry Gate FTP photo"
                  className="relative w-32 sm:w-40 aspect-video rounded-md overflow-hidden border border-[#bca182] bg-slate-900 shadow-xs cursor-pointer group shrink-0"
                >
                  <img
                    src={ftpEvidence.imageUrl}
                    alt={ftpEvidence.plate || 'Recent Entry Gate Vehicle'}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    onError={handleImageError}
                  />
                  <div className="absolute bottom-0 inset-x-0 bg-black/75 px-1.5 py-0.5 flex items-center justify-between text-[9px] text-white font-mono">
                    <span className="text-emerald-400 font-bold truncate">
                      {ftpEvidence.plate || 'ENTRY FTP'}
                    </span>
                    <span className="text-slate-300 shrink-0">{ftpEvidence.timestamp}</span>
                  </div>
                </div>
              ) : (
                <div className="h-11 w-11 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-700 shrink-0">
                  <Truck className="h-6 w-6" />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="wb-vehicle-plate" className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                  Vehicle Number (Entry Gate FTP)
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    id="wb-vehicle-plate"
                    type="text"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="Awaiting Entry Plate"
                    className="font-mono text-base sm:text-lg font-bold text-slate-900 tracking-wider uppercase bg-[#F3F5F7] border border-[#E2E8F0] focus:border-[#F28C00] focus:outline-none rounded-md px-3 py-1.5 w-44"
                  />
                </div>
              </div>
            </div>

            {/* Auto-Detected Status + Editable IN / OUT Toggle & Capture Vehicle View Button */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div
                className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F3F5F7] text-xs"
                title={autoDetectedState?.reason || 'Auto-detected direction; click IN or OUT to edit before capture'}
              >
                <span className="text-[#64748B] font-medium">
                  Auto-Detected:{' '}
                  <strong className="text-[#263746]">
                    {autoDetectedState?.suggestedDirection === 'out' ? 'OUT' : 'IN'}
                  </strong>
                </span>
                <div className="flex items-center rounded-md bg-white border border-[#E2E8F0] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDirection('in');
                      setDirectionOverridden(true);
                    }}
                    className={`px-2.5 py-1 rounded font-bold text-xs transition-colors cursor-pointer ${
                      selectedDirection === 'in'
                        ? 'bg-[#263746] text-white shadow-xs'
                        : 'text-[#64748B] hover:text-[#263746]'
                    }`}
                  >
                    IN
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDirection('out');
                      setDirectionOverridden(true);
                    }}
                    className={`px-2.5 py-1 rounded font-bold text-xs transition-colors cursor-pointer ${
                      selectedDirection === 'out'
                        ? 'bg-[#F28C00] text-white shadow-xs'
                        : 'text-[#64748B] hover:text-[#263746]'
                    }`}
                  >
                    OUT
                  </button>
                </div>
              </div>

              {/* Button: Capture Vehicle View (Uploads Entry & Exit Gate photos into respective Plant FTP folders, then prompts Confirm IN / OUT) */}
              <Button
                type="button"
                size="lg"
                onClick={handleCaptureVehicles}
                disabled={isCapturing || cameras.length === 0}
                className="h-12 sm:h-13 px-6 text-sm sm:text-base font-bold bg-[#F28C00] hover:bg-[#D97C00] text-white shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2.5 cursor-pointer rounded-lg active:scale-98"
                title="Capture Entry Gate & Exit Gate camera photos to Plant FTP and confirm Vehicle IN or OUT"
              >
                <Camera className={`h-5 w-5 text-white ${isCapturing ? 'animate-pulse' : ''}`} />
                <span>{isCapturing ? 'Storing in Plant FTP...' : 'Capture Vehicle View'}</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Lightbox / Large Preview Modal */}
      {previewImage && (
        <div 
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setPreviewImage(null)}
        >
          <div 
            className="relative max-w-4xl w-full bg-slate-950 rounded-lg overflow-hidden border border-slate-700 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-3.5 border-b border-slate-800 bg-slate-900/90 text-white">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-emerald-400" />
                <span className="text-xs font-bold font-mono">
                  Vehicle Capture Evidence: {vehicleNumber} • {(currentWeight.weight / 1000).toFixed(2)} MT
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="text-slate-400 hover:text-white p-1 rounded"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-2 bg-black flex items-center justify-center">
              <img 
                src={previewImage} 
                alt="Enlarged Vehicle Telemetry Capture" 
                className="max-h-[75vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Weighbridge;
