import { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

export interface DashboardStats {
  activeVehicles: number;
  todayDispatches: number;
  pendingApprovals: number;
  activeAlerts: number;
  activeTrips: number;
  completedTrips: number;
  delayedTrips: number;
  baysAvailable: number;
  baysLoading: number;
  baysUnderMaintenance: number;
  totalBays: number;
  bayUtilization: number;
}

export interface OperationalData {
  hour: string;
  dispatches: number;
  loads: number;
  exits: number;
}

export interface BayUtilizationData {
  name: string;
  utilization: number;
  status: string;
}

export interface AdminDashboardSummary {
  totalPlants: number;
  scopePlantId: string;
  dateRange: string;
  vehiclesCurrentlyIn: number;
  vehiclesCurrentlyOut?: number;
  totalIn: number;
  vehiclesOut: number;
  completedTrips: number;
  uniqueVehicles: number;
  totalPhotos: number;
}

export interface PlantMovementStat {
  plantId: string;
  plantCode: string;
  plantName: string;
  plantStatus: string;
  location: string;
  vehiclesCurrentlyIn: number;
  vehiclesCurrentlyOut?: number;
  totalIn: number;
  vehiclesOut: number;
  completedTrips: number;
  uniqueVehicles: number;
  totalPhotos: number;
  lastActivityAt: string | null;
}

export interface VehiclePlantTripStat {
  plantId: string;
  plantName: string;
  vehicleRegNo: string;
  inCount: number;
  outCount: number;
  completedTrips: number;
  currentlyInCount: number;
  currentlyOutCount?: number;
  currentStatus: 'in' | 'out' | 'completed';
  lastEntryTime: string | null;
  lastExitTime: string | null;
  lastActivityTime: string | null;
  photoCount: number;
}

export interface VehicleTotalTripStat {
  vehicleRegNo: string;
  plantsVisited: string[];
  plantCount: number;
  inCount: number;
  outCount: number;
  completedTrips: number;
  currentlyInCount: number;
  currentlyOutCount?: number;
  currentStatus: 'in' | 'out' | 'completed';
  lastEntryTime: string | null;
  lastExitTime: string | null;
  lastActivityTime: string | null;
  photoCount: number;
}

export interface GateMovementPhoto {
  cameraId?: string;
  cameraName?: string;
  plantId?: string;
  gateType?: string;
  angle?: string;
  filename?: string;
  remotePath?: string;
  ftpUrl?: string;
  httpProxyUrl?: string;
}

export interface RecentGateMovement {
  id: string;
  plantId: string;
  plantName: string;
  vehicleRegNo: string;
  status: 'in' | 'out' | 'completed';
  tripPattern?: string | null;
  entryTime: string | null;
  exitTime: string | null;
  entryWeightKg: number | null;
  exitWeightKg: number | null;
  entryPhotos: GateMovementPhoto[];
  exitPhotos: GateMovementPhoto[];
  operatorId: string;
  operatorName: string;
}

export interface DashboardAllowedComponents {
  kpiSummary: boolean;
  plantChart: boolean;
  plantTable: boolean;
  vehicleTrips: boolean;
  recentCaptures: boolean;
}

export type DashboardDateRange = 'today' | '7d' | '30d' | 'all';

export const useDashboard = () => {
  const { user, activePlant, hasAllPlantsAccess, isSuperAdmin, hasPermission, reloadSession } = useAuth();
  const [dateRange, setDateRange] = useState<DashboardDateRange>('all');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const effectivePlantId = hasAllPlantsAccess
    ? activePlant?.id || 'all'
    : user?.plantId && user.plantId !== 'all'
    ? user.plantId
    : activePlant?.id || 'PL01';

  const [summary, setSummary] = useState<AdminDashboardSummary>({
    totalPlants: 0,
    scopePlantId: effectivePlantId,
    dateRange: 'all',
    vehiclesCurrentlyIn: 0,
    vehiclesCurrentlyOut: 0,
    totalIn: 0,
    vehiclesOut: 0,
    completedTrips: 0,
    uniqueVehicles: 0,
    totalPhotos: 0,
  });

  const [plantWise, setPlantWise] = useState<PlantMovementStat[]>([]);
  const [vehicleTripsByPlant, setVehicleTripsByPlant] = useState<VehiclePlantTripStat[]>([]);
  const [vehicleTripsTotal, setVehicleTripsTotal] = useState<VehicleTotalTripStat[]>([]);
  const [recentMovements, setRecentMovements] = useState<RecentGateMovement[]>([]);
  const [allowedComponents, setAllowedComponents] = useState<DashboardAllowedComponents>({
    kpiSummary: isSuperAdmin || hasPermission('dashboard:kpi_summary'),
    plantChart: isSuperAdmin || hasPermission('dashboard:plant_chart'),
    plantTable: isSuperAdmin || hasPermission('dashboard:plant_table'),
    vehicleTrips: isSuperAdmin || hasPermission('dashboard:vehicle_trips'),
    recentCaptures: isSuperAdmin || hasPermission('dashboard:recent_captures'),
  });

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res] = await Promise.all([
        api.getAdminDashboardSummary({
          plantId: effectivePlantId,
          dateRange,
        }),
        reloadSession().catch(() => {}),
      ]);
      if (res && res.success) {
        if (res.allowedComponents) {
          setAllowedComponents(res.allowedComponents);
        }
        setSummary(res.summary);
        setPlantWise(Array.isArray(res.plantWise) ? res.plantWise : []);
        setVehicleTripsByPlant(Array.isArray(res.vehicleTripsByPlant) ? res.vehicleTripsByPlant : []);
        setVehicleTripsTotal(Array.isArray(res.vehicleTripsTotal) ? res.vehicleTripsTotal : []);
        setRecentMovements(Array.isArray(res.recentMovements) ? res.recentMovements : []);
        setLastUpdated(new Date());
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard summary');
    } finally {
      setLoading(false);
    }
  }, [effectivePlantId, dateRange, reloadSession]);

  useEffect(() => {
    fetchDashboardData();
    const timer = setInterval(fetchDashboardData, 15000);
    return () => clearInterval(timer);
  }, [fetchDashboardData]);

  // Legacy compatibility shape (if referenced elsewhere)
  const stats: DashboardStats = {
    activeVehicles: summary.vehiclesCurrentlyIn,
    todayDispatches: summary.vehiclesOut,
    pendingApprovals: 0,
    activeAlerts: 0,
    activeTrips: summary.vehiclesCurrentlyIn,
    completedTrips: summary.completedTrips,
    delayedTrips: 0,
    baysAvailable: 0,
    baysLoading: 0,
    baysUnderMaintenance: 0,
    totalBays: 0,
    bayUtilization: 0,
  };

  return {
    summary,
    plantWise,
    vehicleTripsByPlant,
    vehicleTripsTotal,
    recentMovements,
    allowedComponents,
    dateRange,
    setDateRange,
    effectivePlantId,
    loading,
    error,
    lastUpdated,
    refresh: fetchDashboardData,
    stats,
    operationalData: [] as OperationalData[],
    bayUtilizationData: [] as BayUtilizationData[],
  };
};
