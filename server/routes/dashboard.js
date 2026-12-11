import express from 'express';
import { pool } from '../db.js';
import { getCallerRbacContext } from '../security.js';

const router = express.Router();

function parsePhotosJson(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function buildDateFilter(dateRange, column = 'COALESCE(m.entry_time, m.exit_time, m.created_at)') {
  switch (String(dateRange || 'all').toLowerCase()) {
    case 'today':
      return `DATE(${column}) = CURDATE()`;
    case '7d':
      return `${column} >= DATE_SUB(NOW(), INTERVAL 7 DAY)`;
    case '30d':
      return `${column} >= DATE_SUB(NOW(), INTERVAL 30 DAY)`;
    default:
      return '1=1';
  }
}

// GET /api/dashboard/admin-summary
// Query params: ?plantId=all|<id>&dateRange=today|7d|30d|all
router.get('/admin-summary', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    if (!ctx || (!ctx.isSuperAdmin && String(ctx.role?.id || '').toLowerCase() !== 'admin')) {
      return res.status(403).json({ error: 'Dashboard access is restricted to Super Admin and Admin roles.' });
    }

    const allowedComponents = {
      kpiSummary: ctx.isSuperAdmin || ctx.hasPermission('dashboard:kpi_summary'),
      plantChart: ctx.isSuperAdmin || ctx.hasPermission('dashboard:plant_chart'),
      plantTable: ctx.isSuperAdmin || ctx.hasPermission('dashboard:plant_table'),
      vehicleTrips: ctx.isSuperAdmin || ctx.hasPermission('dashboard:vehicle_trips'),
      recentCaptures: ctx.isSuperAdmin || ctx.hasPermission('dashboard:recent_captures'),
    };

    const requestedPlantId = String(req.query.plantId || 'all').trim();
    const dateRange = String(req.query.dateRange || 'all').trim().toLowerCase();

    const canViewAllPlants = Boolean(ctx?.hasAllPlantsAccess);
    const effectivePlantId = canViewAllPlants
      ? (requestedPlantId || 'all')
      : (ctx?.user?.plant_id && ctx.user.plant_id !== 'all' ? ctx.user.plant_id : 'PL01');

    const isAllPlantsScope = effectivePlantId === 'all';
    const dateClause = buildDateFilter(dateRange);

    const [plantRows] = isAllPlantsScope
      ? await pool.query('SELECT id, code, name, location, city, status FROM plants ORDER BY code ASC')
      : await pool.query('SELECT id, code, name, location, city, status FROM plants WHERE id = ? ORDER BY code ASC', [effectivePlantId]);

    const movementParams = [];
    let movementWhere = `WHERE ${dateClause}`;
    if (!isAllPlantsScope) {
      movementWhere += ' AND m.plant_id = ?';
      movementParams.push(effectivePlantId);
    }

    const [movementRows] = await pool.query(
      `SELECT m.*
       FROM vehicle_gate_movements m
       ${movementWhere}
       ORDER BY COALESCE(m.exit_time, m.entry_time, m.created_at) DESC`,
      movementParams
    );

    const plantMap = new Map();
    for (const p of plantRows) {
      plantMap.set(p.id, {
        plantId: p.id,
        plantCode: p.code,
        plantName: p.name,
        plantStatus: p.status || 'active',
        location: p.location || '',
        vehiclesCurrentlyIn: 0,
        vehiclesCurrentlyOut: 0,
        totalIn: 0,
        vehiclesOut: 0,
        completedTrips: 0,
        uniqueVehicleSet: new Set(),
        totalPhotos: 0,
        lastActivityAt: null,
      });
    }

    const plantVehicleMap = new Map();
    const globalVehicleMap = new Map();
    const uniqueVehiclesGlobal = new Set();
    let totalPhotosGlobal = 0;

    for (const m of movementRows) {
      const pId = m.plant_id || 'UNASSIGNED';
      const pName = m.plant_name || plantMap.get(pId)?.plantName || pId;
      const vNo = String(m.vehicle_reg_no || 'UNKNOWN').trim().toUpperCase();
      const entryPhotos = parsePhotosJson(m.entry_photos_json);
      const exitPhotos = parsePhotosJson(m.exit_photos_json);
      const photoCount = entryPhotos.length + exitPhotos.length;
      const isCurrentlyIn = m.status === 'in';
      const isCurrentlyOut = m.status === 'out';
      const isCompleted = m.status === 'completed';
      const hasInEvent = Boolean(m.entry_time) || isCurrentlyIn || isCompleted;
      const hasOutEvent = Boolean(m.exit_time) || isCurrentlyOut || isCompleted;
      const activityTs = m.exit_time || m.entry_time || m.created_at;

      if (!plantMap.has(pId)) {
        plantMap.set(pId, {
          plantId: pId,
          plantCode: pId,
          plantName: pName,
          plantStatus: 'active',
          location: '',
          vehiclesCurrentlyIn: 0,
          vehiclesCurrentlyOut: 0,
          totalIn: 0,
          vehiclesOut: 0,
          completedTrips: 0,
          uniqueVehicleSet: new Set(),
          totalPhotos: 0,
          lastActivityAt: null,
        });
      }

      const pStat = plantMap.get(pId);
      if (hasInEvent) pStat.totalIn += 1;
      if (hasOutEvent) pStat.vehiclesOut += 1;
      if (isCurrentlyIn) pStat.vehiclesCurrentlyIn += 1;
      if (isCurrentlyOut) pStat.vehiclesCurrentlyOut += 1;
      if (isCompleted) pStat.completedTrips += 1;
      pStat.uniqueVehicleSet.add(vNo);
      pStat.totalPhotos += photoCount;
      if (activityTs && (!pStat.lastActivityAt || new Date(activityTs) > new Date(pStat.lastActivityAt))) {
        pStat.lastActivityAt = activityTs;
      }

      uniqueVehiclesGlobal.add(vNo);
      totalPhotosGlobal += photoCount;

      const pvKey = `${pId}::${vNo}`;
      if (!plantVehicleMap.has(pvKey)) {
        plantVehicleMap.set(pvKey, {
          plantId: pId,
          plantName: pName,
          vehicleRegNo: vNo,
          inCount: 0,
          outCount: 0,
          completedTrips: 0,
          currentlyInCount: 0,
          currentlyOutCount: 0,
          currentStatus: 'completed',
          lastEntryTime: null,
          lastExitTime: null,
          lastActivityTime: null,
          photoCount: 0,
        });
      }
      const pv = plantVehicleMap.get(pvKey);
      if (hasInEvent) pv.inCount += 1;
      if (hasOutEvent) pv.outCount += 1;
      if (isCurrentlyIn) {
        pv.currentlyInCount += 1;
        pv.currentStatus = 'in';
      } else if (isCurrentlyOut && pv.currentStatus !== 'in') {
        pv.currentlyOutCount += 1;
        pv.currentStatus = 'out';
      }
      if (isCompleted) {
        pv.completedTrips += 1;
      }
      pv.photoCount += photoCount;
      if (m.entry_time && (!pv.lastEntryTime || new Date(m.entry_time) > new Date(pv.lastEntryTime))) {
        pv.lastEntryTime = m.entry_time;
      }
      if (m.exit_time && (!pv.lastExitTime || new Date(m.exit_time) > new Date(pv.lastExitTime))) {
        pv.lastExitTime = m.exit_time;
      }
      if (activityTs && (!pv.lastActivityTime || new Date(activityTs) > new Date(pv.lastActivityTime))) {
        pv.lastActivityTime = activityTs;
      }

      if (!globalVehicleMap.has(vNo)) {
        globalVehicleMap.set(vNo, {
          vehicleRegNo: vNo,
          plantNamesSet: new Set(),
          inCount: 0,
          outCount: 0,
          completedTrips: 0,
          currentlyInCount: 0,
          currentlyOutCount: 0,
          currentStatus: 'completed',
          lastEntryTime: null,
          lastExitTime: null,
          lastActivityTime: null,
          photoCount: 0,
        });
      }
      const gv = globalVehicleMap.get(vNo);
      gv.plantNamesSet.add(pName);
      if (hasInEvent) gv.inCount += 1;
      if (hasOutEvent) gv.outCount += 1;
      if (isCurrentlyIn) {
        gv.currentlyInCount += 1;
        gv.currentStatus = 'in';
      } else if (isCurrentlyOut && gv.currentStatus !== 'in') {
        gv.currentlyOutCount += 1;
        gv.currentStatus = 'out';
      }
      if (isCompleted) {
        gv.completedTrips += 1;
      }
      gv.photoCount += photoCount;
      if (m.entry_time && (!gv.lastEntryTime || new Date(m.entry_time) > new Date(gv.lastEntryTime))) {
        gv.lastEntryTime = m.entry_time;
      }
      if (m.exit_time && (!gv.lastExitTime || new Date(m.exit_time) > new Date(gv.lastExitTime))) {
        gv.lastExitTime = m.exit_time;
      }
      if (activityTs && (!gv.lastActivityTime || new Date(activityTs) > new Date(gv.lastActivityTime))) {
        gv.lastActivityTime = activityTs;
      }
    }

    const plantWise = Array.from(plantMap.values()).map((p) => ({
      plantId: p.plantId,
      plantCode: p.plantCode,
      plantName: p.plantName,
      plantStatus: p.plantStatus,
      location: p.location,
      vehiclesCurrentlyIn: p.vehiclesCurrentlyIn,
      vehiclesCurrentlyOut: p.vehiclesCurrentlyOut,
      totalIn: p.totalIn,
      vehiclesOut: p.vehiclesOut,
      completedTrips: p.completedTrips,
      uniqueVehicles: p.uniqueVehicleSet.size,
      totalPhotos: p.totalPhotos,
      lastActivityAt: p.lastActivityAt,
    }));

    const summary = {
      totalPlants: plantRows.length,
      scopePlantId: effectivePlantId,
      dateRange,
      vehiclesCurrentlyIn: plantWise.reduce((sum, p) => sum + p.vehiclesCurrentlyIn, 0),
      vehiclesCurrentlyOut: plantWise.reduce((sum, p) => sum + p.vehiclesCurrentlyOut, 0),
      totalIn: plantWise.reduce((sum, p) => sum + p.totalIn, 0),
      vehiclesOut: plantWise.reduce((sum, p) => sum + p.vehiclesOut, 0),
      completedTrips: plantWise.reduce((sum, p) => sum + p.completedTrips, 0),
      uniqueVehicles: uniqueVehiclesGlobal.size,
      totalPhotos: totalPhotosGlobal,
    };

    const vehicleTripsByPlant = Array.from(plantVehicleMap.values()).sort(
      (a, b) => b.completedTrips - a.completedTrips || b.inCount - a.inCount || a.vehicleRegNo.localeCompare(b.vehicleRegNo)
    );

    const vehicleTripsTotal = Array.from(globalVehicleMap.values())
      .map((gv) => ({
        vehicleRegNo: gv.vehicleRegNo,
        plantsVisited: Array.from(gv.plantNamesSet),
        plantCount: gv.plantNamesSet.size,
        inCount: gv.inCount,
        outCount: gv.outCount,
        completedTrips: gv.completedTrips,
        currentlyInCount: gv.currentlyInCount,
        currentlyOutCount: gv.currentlyOutCount,
        currentStatus: gv.currentStatus,
        lastEntryTime: gv.lastEntryTime,
        lastExitTime: gv.lastExitTime,
        lastActivityTime: gv.lastActivityTime,
        photoCount: gv.photoCount,
      }))
      .sort((a, b) => b.completedTrips - a.completedTrips || b.inCount - a.inCount || a.vehicleRegNo.localeCompare(b.vehicleRegNo));

    const recentMovements = movementRows.slice(0, 20).map((m) => ({
      id: m.id,
      plantId: m.plant_id,
      plantName: m.plant_name,
      vehicleRegNo: m.vehicle_reg_no,
      status: m.status,
      tripPattern: m.trip_pattern || null,
      entryTime: m.entry_time,
      exitTime: m.exit_time,
      entryWeightKg: m.entry_weight_kg !== null ? Number(m.entry_weight_kg) : null,
      exitWeightKg: m.exit_weight_kg !== null ? Number(m.exit_weight_kg) : null,
      entryPhotos: parsePhotosJson(m.entry_photos_json),
      exitPhotos: parsePhotosJson(m.exit_photos_json),
      operatorId: m.operator_id,
      operatorName: m.operator_name,
    }));

    res.json({
      success: true,
      allowedComponents,
      summary: allowedComponents.kpiSummary
        ? summary
        : {
            totalPlants: plantRows.length,
            scopePlantId: effectivePlantId,
            dateRange,
            vehiclesCurrentlyIn: 0,
            vehiclesCurrentlyOut: 0,
            totalIn: 0,
            vehiclesOut: 0,
            completedTrips: 0,
            uniqueVehicles: 0,
            totalPhotos: 0,
          },
      plantWise: allowedComponents.plantChart || allowedComponents.plantTable ? plantWise : [],
      vehicleTripsByPlant: allowedComponents.vehicleTrips ? vehicleTripsByPlant : [],
      vehicleTripsTotal: allowedComponents.vehicleTrips ? vehicleTripsTotal : [],
      recentMovements: allowedComponents.recentCaptures ? recentMovements : [],
    });
  } catch (error) {
    console.error('Admin dashboard summary error:', error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
