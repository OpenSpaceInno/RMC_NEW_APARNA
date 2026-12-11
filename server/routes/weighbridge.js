import express from 'express';
import { pool } from '../db.js';
import { getCallerRbacContext } from '../security.js';

const router = express.Router();

export const formatSession = (row) => ({
  sessionId: row.session_id,
  vehicleRegNo: row.vehicle_reg_no,
  timestamp: row.timestamp,
  tareWeight: row.tare_weight !== null ? Number(row.tare_weight) : null,
  grossWeight: row.gross_weight !== null ? Number(row.gross_weight) : null,
  netWeight: row.net_weight !== null ? Number(row.net_weight) : null,
  driverName: row.driver_name,
  material: row.material,
  destination: row.destination,
  evidence: typeof row.evidence === 'string' ? JSON.parse(row.evidence) : (row.evidence || []),
  status: row.status,
  operatorId: row.operator_id,
  operatorName: row.operator_name
});

// GET /api/weighbridge/sessions
router.get('/sessions', async (req, res) => {
  try {
    const { status, limit = 50 } = req.query;
    let query = 'SELECT * FROM weighbridge_sessions WHERE 1=1';
    const params = [];
    if (status) { query += ' AND status = ?'; params.push(status); }
    query += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(Number(limit));

    const [rows] = await pool.query(query, params);
    res.json(rows.map(formatSession));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/weighbridge/sessions/start
router.post('/sessions/start', async (req, res) => {
  try {
    const s = req.body;
    const sessionId = s.sessionId || `WB-${Date.now()}`;
    await pool.query(
      `INSERT INTO weighbridge_sessions (session_id, vehicle_reg_no, tare_weight, gross_weight, net_weight, driver_name, material, destination, evidence, status, operator_id, operator_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sessionId, s.vehicleRegNo, s.tareWeight || null, s.grossWeight || null, s.netWeight || null,
        s.driverName || null, s.material || null, s.destination || null,
        JSON.stringify(s.evidence || []), s.status || 'tare', s.operatorId || 'OP001', s.operatorName || 'Scale Operator'
      ]
    );

    const [created] = await pool.query('SELECT * FROM weighbridge_sessions WHERE session_id = ?', [sessionId]);
    res.status(201).json(formatSession(created[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/weighbridge/sessions/:id/tare
router.post('/sessions/:id/tare', async (req, res) => {
  try {
    const { tareWeight, evidence } = req.body;
    await pool.query(
      `UPDATE weighbridge_sessions 
       SET tare_weight = ?, status = 'gross', evidence = ?
       WHERE session_id = ?`,
      [tareWeight, JSON.stringify(evidence || []), req.params.id]
    );
    const [updated] = await pool.query('SELECT * FROM weighbridge_sessions WHERE session_id = ?', [req.params.id]);
    res.json(formatSession(updated[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/weighbridge/sessions/:id/gross
router.post('/sessions/:id/gross', async (req, res) => {
  try {
    const { grossWeight, evidence, driverName, material, destination } = req.body;
    const [existing] = await pool.query('SELECT * FROM weighbridge_sessions WHERE session_id = ?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: 'Session not found' });

    const tare = Number(existing[0].tare_weight || 0);
    const gross = Number(grossWeight);
    const net = gross - tare;

    await pool.query(
      `UPDATE weighbridge_sessions 
       SET gross_weight = ?, net_weight = ?, status = 'completed', evidence = ?,
           driver_name = COALESCE(?, driver_name),
           material = COALESCE(?, material),
           destination = COALESCE(?, destination)
       WHERE session_id = ?`,
      [gross, net, JSON.stringify(evidence || []), driverName || null, material || null, destination || null, req.params.id]
    );

    // Create weigh slip automatically
    const slipNumber = `WS-${Date.now().toString().slice(-6)}`;
    await pool.query(
      `INSERT INTO weigh_slips (slip_number, session_id, vehicle_reg_no, tare_weight, gross_weight, net_weight, material, driver_name, destination, operator_name, evidence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        slipNumber, req.params.id, existing[0].vehicle_reg_no, tare, gross, net,
        material || existing[0].material || 'RMC Standard Mix',
        driverName || existing[0].driver_name || 'Driver',
        destination || existing[0].destination || 'Customer Site',
        existing[0].operator_name || 'Scale Operator',
        JSON.stringify(evidence || [])
      ]
    );

    const [updated] = await pool.query('SELECT * FROM weighbridge_sessions WHERE session_id = ?', [req.params.id]);
    res.json({
      session: formatSession(updated[0]),
      slipNumber
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/weighbridge/slips/:slipNumber
router.get('/slips/:slipNumber', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM weigh_slips WHERE slip_number = ?', [req.params.slipNumber]);
    if (rows.length === 0) return res.status(404).json({ error: 'Slip not found' });
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function parseJsonSafe(val) {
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

const formatMovement = (row) => ({
  id: row.id,
  plantId: row.plant_id,
  plantName: row.plant_name,
  vehicleRegNo: row.vehicle_reg_no,
  status: row.status,
  tripPattern: row.trip_pattern || null,
  entryTime: row.entry_time,
  exitTime: row.exit_time,
  entryWeightKg: row.entry_weight_kg !== null ? Number(row.entry_weight_kg) : null,
  exitWeightKg: row.exit_weight_kg !== null ? Number(row.exit_weight_kg) : null,
  entryPhotos: parseJsonSafe(row.entry_photos_json),
  exitPhotos: parseJsonSafe(row.exit_photos_json),
  operatorId: row.operator_id,
  operatorName: row.operator_name,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

async function resolvePlantInfo(requestedPlantId, requestedPlantName, photosList, ctx) {
  let resolvedPlantId = requestedPlantId && requestedPlantId !== 'all' ? requestedPlantId : null;
  if (!resolvedPlantId && Array.isArray(photosList) && photosList.length > 0) {
    const photoWithPlant = photosList.find((p) => p?.plantId && p.plantId !== 'all');
    if (photoWithPlant) {
      resolvedPlantId = photoWithPlant.plantId;
    } else if (photosList[0]?.cameraId) {
      const [camRows] = await pool.query(
        'SELECT plant_id FROM camera_devices WHERE device_id = ? OR id = ? LIMIT 1',
        [photosList[0].cameraId, photosList[0].cameraId]
      ).catch(() => [[]]);
      if (camRows && camRows.length > 0 && camRows[0].plant_id) {
        resolvedPlantId = camRows[0].plant_id;
      }
    }
  }
  if (!resolvedPlantId && ctx?.user?.plant_id && ctx.user.plant_id !== 'all') {
    resolvedPlantId = ctx.user.plant_id;
  }

  let resolvedPlantName = requestedPlantName || null;
  if (resolvedPlantId) {
    const [pRows] = await pool.query('SELECT id, name, code FROM plants WHERE id = ? LIMIT 1', [resolvedPlantId]).catch(() => [[]]);
    if (pRows && pRows.length > 0) {
      resolvedPlantId = pRows[0].id;
      resolvedPlantName = pRows[0].name || pRows[0].code;
    }
  }
  if (!resolvedPlantId) {
    const [firstPlant] = await pool.query('SELECT id, name, code FROM plants ORDER BY code ASC LIMIT 1').catch(() => [[]]);
    if (firstPlant && firstPlant.length > 0) {
      resolvedPlantId = firstPlant[0].id;
      resolvedPlantName = firstPlant[0].name || firstPlant[0].code;
    } else {
      resolvedPlantId = 'PL01';
      resolvedPlantName = resolvedPlantName || 'Default Plant';
    }
  }
  return {
    plantId: resolvedPlantId,
    plantName: resolvedPlantName || resolvedPlantId,
  };
}

// GET /api/weighbridge/movements
router.get('/movements', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const { plantId, status, limit = 50 } = req.query;
    let query = 'SELECT * FROM vehicle_gate_movements WHERE 1=1';
    const params = [];

    if (ctx && !ctx.hasAllPlantsAccess) {
      query += ' AND plant_id = ?';
      params.push(ctx.user.plant_id || 'PL01');
    } else if (plantId && plantId !== 'all') {
      query += ' AND plant_id = ?';
      params.push(plantId);
    }
    if (status && status !== 'all') {
      query += ' AND status = ?';
      params.push(status);
    }

    query += ' ORDER BY COALESCE(exit_time, entry_time, created_at) DESC LIMIT ?';
    params.push(Number(limit) || 50);

    const [rows] = await pool.query(query, params);
    res.json(rows.map(formatMovement));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/weighbridge/vehicle-state
// Auto-detects suggested IN or OUT direction for a vehicle at a plant so operator can confirm or override
router.get('/vehicle-state', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const { plantId, vehicleRegNo, latestGateType } = req.query;
    const normalizedVehicle = String(vehicleRegNo || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    const resolvedPlant = await resolvePlantInfo(plantId, null, [], ctx);

    if (!normalizedVehicle) {
      const gateSuggestsOut = String(latestGateType || '').toLowerCase().includes('exit');
      return res.json({
        plantId: resolvedPlant.plantId,
        plantName: resolvedPlant.plantName,
        vehicleRegNo: '',
        suggestedDirection: gateSuggestsOut ? 'out' : 'in',
        reason: gateSuggestsOut
          ? 'Auto-detected from Exit Gate camera (verify IN or OUT)'
          : 'New arrival / Entry Gate default (verify IN or OUT)',
        openMovement: null,
      });
    }

    const [openRows] = await pool.query(
      `SELECT * FROM vehicle_gate_movements
       WHERE plant_id = ? AND vehicle_reg_no = ? AND status IN ('in', 'out')
       ORDER BY updated_at DESC LIMIT 1`,
      [resolvedPlant.plantId, normalizedVehicle]
    );

    if (openRows && openRows.length > 0) {
      const open = openRows[0];
      if (open.status === 'in') {
        return res.json({
          plantId: resolvedPlant.plantId,
          plantName: resolvedPlant.plantName,
          vehicleRegNo: normalizedVehicle,
          suggestedDirection: 'out',
          reason: `Vehicle is currently IN at ${resolvedPlant.plantName}. Confirming OUT completes 1 trip (IN → OUT).`,
          openMovement: formatMovement(open),
        });
      }
      return res.json({
        plantId: resolvedPlant.plantId,
        plantName: resolvedPlant.plantName,
        vehicleRegNo: normalizedVehicle,
        suggestedDirection: 'in',
        reason: `Vehicle is currently OUT from ${resolvedPlant.plantName}. Confirming IN completes 1 trip (OUT → IN).`,
        openMovement: formatMovement(open),
      });
    }

    const gateSuggestsOut = String(latestGateType || '').toLowerCase().includes('exit');
    return res.json({
      plantId: resolvedPlant.plantId,
      plantName: resolvedPlant.plantName,
      vehicleRegNo: normalizedVehicle,
      suggestedDirection: gateSuggestsOut ? 'out' : 'in',
      reason: gateSuggestsOut
        ? `No open leg at ${resolvedPlant.plantName}. Suggested OUT from Exit Gate camera (or switch to IN).`
        : `No open leg at ${resolvedPlant.plantName}. Suggested IN arrival (or switch to OUT).`,
      openMovement: null,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/weighbridge/capture-event
// Records operator-confirmed IN or OUT capture. Pairs IN -> OUT OR OUT -> IN as 1 completed trip.
router.post('/capture-event', async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const {
      plantId: requestedPlantId,
      plantName: requestedPlantName,
      vehicleRegNo: rawVehicleNo,
      direction: rawDirection,
      movementMode = 'auto',
      weightKg = null,
      capturedPhotos = [],
      operatorId: bodyOpId,
      operatorName: bodyOpName,
    } = req.body || {};

    const normalizedVehicle = String(rawVehicleNo || 'UNVERIFIED')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    const photosList = Array.isArray(capturedPhotos) ? capturedPhotos : [];
    const { plantId: resolvedPlantId, plantName: resolvedPlantName } = await resolvePlantInfo(
      requestedPlantId,
      requestedPlantName,
      photosList,
      ctx
    );

    const opId = ctx?.user?.id || bodyOpId || 'OP001';
    const opName = ctx?.user?.name || bodyOpName || 'Weighbridge Operator';
    const numericWeight = weightKg !== null && weightKg !== undefined && !Number.isNaN(Number(weightKg))
      ? Number(weightKg)
      : null;

    // Look for any unpaired open movement ('in' or 'out') for this vehicle at this plant
    const [openRows] = await pool.query(
      `SELECT * FROM vehicle_gate_movements
       WHERE plant_id = ? AND vehicle_reg_no = ? AND status IN ('in', 'out')
       ORDER BY updated_at DESC LIMIT 1`,
      [resolvedPlantId, normalizedVehicle]
    );
    const openRow = openRows && openRows.length > 0 ? openRows[0] : null;

    // Determine confirmed direction: explicit 'in' / 'out' takes precedence over 'auto'
    let confirmDir = String(rawDirection || movementMode || 'auto').toLowerCase();
    if (confirmDir !== 'in' && confirmDir !== 'out') {
      if (openRow?.status === 'in') confirmDir = 'out';
      else confirmDir = 'in';
    }

    if (confirmDir === 'out') {
      // If vehicle was previously IN, pair IN -> OUT into 1 completed trip
      if (openRow && openRow.status === 'in') {
        await pool.query(
          `UPDATE vehicle_gate_movements
           SET status = 'completed',
               trip_pattern = 'IN -> OUT',
               exit_time = NOW(),
               exit_weight_kg = ?,
               exit_photos_json = ?,
               operator_id = ?,
               operator_name = ?,
               plant_name = ?
           WHERE id = ?`,
          [numericWeight, JSON.stringify(photosList), opId, opName, resolvedPlantName, openRow.id]
        );
        const [updated] = await pool.query('SELECT * FROM vehicle_gate_movements WHERE id = ?', [openRow.id]);
        return res.json({
          success: true,
          action: 'out',
          tripCompleted: true,
          tripPattern: 'IN -> OUT',
          movement: formatMovement(updated[0]),
        });
      }

      // Otherwise start a new open OUT leg (awaiting return IN to complete OUT -> IN trip)
      const movOutId = `MOV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      await pool.query(
        `INSERT INTO vehicle_gate_movements (
          id, plant_id, plant_name, vehicle_reg_no, status, trip_pattern,
          entry_time, exit_time, entry_weight_kg, exit_weight_kg,
          entry_photos_json, exit_photos_json, operator_id, operator_name
        ) VALUES (?, ?, ?, ?, 'out', NULL, NULL, NOW(), NULL, ?, '[]', ?, ?, ?)`,
        [movOutId, resolvedPlantId, resolvedPlantName, normalizedVehicle, numericWeight, JSON.stringify(photosList), opId, opName]
      );
      const [createdOut] = await pool.query('SELECT * FROM vehicle_gate_movements WHERE id = ?', [movOutId]);
      return res.status(201).json({
        success: true,
        action: 'out',
        tripCompleted: false,
        tripPattern: null,
        movement: formatMovement(createdOut[0]),
      });
    }

    // confirmDir === 'in': if vehicle was previously OUT, pair OUT -> IN into 1 completed trip
    if (openRow && openRow.status === 'out') {
      await pool.query(
        `UPDATE vehicle_gate_movements
         SET status = 'completed',
             trip_pattern = 'OUT -> IN',
             entry_time = NOW(),
             entry_weight_kg = ?,
             entry_photos_json = ?,
             operator_id = ?,
             operator_name = ?,
             plant_name = ?
         WHERE id = ?`,
        [numericWeight, JSON.stringify(photosList), opId, opName, resolvedPlantName, openRow.id]
      );
      const [updated] = await pool.query('SELECT * FROM vehicle_gate_movements WHERE id = ?', [openRow.id]);
      return res.json({
        success: true,
        action: 'in',
        tripCompleted: true,
        tripPattern: 'OUT -> IN',
        movement: formatMovement(updated[0]),
      });
    }

    // Otherwise start a new open IN leg (awaiting exit OUT to complete IN -> OUT trip)
    const movId = `MOV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    await pool.query(
      `INSERT INTO vehicle_gate_movements (
        id, plant_id, plant_name, vehicle_reg_no, status, trip_pattern,
        entry_time, exit_time, entry_weight_kg, exit_weight_kg,
        entry_photos_json, exit_photos_json, operator_id, operator_name
      ) VALUES (?, ?, ?, ?, 'in', NULL, NOW(), NULL, ?, NULL, ?, '[]', ?, ?)`,
      [movId, resolvedPlantId, resolvedPlantName, normalizedVehicle, numericWeight, JSON.stringify(photosList), opId, opName]
    );
    const [createdIn] = await pool.query('SELECT * FROM vehicle_gate_movements WHERE id = ?', [movId]);
    res.status(201).json({
      success: true,
      action: 'in',
      tripCompleted: false,
      tripPattern: null,
      movement: formatMovement(createdIn[0]),
    });
  } catch (error) {
    console.error('Weighbridge capture-event error:', error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
