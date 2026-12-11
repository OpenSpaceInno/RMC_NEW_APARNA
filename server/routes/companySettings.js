import express from 'express';
import multer from 'multer';
import * as ftp from 'basic-ftp';
import { pool } from '../db.js';
import {
  encryptSecret,
  decryptSecret,
  maskSecret,
  isMaskedPlaceholder,
  requirePermission,
  getCallerRbacContext,
} from '../security.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max logo upload
});

function parseJsonObject(val) {
  if (!val) return {};
  if (typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function sanitizeWeighbridgeDefaults(rawDefaults) {
  const defaults = parseJsonObject(rawDefaults);
  const cloned = JSON.parse(JSON.stringify(defaults));
  if (cloned.ftp && typeof cloned.ftp === 'object' && cloned.ftp.password) {
    cloned.ftp.password = maskSecret(cloned.ftp.password);
  }
  return cloned;
}

function formatCompanySettings(row) {
  if (!row) return null;
  return {
    id: row.id,
    companyName: row.company_name || 'Aparna RMC Enterprise',
    firmName: row.firm_name || row.company_name || 'Aparna Ready Mix Concrete Pvt. Ltd.',
    plantName: row.plant_name || 'Plant 01 • Shamshabad Central',
    plantCode: row.plant_code || 'PLANT_001',
    tagline: row.tagline || '',
    logoUrl: row.logo_url || '',
    address: row.address || '',
    city: row.city || '',
    state: row.state || '',
    pincode: row.pincode || '',
    phone: row.phone || '',
    email: row.email || '',
    website: row.website || '',
    gstin: row.gstin || '',
    weighbridgeLicense: row.weighbridge_license || '',
    scaleModel: row.scale_model || '',
    scaleCapacity: row.scale_capacity || '',
    scaleDivision: row.scale_division || '',
    currency: row.currency || '₹',
    weighbridgeDefaults: sanitizeWeighbridgeDefaults(row.weighbridge_defaults),
    invoiceTerms: row.invoice_terms || '',
    weighSlipNotes: row.weigh_slip_notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// GET /api/company-settings (Public - used on /login for branding)
router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM company_settings WHERE id = 'default_company' LIMIT 1");
    if (rows.length === 0) {
      return res.json({
        id: 'default_company',
        companyName: 'Aparna RMC Enterprise',
        firmName: 'Aparna Ready Mix Concrete Pvt. Ltd.',
        plantName: 'Plant 01 • Shamshabad Central',
        plantCode: 'PLANT_001',
        tagline: 'Automated Gate-to-Exit RMC Operations',
        logoUrl: '',
        currency: '₹',
        weighbridgeDefaults: {},
      });
    }
    res.json(formatCompanySettings(rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/company-settings
router.put('/', requirePermission('settings:save', 'config:manage'), async (req, res) => {
  try {
    const ctx = req.rbac || (await getCallerRbacContext(req));
    const body = req.body || {};

    const [rows] = await pool.query("SELECT * FROM company_settings WHERE id = 'default_company' LIMIT 1");
    const existing = rows[0] || {};
    const existingDefaults = parseJsonObject(existing.weighbridge_defaults);

    let nextDefaults = existingDefaults;
    if (body.weighbridgeDefaults && typeof body.weighbridgeDefaults === 'object') {
      const incoming = JSON.parse(JSON.stringify(body.weighbridgeDefaults));
      if (incoming.ftp && typeof incoming.ftp === 'object') {
        const incomingPass = incoming.ftp.password;
        if (isMaskedPlaceholder(incomingPass)) {
          incoming.ftp.password = existingDefaults?.ftp?.password || '';
        } else {
          incoming.ftp.password = encryptSecret(incomingPass);
        }
      }
      nextDefaults = { ...existingDefaults, ...incoming };
    }

    const nextLogoUrl = body.logoUrl !== undefined && body.logoUrl !== '' ? body.logoUrl : (existing.logo_url || '');

    await pool.query(
      `INSERT INTO company_settings
       (id, company_name, firm_name, plant_name, plant_code, tagline, logo_url,
        address, city, state, pincode, phone, email, website, gstin, weighbridge_license,
        scale_model, scale_capacity, scale_division, currency, weighbridge_defaults,
        invoice_terms, weigh_slip_notes)
       VALUES ('default_company', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        company_name = VALUES(company_name),
        firm_name = VALUES(firm_name),
        plant_name = VALUES(plant_name),
        plant_code = VALUES(plant_code),
        tagline = VALUES(tagline),
        logo_url = VALUES(logo_url),
        address = VALUES(address),
        city = VALUES(city),
        state = VALUES(state),
        pincode = VALUES(pincode),
        phone = VALUES(phone),
        email = VALUES(email),
        website = VALUES(website),
        gstin = VALUES(gstin),
        weighbridge_license = VALUES(weighbridge_license),
        scale_model = VALUES(scale_model),
        scale_capacity = VALUES(scale_capacity),
        scale_division = VALUES(scale_division),
        currency = VALUES(currency),
        weighbridge_defaults = VALUES(weighbridge_defaults),
        invoice_terms = VALUES(invoice_terms),
        weigh_slip_notes = VALUES(weigh_slip_notes)`,
      [
        body.companyName ?? existing.company_name ?? 'Aparna RMC Enterprise',
        body.firmName ?? existing.firm_name ?? 'Aparna Ready Mix Concrete Pvt. Ltd.',
        body.plantName ?? existing.plant_name ?? 'Plant 01 • Shamshabad Central',
        body.plantCode ?? existing.plant_code ?? 'PLANT_001',
        body.tagline ?? existing.tagline ?? '',
        nextLogoUrl,
        body.address ?? existing.address ?? '',
        body.city ?? existing.city ?? '',
        body.state ?? existing.state ?? '',
        body.pincode ?? existing.pincode ?? '',
        body.phone ?? existing.phone ?? '',
        body.email ?? existing.email ?? '',
        body.website ?? existing.website ?? '',
        body.gstin ?? existing.gstin ?? '',
        body.weighbridgeLicense ?? existing.weighbridge_license ?? '',
        body.scaleModel ?? existing.scale_model ?? '',
        body.scaleCapacity ?? existing.scale_capacity ?? '',
        body.scaleDivision ?? existing.scale_division ?? '',
        body.currency ?? existing.currency ?? '₹',
        JSON.stringify(nextDefaults),
        body.invoiceTerms ?? existing.invoice_terms ?? '',
        body.weighSlipNotes ?? existing.weigh_slip_notes ?? '',
      ]
    );

    const performedBy = ctx?.user
      ? { id: ctx.user.id, name: ctx.user.name, role: ctx.role?.name || ctx.user.role_name }
      : { id: 'system', name: 'System', role: 'system' };
    await pool.query(
      `INSERT INTO audit_logs (id, module, action, entity_id, entity_type, performed_by, details, severity, user_id, user_name, status)
       VALUES (?, 'settings', 'UPDATE_COMPANY_SETTINGS', 'default_company', 'COMPANY_SETTINGS', ?, ?, 'info', ?, ?, 'SUCCESS')`,
      [
        `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        JSON.stringify(performedBy),
        `Updated company settings (${body.firmName || existing.firm_name || 'default_company'})`,
        performedBy.id,
        performedBy.name,
      ]
    ).catch(() => {});

    const [updated] = await pool.query("SELECT * FROM company_settings WHERE id = 'default_company' LIMIT 1");
    res.json({ success: true, settings: formatCompanySettings(updated[0]) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/company-settings/logo
router.post(
  '/logo',
  requirePermission('settings:save', 'settings:tab_branding', 'config:manage'),
  upload.single('logo'),
  async (req, res) => {
    try {
      let logoUrl = '';

      if (req.file) {
        const allowedMimes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'];
        if (!allowedMimes.includes(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported image format. Use PNG, JPEG, WEBP, or SVG.' });
        }
        const b64 = req.file.buffer.toString('base64');
        logoUrl = `data:${req.file.mimetype};base64,${b64}`;
      } else if (req.body?.logoUrl && typeof req.body.logoUrl === 'string') {
        const incoming = req.body.logoUrl.trim();
        if (incoming.startsWith('data:image/')) {
          if (incoming.length > 7 * 1024 * 1024) {
            return res.status(400).json({ error: 'Logo image exceeds maximum allowed size.' });
          }
          logoUrl = incoming;
        } else if (/^https?:\/\//i.test(incoming) || incoming.startsWith('/uploads/')) {
          logoUrl = incoming;
        } else {
          return res.status(400).json({ error: 'Invalid logoUrl format.' });
        }
      } else {
        return res.status(400).json({ error: 'No logo file or Data URL provided.' });
      }

      await pool.query(
        `INSERT INTO company_settings (id, logo_url) VALUES ('default_company', ?)
         ON DUPLICATE KEY UPDATE logo_url = VALUES(logo_url)`,
        [logoUrl]
      );

      res.json({ success: true, logoUrl });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// POST /api/company-settings/test-ftp
router.post('/test-ftp', requirePermission('settings:save', 'device:tab_ftp', 'config:manage'), async (req, res) => {
  const client = new ftp.Client(8000);
  client.ftp.verbose = false;
  try {
    const { host, port = 2121, username, password, remoteDir = '/', secure = false } = req.body || {};
    let resolvedPassword = password;

    if (isMaskedPlaceholder(password)) {
      const [rows] = await pool.query("SELECT weighbridge_defaults FROM company_settings WHERE id = 'default_company' LIMIT 1");
      const defaults = parseJsonObject(rows[0]?.weighbridge_defaults);
      resolvedPassword = decryptSecret(defaults?.ftp?.password || '');
    } else {
      resolvedPassword = decryptSecret(password || '');
    }

    if (!host || !username) {
      return res.status(400).json({ success: false, error: 'Host and username are required.' });
    }

    await client.access({
      host,
      port: Number(port) || 2121,
      user: username,
      password: resolvedPassword || '',
      secure: Boolean(secure),
    });
    const list = await client.list(remoteDir || '/');

    res.json({
      success: true,
      message: `Connected to ${host}:${port} (${list.length} entries in '${remoteDir || '/'}').`,
    });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message || 'FTP connection test failed' });
  } finally {
    client.close();
  }
});

export default router;
