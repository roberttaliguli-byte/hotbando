// routes/business.js — Production Business Module APIs
const express = require('express');
const router = express.Router();
const fs = require('fs');
const { adminAuth } = require('../middleware/authMiddleware');
const db = require('../config/database');
const { DURATION_OPTIONS, MAX_AD_SECONDS, UPLOAD_ROOT, normalizeAdCta } = require('../utils/adPolicy');
const { adUpload, ALLOWED_AD_MEDIA, MAX_IMAGE_BYTES } = require('../utils/adUpload');
const { getMp4DurationSeconds } = require('../utils/mediaDuration');

router.use(adminAuth);

// ═══════════════════════════════════════════════════════════════
// CUSTOMERS — CRM, Segmentation, Lifecycle
// ═══════════════════════════════════════════════════════════════

// GET /customers — Enhanced customer list with proper fields, filtering, stats
router.get('/customers', async (req, res) => {
  try {
    const { search = '', status, page = 1, limit = 20, sort = 'created_at', order = 'DESC', date_from, date_to, package_id } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    let where = "WHERE u.role = 'customer'";
    const params = [];

    if (search) { where += ' AND (u.name LIKE ? OR u.phone_number LIKE ? OR u.email LIKE ? OR u.mac_address LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
    if (status === 'active') { where += ' AND u.is_active = 1'; }
    else if (status === 'suspended') { where += ' AND u.is_active = 0'; }
    if (date_from) { where += ' AND u.created_at >= ?'; params.push(date_from + ' 00:00:00'); }
    if (date_to) { where += ' AND u.created_at <= ?'; params.push(date_to + ' 23:59:59'); }
    if (package_id) { where += ' AND u.package = ?'; params.push(package_id); }

    const allowedSorts = ['created_at', 'name', 'moneyspent', 'package', 'usage_until'];
    const sortCol = allowedSorts.includes(sort) ? sort : 'created_at';
    const sortOrder = order.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const [countResult] = await db.execute(`SELECT COUNT(*) as total FROM users u ${where}`, params);
    const total = countResult[0]?.total || 0;

    const [customers] = await db.execute(
      `SELECT u.id, u.name, u.phone_number, u.email, u.is_active, u.role, u.created_at, u.last_login,
              u.mac_address, u.last_router_id, u.ip_address, u.free_bytes, u.total_data_earned, u.total_data_used,
              u.package, u.moneyspent, u.usage_until, u.usage_until AS expires_at,
              (SELECT COUNT(*) FROM clickpesa_transactions ct WHERE ct.user_id = u.id AND ct.status IN ('SUCCESS','SETTLED')) as payment_count,
              (SELECT COALESCE(SUM(ct.amount),0) FROM clickpesa_transactions ct WHERE ct.user_id = u.id AND ct.status IN ('SUCCESS','SETTLED')) as total_payments,
              (SELECT COUNT(*) FROM vouchers v WHERE v.used_by = u.id) as vouchers_redeemed,
              (SELECT v.created_at FROM vouchers v WHERE v.used_by = u.id ORDER BY v.used_at DESC LIMIT 1) as last_activity
       FROM users u ${where}
       ORDER BY u.${sortCol} ${sortOrder}
       LIMIT ${parseInt(limit)} OFFSET ${offset}`, params
    );

    const [routerRows, activeRadiusRows, macLinkRows] = await Promise.all([
      db.execute('SELECT router_id, router_name FROM mikrotiks').then(([r]) => r || []).catch(() => []),
      db.execute('SELECT phone_number, mac_address, router_id, access_type, connected_since, total_bytes FROM radius_active_sessions').then(([r]) => r || []).catch(() => []),
      db.execute('SELECT user_id, mac_hex FROM device_mac_accounts').then(([r]) => r || []).catch(() => [])
    ]);

    const routerNameById = new Map((routerRows || []).map((r) => [String(r.router_id), r.router_name || r.router_id]));
    const activeByPhone = new Map();
    const activeByMac = new Map();
    for (const s of activeRadiusRows || []) {
      if (s.phone_number) activeByPhone.set(String(s.phone_number), s);
      if (s.mac_address) activeByMac.set(String(s.mac_address).toUpperCase(), s);
    }
    const macsByUser = new Map();
    for (const link of macLinkRows || []) {
      const uid = Number(link.user_id);
      if (!macsByUser.has(uid)) macsByUser.set(uid, []);
      const hex = String(link.mac_hex || '').toUpperCase();
      if (/^[0-9A-F]{12}$/.test(hex)) {
        macsByUser.get(uid).push(hex.match(/.{2}/g).join(':'));
      }
    }

    const enrichedCustomers = (customers || []).map((c) => {
      const macUpper = c.mac_address ? String(c.mac_address).toUpperCase() : '';
      const activeSess = activeByPhone.get(String(c.phone_number || '')) || (macUpper ? activeByMac.get(macUpper) : null);
      const linkedMacs = macsByUser.get(Number(c.id)) || [];
      const primaryMac = c.mac_address || activeSess?.mac_address || linkedMacs[0] || null;
      const routerId = c.last_router_id || null;
      return {
        ...c,
        mac_address: primaryMac,
        router_name: routerId ? (routerNameById.get(String(routerId)) || routerId) : null,
        linked_mac_count: linkedMacs.length || (primaryMac ? 1 : 0),
        device_online: Boolean(activeSess),
        active_access_type: activeSess?.access_type || null
      };
    });

    res.json({
      success: true,
      customers: enrichedCustomers,
      pagination: { page: parseInt(page), limit: parseInt(limit), total, pages: Math.ceil(total / parseInt(limit)) }
    });
  } catch (error) {
    console.error('Customers list error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /customers/stats — Dashboard stats for customer module
router.get('/customers/stats', async (req, res) => {
  try {
    const [
      [total],
      [active],
      [suspended],
      [todayNew],
      [weekNew],
      [monthNew],
      [clickpesaRevenue],
      [customerSpentSum],
      [arpu],
      [userOnlineRows],
      [radiusOnlineRows],
      [devicesLinkedRows],
      [churned],
      [byPackage],
      [growthRows]
    ] = await Promise.all([
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer'"),
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer' AND is_active=1"),
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer' AND is_active=0"),
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer' AND DATE(created_at)=CURDATE()"),
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer' AND created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)"),
      db.execute("SELECT COUNT(*) as c FROM users WHERE role='customer' AND created_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"),
      db.execute("SELECT COALESCE(SUM(amount),0) as t FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED')").catch(() => [[{ t: 0 }]]),
      db.execute("SELECT COALESCE(SUM(moneyspent),0) as t FROM users WHERE role='customer'").catch(() => [[{ t: 0 }]]),
      db.execute("SELECT COALESCE(AVG(moneyspent),0) as avg FROM users WHERE role='customer' AND moneyspent > 0"),
      db.execute(
        `SELECT COUNT(*) as c FROM users
         WHERE role='customer'
           AND (usage_until > NOW() OR portal_connect_until > NOW() OR last_free_used >= DATE_SUB(NOW(), INTERVAL 15 MINUTE) OR last_login >= DATE_SUB(NOW(), INTERVAL 15 MINUTE))`
      ),
      db.execute(
        "SELECT COUNT(DISTINCT COALESCE(NULLIF(mac_address, ''), phone_number)) as c FROM radius_active_sessions"
      ).catch(() => [[{ c: 0 }]]),
      db.execute(
        "SELECT COUNT(*) as c FROM users WHERE role='customer' AND mac_address IS NOT NULL AND mac_address != ''"
      ).catch(() => [[{ c: 0 }]]),
      db.execute(
        `SELECT COUNT(*) as c FROM users
         WHERE role='customer' AND moneyspent > 0
           AND COALESCE(last_login, last_free_used, updated_at) < DATE_SUB(NOW(), INTERVAL 30 DAY)
           AND (usage_until IS NULL OR usage_until < DATE_SUB(NOW(), INTERVAL 30 DAY))`
      ),
      db.execute(
        `SELECT COALESCE(NULLIF(u.package, ''), 'Free / No Package') as package_name, COUNT(*) as count, COALESCE(SUM(u.moneyspent),0) as revenue
         FROM users u WHERE u.role='customer' GROUP BY COALESCE(NULLIF(u.package, ''), 'Free / No Package') ORDER BY count DESC`
      ),
      db.execute(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') as day, COUNT(*) as new_users
         FROM users WHERE role='customer' AND created_at >= DATE_SUB(CURDATE(), INTERVAL 13 DAY)
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d') ORDER BY day`
      )
    ]);

    const growthByDay = new Map(
      (growthRows || []).map((row) => [
        row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10),
        Number(row.new_users || 0)
      ])
    );
    const growth = [];
    const baseDay = new Date();
    baseDay.setHours(0, 0, 0, 0);
    for (let offset = 13; offset >= 0; offset -= 1) {
      const d = new Date(baseDay.getTime() - offset * 86400000);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dayNum = String(d.getDate()).padStart(2, '0');
      const isoDay = `${y}-${m}-${dayNum}`;
      growth.push({
        day: isoDay,
        new_users: growthByDay.get(isoDay) || 0
      });
    }

    const totalRevenueVal = Math.max(
      Number(clickpesaRevenue?.[0]?.t || 0),
      Number(customerSpentSum?.[0]?.t || 0)
    );
    const onlineNowVal = Math.max(
      Number(radiusOnlineRows?.[0]?.c || 0),
      Number(userOnlineRows?.[0]?.c || 0)
    );

    res.json({
      success: true,
      total: Number(total?.[0]?.c || 0),
      active: Number(active?.[0]?.c || 0),
      suspended: Number(suspended?.[0]?.c || 0),
      todayNew: Number(todayNew?.[0]?.c || 0),
      weekNew: Number(weekNew?.[0]?.c || 0),
      monthNew: Number(monthNew?.[0]?.c || 0),
      totalRevenue: totalRevenueVal,
      arpu: Math.round(Number(arpu?.[0]?.avg || 0)),
      onlineNow: onlineNowVal,
      devicesConnected: Number(devicesLinkedRows?.[0]?.c || 0),
      churnedUsers: Number(churned?.[0]?.c || 0),
      byPackage,
      growth
    });
  } catch (error) {
    console.error('Customer stats error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /customers/:id — Customer 360° Detail
router.get('/customers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [users] = await db.execute(
      `SELECT u.*, u.usage_until AS expires_at,
              COALESCE(ct_agg.total_spent,0) as total_spent, COALESCE(ct_agg.payment_count,0) as payment_count,
              COALESCE(v_agg.vouchers_used,0) as vouchers_used, COALESCE(v_agg.total_data_mb,0) as total_data_mb
       FROM users u
       LEFT JOIN (SELECT user_id, SUM(amount) as total_spent, COUNT(*) as payment_count
                  FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED') GROUP BY user_id) ct_agg ON u.id = ct_agg.user_id
       LEFT JOIN (SELECT used_by as user_id, COUNT(*) as vouchers_used, COALESCE(SUM(p.data_limit_mb),0) as total_data_mb
                  FROM vouchers v JOIN packages p ON v.package_id = p.id WHERE v.is_used=1 GROUP BY used_by) v_agg ON u.id = v_agg.user_id
       WHERE u.id = ?`, [id]
    );
    if (users.length === 0) return res.status(404).json({ success: false, message: 'Customer not found' });

    const [payments] = await db.execute(
      'SELECT * FROM clickpesa_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20', [id]
    );
    const [vouchers] = await db.execute(
      `SELECT v.*, p.name as package_name, p.duration_hours, p.data_limit_mb
       FROM vouchers v LEFT JOIN packages p ON v.package_id = p.id
       WHERE v.used_by = ? ORDER BY v.used_at DESC LIMIT 20`, [id]
    );
    const [sessions] = await db.execute(
      'SELECT *, timestamp AS connected_at FROM user_connection_logs WHERE user_id = ? ORDER BY timestamp DESC LIMIT 20', [id]
    ).catch(() => [[]]);
    const [macLinks] = await db.execute(
      'SELECT mac_hex, phone_number, created_at FROM device_mac_accounts WHERE user_id = ? ORDER BY created_at DESC LIMIT 10', [id]
    ).catch(() => [[]]);
    const [activeSessions] = await db.execute(
      'SELECT mac_address, router_id, access_type, connected_since, total_bytes FROM radius_active_sessions WHERE phone_number = ? OR mac_address = ?',
      [users[0].phone_number || '', users[0].mac_address || '']
    ).catch(() => [[]]);
    const [routerRows] = users[0].last_router_id
      ? await db.execute('SELECT router_id, router_name FROM mikrotiks WHERE router_id = ? LIMIT 1', [users[0].last_router_id]).catch(() => [[]])
      : [[]];

    const deviceMap = new Map();
    if (users[0].mac_address) {
      deviceMap.set(String(users[0].mac_address).toUpperCase(), {
        mac_address: String(users[0].mac_address).toUpperCase(),
        router_name: routerRows?.[0]?.router_name || users[0].last_router_id || null,
        online: activeSessions.some(s => String(s.mac_address || '').toUpperCase() === String(users[0].mac_address).toUpperCase()),
        last_seen: users[0].updated_at || users[0].created_at
      });
    }
    for (const link of macLinks || []) {
      const hex = String(link.mac_hex || '').toUpperCase();
      if (/^[0-9A-F]{12}$/.test(hex)) {
        const formatted = hex.match(/.{2}/g).join(':');
        if (!deviceMap.has(formatted)) {
          deviceMap.set(formatted, {
            mac_address: formatted,
            router_name: routerRows?.[0]?.router_name || users[0].last_router_id || null,
            online: activeSessions.some(s => String(s.mac_address || '').toUpperCase() === formatted),
            last_seen: link.created_at
          });
        }
      }
    }

    res.json({
      success: true,
      customer: {
        ...users[0],
        router_name: routerRows?.[0]?.router_name || users[0].last_router_id || null,
        device_online: (activeSessions || []).length > 0
      },
      payments, vouchers, sessions,
      devices: Array.from(deviceMap.values())
    });
  } catch (error) {
    console.error('Customer detail error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /customers/:id/adjust — Adjust subscription (extend, grant data, change package)
router.post('/customers/:id/adjust', async (req, res) => {
  try {
    const { id } = req.params;
    const { action, days, data_mb, package_name } = req.body;
    const [users] = await db.execute('SELECT * FROM users WHERE id=? AND role="customer"', [id]);
    if (users.length === 0) return res.status(404).json({ success: false, message: 'Customer not found' });

    if (action === 'extend') {
      const addDays = parseInt(days) || 7;
      await db.execute('UPDATE users SET usage_until = DATE_ADD(COALESCE(usage_until, NOW()), INTERVAL ? DAY) WHERE id=?', [addDays, id]);
    } else if (action === 'grant_data') {
      const addMb = parseInt(data_mb) || 100;
      await db.execute('UPDATE users SET free_bytes = COALESCE(free_bytes,0) + (? * 1024 * 1024) WHERE id=?', [addMb, id]);
    } else if (action === 'change_package') {
      await db.execute('UPDATE users SET package = ? WHERE id=?', [package_name || '', id]);
    } else if (action === 'suspend') {
      await db.execute('UPDATE users SET is_active = 0 WHERE id=?', [id]);
    } else if (action === 'activate') {
      await db.execute('UPDATE users SET is_active = 1 WHERE id=?', [id]);
    }

    res.json({ success: true, message: 'Customer updated' });
  } catch (error) {
    console.error('Customer adjust error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// RESELLERS — Tiers, Commissions, Performance
// ═══════════════════════════════════════════════════════════════

// GET /resellers — Enhanced reseller list with performance data
router.get('/resellers', async (req, res) => {
  try {
    const { search = '', status, tier, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    let where = "WHERE u.role = 'reseller'";
    const params = [];
    if (search) { where += ' AND (u.name LIKE ? OR u.phone_number LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
    if (status === 'active') { where += ' AND u.is_active = 1'; }
    else if (status === 'suspended') { where += ' AND u.is_active = 0'; }
    if (tier) { where += ' AND r.tier = ?'; params.push(tier); }

    const [countResult] = await db.execute(`SELECT COUNT(*) as total FROM users u LEFT JOIN resellers r ON u.id = r.user_id ${where}`, params);
    const total = countResult[0]?.total || 0;

    const [resellers] = await db.execute(
      `SELECT u.id, u.name, u.phone_number, u.email, u.is_active, u.created_at,
              COALESCE(r.balance,0) as balance, COALESCE(r.total_earned,0) as total_earned,
              COALESCE(r.commission_rate,10) as commission_rate, COALESCE(r.tier,'bronze') as tier,
              COALESCE(r.total_vouchers_sold,0) as total_vouchers_sold,
              0 as total_customers,
              r.status as reseller_status,
              (SELECT COUNT(*) FROM voucher_batches vb WHERE vb.created_by = u.id) as batch_count,
              (SELECT COUNT(*) FROM vouchers v JOIN voucher_batches vb ON v.batch_id = vb.id WHERE vb.created_by = u.id AND v.is_used=1) as redeemed_count,
              (SELECT COALESCE(SUM(v.price),0) FROM vouchers v JOIN voucher_batches vb ON v.batch_id = vb.id WHERE vb.created_by = u.id AND v.is_used=1) as revenue_generated
       FROM users u LEFT JOIN resellers r ON u.id = r.user_id ${where}
       ORDER BY revenue_generated DESC LIMIT ${parseInt(limit)} OFFSET ${offset}`, params
    );

    // Summary stats
    const [summary] = await db.execute(
      `SELECT COUNT(*) as total, SUM(CASE WHEN u.is_active=1 THEN 1 ELSE 0 END) as active,
              COALESCE(SUM(r.balance),0) as total_balance, COALESCE(SUM(r.total_earned),0) as total_earned,
              COALESCE(AVG(r.commission_rate),10) as avg_commission,
              (SELECT COALESCE(SUM(v.price),0) FROM vouchers v JOIN voucher_batches vb ON v.batch_id=vb.id JOIN users u2 ON vb.created_by=u2.id WHERE u2.role='reseller' AND v.is_used=1) as total_revenue
       FROM users u LEFT JOIN resellers r ON u.id = r.user_id WHERE u.role='reseller'`
    );

    res.json({
      success: true, resellers,
      summary: summary[0],
      pagination: { page: parseInt(page), limit: parseInt(limit), total, pages: Math.ceil(total / parseInt(limit)) }
    });
  } catch (error) {
    console.error('Resellers list error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /resellers/:id — Detailed reseller with performance
router.get('/resellers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [users] = await db.execute(
      `SELECT u.*, COALESCE(r.balance,0) as balance, COALESCE(r.total_earned,0) as total_earned,
              COALESCE(r.commission_rate,10) as commission_rate, COALESCE(r.tier,'bronze') as tier,
              COALESCE(r.total_vouchers_sold,0) as total_vouchers_sold, r.status as reseller_status
       FROM users u LEFT JOIN resellers r ON u.id = r.user_id WHERE u.id=? AND u.role='reseller'`, [id]
    );
    if (users.length === 0) return res.status(404).json({ success: false, message: 'Reseller not found' });

    const [batches] = await db.execute(
      `SELECT vb.*, (SELECT COUNT(*) FROM vouchers WHERE batch_id=vb.id) as total_vouchers,
              (SELECT COUNT(*) FROM vouchers WHERE batch_id=vb.id AND is_used=1) as redeemed
       FROM voucher_batches vb WHERE vb.created_by=? ORDER BY vb.created_at DESC LIMIT 20`, [id]
    );
    const [transactions] = await db.execute(
      'SELECT * FROM transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 30', [id]
    );
    const [recentSales] = await db.execute(
      `SELECT v.voucher_code, v.price, v.used_at, p.name as package_name
       FROM vouchers v JOIN voucher_batches vb ON v.batch_id=vb.id LEFT JOIN packages p ON v.package_id=p.id
       WHERE vb.created_by=? AND v.is_used=1 ORDER BY v.used_at DESC LIMIT 10`, [id]
    );
    // Performance metrics
    const [performance] = await db.execute(
      `SELECT DATE(v.used_at) as day, COUNT(*) as sales, COALESCE(SUM(v.price),0) as revenue
       FROM vouchers v JOIN voucher_batches vb ON v.batch_id=vb.id
       WHERE vb.created_by=? AND v.is_used=1 AND v.used_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       GROUP BY DATE(v.used_at) ORDER BY day`, [id]
    );

    res.json({
      success: true, reseller: users[0], batches, transactions, recentSales, performance
    });
  } catch (error) {
    console.error('Reseller detail error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /resellers/:id/tier — Update reseller tier
router.post('/resellers/:id/tier', async (req, res) => {
  try {
    const { id } = req.params;
    const { tier, commission_rate } = req.body;
    const validTiers = ['bronze', 'silver', 'gold', 'platinum'];
    if (tier && !validTiers.includes(tier)) return res.status(400).json({ success: false, message: 'Invalid tier' });

    if (tier) await db.execute('UPDATE resellers SET tier=? WHERE user_id=?', [tier, id]);
    if (commission_rate !== undefined) await db.execute('UPDATE resellers SET commission_rate=? WHERE user_id=?', [parseFloat(commission_rate), id]);

    res.json({ success: true, message: 'Tier updated' });
  } catch (error) {
    console.error('Reseller tier error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /resellers/:id/status — Suspend/reactivate reseller
router.post('/resellers/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { is_active } = req.body;
    await db.execute('UPDATE users SET is_active=? WHERE id=? AND role="reseller"', [is_active ? 1 : 0, id]);
    await db.execute('UPDATE resellers SET status=? WHERE user_id=?', [is_active ? 'active' : 'suspended', id]);
    res.json({ success: true, message: is_active ? 'Reseller activated' : 'Reseller suspended' });
  } catch (error) {
    console.error('Reseller status error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// CAMPAIGNS — Ads, Voucher Campaigns, Conversion Tracking
// ═══════════════════════════════════════════════════════════════

const MARKETING_TYPES = ['social_media','sms','email','radio','tv','flyer','event','referral','other'];

// GET /campaigns — List all campaigns (both legacy ads + modern campaigns)
router.get('/campaigns', async (req, res) => {
  try {
    const { status, type, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    // Modern campaigns from campaign tables
    let where = '1=1';
    const params = [];
    if (status) { where += ' AND mc.status = ?'; params.push(status); }
    if (type) { where += ' AND mc.campaign_type = ?'; params.push(type); }

    const [campaigns] = await db.execute(
      `SELECT mc.*, mc.campaign_name as name, u.name as manager_name,
              (SELECT COUNT(*) FROM campaign_completions cc WHERE cc.campaign_id = mc.id) as total_completions,
              (SELECT COUNT(*) FROM campaign_completions cc WHERE cc.campaign_id = mc.id AND cc.lead_status='converted') as completed_count,
              (SELECT COALESCE(SUM(cc.cost_charged),0) FROM campaign_completions cc WHERE cc.campaign_id = mc.id) as actual_spend
       FROM marketing_campaigns mc LEFT JOIN users u ON mc.managed_by = u.id
       WHERE ${where}
       ORDER BY mc.created_at DESC LIMIT ${parseInt(limit)} OFFSET ${offset}`, params
    );

    // Ads served to customers (platform + partner campaign ads)
    const [ads] = await db.execute(
      `SELECT a.*, u.name AS sponsor_name, u.company_name,
              (SELECT COUNT(*) FROM ad_views av WHERE av.ad_id = a.id) as view_count,
              (SELECT COUNT(*) FROM ad_views av WHERE av.ad_id = a.id AND av.watched_duration >= a.duration) as completed_views,
              (SELECT COUNT(DISTINCT av.user_id) FROM ad_views av WHERE av.ad_id = a.id) as unique_viewers,
              (SELECT COUNT(*) FROM ad_views av WHERE av.ad_id = a.id AND DATE(av.created_at) = CURDATE()) as views_today,
              (SELECT COALESCE(SUM(av.data_earned), 0) FROM ad_views av WHERE av.ad_id = a.id) as reward_bytes_given,
              DATE_FORMAT(a.expires_at, '%Y-%m-%d') AS expires_date,
              CASE
                WHEN a.deleted_at IS NOT NULL THEN 'removed'
                WHEN a.expires_at IS NOT NULL AND a.expires_at <= NOW() THEN 'expired'
                WHEN a.approved = 1 AND a.is_active = 1 THEN 'live'
                ELSE 'inactive'
              END AS ad_status
       FROM ads a
       LEFT JOIN users u ON a.sponsor_id = u.id
       ORDER BY a.created_at DESC LIMIT 50`
    );

    // Partner campaigns (sponsors / bank partners) awaiting approval or running
    const [partnerCampaigns] = await db.execute(
      `SELECT c.*, u.name AS owner_name, u.company_name, u.role AS owner_role,
              cc.content_type, cc.video_url, cc.image_url, cc.duration_seconds,
              (SELECT id FROM ads a WHERE a.campaign_id = c.id LIMIT 1) AS ad_id,
              (SELECT COUNT(*) FROM campaign_completions x WHERE x.campaign_id = c.id) AS total_completions
       FROM campaigns c
       LEFT JOIN users u ON c.owner_id = u.id
       LEFT JOIN campaign_content cc ON cc.campaign_id = c.id
       ORDER BY (c.approved_by IS NULL) DESC, c.created_at DESC LIMIT 100`
    );

    const [countResult] = await db.execute(`SELECT COUNT(*) as total FROM marketing_campaigns mc WHERE ${where}`, params);

    // Summary stats
    const [stats] = await db.execute(
      `SELECT COUNT(*) as total_campaigns,
              SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) as active,
              SUM(CASE WHEN status='paused' THEN 1 ELSE 0 END) as paused,
              COALESCE(SUM(budget),0) as total_budget,
              COALESCE(SUM(spent),0) as total_spent
       FROM marketing_campaigns`
    );
    const [adStats] = await db.execute(
      `SELECT COUNT(*) as total_ads,
              SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) as active,
              (SELECT COUNT(*) FROM ad_views) as total_views,
              (SELECT COUNT(*) FROM ad_views av2 JOIN ads a2 ON av2.ad_id=a2.id WHERE av2.watched_duration >= a2.duration) as completed_views
       FROM ads`
    );

    const [partnerStats] = await db.execute(
      `SELECT COUNT(*) AS partner_campaigns,
              SUM(CASE WHEN approved_by IS NULL THEN 1 ELSE 0 END) AS pending_partner_campaigns,
              SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_partner_campaigns
       FROM campaigns`
    );

    res.json({
      success: true, campaigns, ads, partnerCampaigns,
      stats: { ...stats[0], ...adStats[0], ...partnerStats[0] },
      pagination: { page: parseInt(page), limit: parseInt(limit), total: countResult[0].total, pages: Math.ceil(countResult[0].total / parseInt(limit)) }
    });
  } catch (error) {
    console.error('Campaigns list error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /campaigns — Create marketing campaign
router.post('/campaigns', async (req, res) => {
  try {
    const { name, campaign_name, description, campaign_type, target_audience, budget, start_date, end_date, notes } = req.body;
    const campaignName = (campaign_name || name || '').trim();
    if (!campaignName) return res.status(400).json({ success: false, message: 'Name is required' });

    const type = MARKETING_TYPES.includes(campaign_type) ? campaign_type : 'other';
    const startDate = start_date || new Date().toISOString().slice(0, 10);

    const [result] = await db.execute(
      `INSERT INTO marketing_campaigns (campaign_name, description, campaign_type, target_audience, budget,
       start_date, end_date, status, managed_by, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, NOW())`,
      [campaignName, description || '', type, target_audience || 'all',
       Number(budget) || 0, startDate, end_date || null,
       req.session.admin_user?.id || null, notes || null]
    );
    res.json({ success: true, id: result.insertId, message: 'Campaign created' });
  } catch (error) {
    console.error('Campaign create error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /campaigns/:id — Update campaign
router.put('/campaigns/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const fields = { ...req.body };
    if (fields.name !== undefined && fields.campaign_name === undefined) fields.campaign_name = fields.name;
    if (fields.campaign_type !== undefined && !MARKETING_TYPES.includes(fields.campaign_type)) fields.campaign_type = 'other';
    const allowed = ['campaign_name','description','campaign_type','status','budget','spent','start_date','end_date','target_audience','notes'];
    const updates = []; const vals = [];
    for (const [k,v] of Object.entries(fields)) {
      if (allowed.includes(k)) { updates.push(`${k}=?`); vals.push(v); }
    }
    if (updates.length === 0) return res.status(400).json({ success: false, message: 'No valid fields' });
    vals.push(id);
    await db.execute(`UPDATE marketing_campaigns SET ${updates.join(',')}, updated_at=NOW() WHERE id=?`, vals);
    res.json({ success: true, message: 'Campaign updated' });
  } catch (error) {
    console.error('Campaign update error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /campaigns/:id/lifecycle — activate/pause/complete/cancel
router.post('/campaigns/:id/lifecycle', async (req, res) => {
  try {
    const { id } = req.params;
    const { action } = req.body;
    const validActions = { activate: 'active', pause: 'paused', resume: 'active', complete: 'completed', cancel: 'cancelled' };
    if (!validActions[action]) return res.status(400).json({ success: false, message: 'Invalid action' });
    await db.execute('UPDATE marketing_campaigns SET status=?, updated_at=NOW() WHERE id=?', [validActions[action], id]);
    res.json({ success: true, message: `Campaign ${action}d` });
  } catch (error) {
    console.error('Campaign lifecycle error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /ads — Create an ad (admin). Ads created here are approved and active
// immediately because an admin is the approver.
router.post('/ads', adUpload.single('media'), async (req, res) => {
  const file = req.file;
  const discardUpload = () => { if (file) fs.unlink(file.path, () => {}); };
  try {
    const {
      title, description, duration_option, duration, duration_seconds,
      reward_mb, reward_bytes: rewardBytesInput, sponsor_id, category_id, is_active
    } = req.body;

    if (!title) { discardUpload(); return res.status(400).json({ success: false, message: 'Title is required' }); }
    if (!file) {
      return res.status(400).json({ success: false, message: 'Upload a video (MP4/WebM), banner or poster (JPG/PNG/WebP)' });
    }
    const mediaType = ALLOWED_AD_MEDIA[file.mimetype];
    if (mediaType === 'image' && file.size > MAX_IMAGE_BYTES) {
      discardUpload();
      return res.status(400).json({ success: false, message: 'Image is too large. Maximum is 10MB' });
    }

    const policy = DURATION_OPTIONS[duration_option];
    if (!policy) {
      discardUpload();
      return res.status(400).json({ success: false, message: 'Choose how long the ad runs: 1d, 5d, 1w, 2w or 1m' });
    }

    const parsedDuration = parseInt(duration ?? duration_seconds, 10);
    if (!Number.isFinite(parsedDuration) || parsedDuration <= 0) {
      discardUpload();
      return res.status(400).json({ success: false, message: `Set how long the ad is shown (1 to ${MAX_AD_SECONDS} seconds)` });
    }
    if (parsedDuration > MAX_AD_SECONDS) {
      discardUpload();
      return res.status(400).json({ success: false, message: `Ads can be at most ${MAX_AD_SECONDS} seconds long` });
    }

    const rewardBytes = rewardBytesInput != null
      ? Math.max(0, parseInt(rewardBytesInput, 10) || 0)
      : Math.max(0, Math.round((Number(reward_mb) || 15) * 1024 * 1024));

    const active = is_active === false || is_active === 0 || is_active === '0' ? 0 : 1;
    const url = `/uploads/ads/${file.filename}`;
    const videoUrl = mediaType === 'video' ? url : '';
    const imageUrl = mediaType === 'image' ? url : '';
    const detectedDuration = mediaType === 'video' ? getMp4DurationSeconds(file.path) : null;
    const storedDuration = detectedDuration && parsedDuration > detectedDuration ? detectedDuration : parsedDuration;
    const cta = normalizeAdCta(req.body);

    const [result] = await db.execute(
      `INSERT INTO ads
        (title, description, image_url, video_url, duration, duration_options, reward_bytes, category_id,
         sponsor_id, approved, is_active, expires_at,
         cta_tier, cta_type, cta_label, cta_target, golden_reward_bytes, golden_reward_minutes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, DATE_ADD(NOW(), INTERVAL ? DAY), ?, ?, ?, ?, ?, ?, NOW())`,
      [title, description || '', imageUrl, videoUrl, storedDuration, duration_option, rewardBytes,
       category_id || null, sponsor_id || null, active, policy.days,
       cta.cta_tier, cta.cta_type, cta.cta_label, cta.cta_target, cta.golden_reward_bytes, cta.golden_reward_minutes]
    );
    res.json({ success: true, id: result.insertId, message: 'Ad uploaded and published' });
  } catch (error) {
    discardUpload();
    console.error('Ad create error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete('/ads/:id', async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) {
    return res.status(400).json({ success: false, message: 'Give a reason for removing this ad (at least 5 characters)' });
  }
  try {
    const [result] = await db.execute(
      `UPDATE ads SET deleted_at = NOW(), deleted_by = ?, delete_reason = ?, is_active = 0, updated_at = NOW()
       WHERE id = ? AND deleted_at IS NULL`,
      [req.session?.admin_user?.id || null, reason.slice(0, 500), req.params.id]
    );
    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Ad not found or already removed' });
    res.json({ success: true, message: 'Ad removed from customers. It is deleted from the database after 24 hours.' });
  } catch (error) {
    console.error('Ad delete error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /ads/:id — Edit an ad or toggle it on/off
router.put('/ads/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const updates = [];
    const values = [];

    if (body.title !== undefined) { updates.push('title = ?'); values.push(body.title); }
    if (body.description !== undefined) { updates.push('description = ?'); values.push(body.description || ''); }
    if (body.image_url !== undefined) { updates.push('image_url = ?'); values.push(body.image_url || ''); }
    if (body.video_url !== undefined) { updates.push('video_url = ?'); values.push(body.video_url || ''); }
    if (body.sponsor_id !== undefined) { updates.push('sponsor_id = ?'); values.push(body.sponsor_id || null); }
    if (body.duration !== undefined || body.duration_seconds !== undefined) {
      const parsed = parseInt(body.duration ?? body.duration_seconds, 10);
      if (parsed > MAX_AD_SECONDS) {
        return res.status(400).json({ success: false, message: `Ads can be at most ${MAX_AD_SECONDS} seconds long` });
      }
      if (Number.isFinite(parsed) && parsed > 0) { updates.push('duration = ?'); values.push(parsed); }
    }
    if (body.reward_mb !== undefined || body.reward_bytes !== undefined) {
      const bytes = body.reward_bytes != null
        ? Math.max(0, parseInt(body.reward_bytes, 10) || 0)
        : Math.max(0, Math.round((Number(body.reward_mb) || 0) * 1024 * 1024));
      updates.push('reward_bytes = ?'); values.push(bytes);
    }
    if (body.is_active !== undefined) {
      updates.push('is_active = ?');
      values.push(body.is_active === false || body.is_active === 0 || body.is_active === '0' ? 0 : 1);
    }
    if (body.approved !== undefined) {
      updates.push('approved = ?');
      values.push(body.approved === false || body.approved === 0 || body.approved === '0' ? 0 : 1);
    }
    if (body.cta_tier !== undefined || body.cta_type !== undefined || body.cta_target !== undefined) {
      const cta = normalizeAdCta(body);
      updates.push('cta_tier = ?', 'cta_type = ?', 'cta_label = ?', 'cta_target = ?', 'golden_reward_bytes = ?', 'golden_reward_minutes = ?');
      values.push(cta.cta_tier, cta.cta_type, cta.cta_label, cta.cta_target, cta.golden_reward_bytes, cta.golden_reward_minutes);
    }

    if (!updates.length) return res.status(400).json({ success: false, message: 'No valid fields' });
    values.push(id);
    await db.execute(`UPDATE ads SET ${updates.join(', ')}, updated_at = NOW() WHERE id = ?`, values);
    res.json({ success: true, message: 'Ad updated' });
  } catch (error) {
    console.error('Ad update error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// REPORTS & MARKETING — Real Analytics
// ═══════════════════════════════════════════════════════════════

// GET /reports/overview — Business KPIs
router.get('/reports/overview', async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
    const dateFilter = `DATE_SUB(CURDATE(), INTERVAL ${days} DAY)`;

    // Revenue
    const [revenue] = await db.execute(
      `SELECT DATE(created_at) as day, COALESCE(SUM(amount),0) as revenue, COUNT(*) as transactions
       FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED') AND created_at >= ${dateFilter}
       GROUP BY DATE(created_at) ORDER BY day`
    );
    const [totalRevenue] = await db.execute(
      `SELECT COALESCE(SUM(amount),0) as t FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED') AND created_at >= ${dateFilter}`
    );

    // Users
    const [newUsers] = await db.execute(
      `SELECT DATE(created_at) as day, COUNT(*) as count FROM users WHERE role='customer' AND created_at >= ${dateFilter} GROUP BY DATE(created_at) ORDER BY day`
    );
    const [activeUsers] = await db.execute(
      `SELECT COUNT(DISTINCT user_id) as c FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED') AND created_at >= ${dateFilter}`
    );

    // Vouchers
    const [voucherSales] = await db.execute(
      `SELECT DATE(used_at) as day, COUNT(*) as count, COALESCE(SUM(price),0) as revenue
       FROM vouchers WHERE is_used=1 AND used_at >= ${dateFilter} GROUP BY DATE(used_at) ORDER BY day`
    );

    // Top packages
    const [topPackages] = await db.execute(
      `SELECT p.name, COUNT(v.id) as sales, COALESCE(SUM(v.price),0) as revenue
       FROM vouchers v JOIN packages p ON v.package_id=p.id WHERE v.is_used=1 AND v.used_at >= ${dateFilter}
       GROUP BY p.id ORDER BY sales DESC LIMIT 5`
    );

    // Router health
    const [routerStats] = await db.execute(
      `SELECT status, COUNT(*) as count FROM mikrotiks GROUP BY status`
    );

    // Reseller performance
    const [resellerPerf] = await db.execute(
      `SELECT u.name, COALESCE(r.total_earned,0) as earned, COALESCE(r.total_vouchers_sold,0) as sold
       FROM users u JOIN resellers r ON u.id=r.user_id WHERE u.role='reseller' ORDER BY earned DESC LIMIT 5`
    );

    res.json({
      success: true,
      revenue: { data: revenue, total: totalRevenue[0].t },
      users: { newUsers, activeCount: activeUsers[0].c },
      vouchers: voucherSales,
      topPackages, routerStats, resellerPerf,
      period
    });
  } catch (error) {
    console.error('Reports overview error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /reports/financial — Detailed financial report
router.get('/reports/financial', async (req, res) => {
  try {
    const { from, to } = req.query;
    let where = "WHERE status IN ('SUCCESS','SETTLED')";
    const params = [];
    if (from) { where += ' AND created_at >= ?'; params.push(from + ' 00:00:00'); }
    if (to) { where += ' AND created_at <= ?'; params.push(to + ' 23:59:59'); }

    const [daily] = await db.execute(
      `SELECT DATE(created_at) as day, COALESCE(SUM(amount),0) as revenue, COUNT(*) as transactions
       FROM clickpesa_transactions ${where} GROUP BY DATE(created_at) ORDER BY day`, params
    );
    const [byMethod] = await db.execute(
      `SELECT payment_method, COUNT(*) as count, COALESCE(SUM(amount),0) as revenue
       FROM clickpesa_transactions ${where} GROUP BY payment_method ORDER BY revenue DESC`, params
    );
    const [byHour] = await db.execute(
      `SELECT HOUR(created_at) as hour, COUNT(*) as count, COALESCE(SUM(amount),0) as revenue
       FROM clickpesa_transactions ${where} GROUP BY HOUR(created_at) ORDER BY hour`, params
    );
    const [total] = await db.execute(
      `SELECT COALESCE(SUM(amount),0) as revenue, COUNT(*) as transactions, COALESCE(AVG(amount),0) as avg_order
       FROM clickpesa_transactions ${where}`, params
    );

    res.json({ success: true, daily, byMethod, byHour, total: total[0] });
  } catch (error) {
    console.error('Financial report error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// APPLICATIONS — Partner Onboarding Pipeline
// ═══════════════════════════════════════════════════════════════

// GET /applications — List with pipeline stages
router.get('/applications', async (req, res) => {
  try {
    const { status, business_type, page = 1, limit = 50 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    let where = '1=1';
    const params = [];
    if (status) { where += ' AND pa.status = ?'; params.push(status); }
    if (business_type) { where += ' AND pa.business_type = ?'; params.push(business_type); }

    const [countResult] = await db.execute(`SELECT COUNT(*) as total FROM partner_applications pa WHERE ${where}`, params);
    const [applications] = await db.execute(
      `SELECT pa.*, u.name as processed_by_name,
              COALESCE(pa.contact_person, pa.full_name) as contact_person,
              COALESCE(pa.phone, pa.phone_number) as phone,
              COALESCE(pa.business_name, pa.full_name) as business_name
       FROM partner_applications pa LEFT JOIN users u ON pa.processed_by = u.id
       WHERE ${where}
       ORDER BY pa.created_at DESC LIMIT ${parseInt(limit)} OFFSET ${offset}`, params
    );

    const [stats] = await db.execute(
      `SELECT status, COUNT(*) as count FROM partner_applications GROUP BY status`
    );

    res.json({
      success: true, applications,
      stats: stats.reduce((acc, r) => { acc[r.status] = r.count; return acc; }, {}),
      total: countResult[0].total,
      pagination: { page: parseInt(page), limit: parseInt(limit), total: countResult[0].total, pages: Math.ceil(countResult[0].total / parseInt(limit)) }
    });
  } catch (error) {
    console.error('Applications list error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /applications/:id/stage — Move application through pipeline
router.put('/applications/:id/stage', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    const validStatuses = ['pending', 'contacted', 'documents_review', 'approved', 'rejected', 'provisioned'];
    if (!validStatuses.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });

    await db.execute(
      'UPDATE partner_applications SET status=?, notes=COALESCE(?,notes), processed_by=?, processed_at=NOW() WHERE id=?',
      [status, notes, req.session.admin_user?.id || null, id]
    );
    res.json({ success: true, message: `Application moved to ${status}` });
  } catch (error) {
    console.error('Application stage error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /applications/:id/provision — Create account from application
router.post('/applications/:id/provision', async (req, res) => {
  try {
    const { id } = req.params;
    const [apps] = await db.execute('SELECT * FROM partner_applications WHERE id=?', [id]);
    if (apps.length === 0) return res.status(404).json({ success: false, message: 'Application not found' });

    const app = apps[0];
    const role = app.business_type || 'franchise';
    const tempPassword = 'Welcome' + Math.random().toString(36).substr(2, 6) + '!';

    const appEmail = app.email;
    const appPhone = app.phone || app.phone_number;
    const appContact = app.contact_person || app.full_name;

    // Check if user already exists
    const [existing] = await db.execute('SELECT id FROM users WHERE email=? OR phone_number=?', [appEmail, appPhone]);
    if (existing.length > 0) return res.status(400).json({ success: false, message: 'Account already exists for this email/phone' });

    const bcrypt = require('bcryptjs');
    const hashedPassword = await bcrypt.hash(tempPassword, 12);

    const [result] = await db.execute(
      `INSERT INTO users (name, email, phone_number, password, role, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, NOW())`,
      [appContact || app.business_name || 'Partner', appEmail, appPhone, hashedPassword, role]
    );

    // Create wallet
    await db.execute('INSERT INTO wallets (user_id, balance, is_active, created_at) VALUES (?, 0, 1, NOW())', [result.insertId]);

    // Create reseller record if applicable
    if (role === 'reseller') {
      await db.execute(
        'INSERT INTO resellers (user_id, balance, total_earned, commission_rate, tier, status, created_at) VALUES (?, 0, 0, 10, "bronze", "active", NOW())',
        [result.insertId]
      );
    }

    // Mark application as provisioned
    await db.execute(
      'UPDATE partner_applications SET status="provisioned", notes=CONCAT(COALESCE(notes,""), "\n[Provisioned] Account created for user ID: ', result.insertId, '"), processed_by=?, processed_at=NOW() WHERE id=?',
      [req.session.admin_user?.id, id]
    );

    res.json({
      success: true, message: 'Account provisioned',
      account: { id: result.insertId, email: app.email, tempPassword, role }
    });
  } catch (error) {
    console.error('Application provision error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// PACKAGES — Enhanced with Analytics
// ═══════════════════════════════════════════════════════════════

// GET /packages — Enhanced with sales data per package
router.get('/packages', async (req, res) => {
  try {
    const [packages] = await db.execute(
      `SELECT p.*,
              (SELECT COUNT(*) FROM vouchers v WHERE v.package_id=p.id) as total_vouchers,
              (SELECT COUNT(*) FROM vouchers v WHERE v.package_id=p.id AND v.is_used=1) as redeemed,
              (SELECT COUNT(*) FROM vouchers v WHERE v.package_id=p.id AND v.is_used=0) as available,
              (SELECT COALESCE(SUM(v.price),0) FROM vouchers v WHERE v.package_id=p.id AND v.is_used=1) as revenue,
              (SELECT COUNT(*) FROM vouchers v WHERE v.package_id=p.id AND v.is_used=1 AND v.used_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)) as week_sales,
              (SELECT COUNT(*) FROM vouchers v WHERE v.package_id=p.id AND v.is_used=1 AND v.used_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)) as month_sales
       FROM packages p ORDER BY p.sort_order ASC, p.price ASC`
    );

    // Revenue summary
    const [revTotal] = await db.execute("SELECT COALESCE(SUM(amount),0) as t FROM clickpesa_transactions WHERE status IN ('SUCCESS','SETTLED')");
    const [vouchersTotal] = await db.execute('SELECT COUNT(*) as total, SUM(CASE WHEN is_used=1 THEN 1 ELSE 0 END) as used FROM vouchers');

    res.json({
      success: true, packages,
      summary: { totalRevenue: revTotal[0].t, totalVouchers: vouchersTotal[0].total, usedVouchers: vouchersTotal[0].used }
    });
  } catch (error) {
    console.error('Packages enhanced error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// SOCIAL ENGAGEMENT ANALYTICS & SOKO COMMODITY MANAGEMENT
// ═══════════════════════════════════════════════════════════════

router.get('/social-analytics', async (req, res) => {
  try {
    const [topLikedAds] = await db.execute(
      `SELECT a.id, a.title, a.cta_tier, a.cta_type, a.likes_count, a.comments_count, a.cta_clicks_count, a.views_count,
              COALESCE(u.company_name, u.name, 'Platform') AS sponsor_name,
              (SELECT COALESCE(SUM(ev.reward_bytes_granted), 0) FROM ad_cta_events ev WHERE ev.ad_id = a.id) AS cta_bytes_granted,
              (SELECT COALESCE(SUM(ev.reward_minutes_granted), 0) FROM ad_cta_events ev WHERE ev.ad_id = a.id) AS cta_minutes_granted
       FROM ads a
       LEFT JOIN users u ON a.sponsor_id = u.id
       WHERE a.deleted_at IS NULL
       ORDER BY a.likes_count DESC, a.comments_count DESC, a.cta_clicks_count DESC
       LIMIT 10`
    );

    const [ctaTierBreakdown] = await db.execute(
      `SELECT cta_tier,
              COUNT(*) AS total_clicks,
              COALESCE(SUM(reward_bytes_granted), 0) AS total_bytes,
              COALESCE(SUM(reward_minutes_granted), 0) AS total_minutes
       FROM ad_cta_events
       GROUP BY cta_tier`
    );

    const [topCommodities] = await db.execute(
      `SELECT p.id, p.name, p.category, p.price, p.stock_qty, p.bonus_mb, p.bonus_minutes, p.is_active,
              COALESCE(SUM(oi.quantity), 0) AS units_sold,
              COALESCE(SUM(oi.subtotal), 0) AS gross_revenue
       FROM soko_products p
       LEFT JOIN soko_order_items oi ON oi.product_id = p.id
       GROUP BY p.id
       ORDER BY units_sold DESC, gross_revenue DESC
       LIMIT 10`
    );

    const [recentComments] = await db.execute(
      `SELECT c.id, c.comment_text, c.created_at, a.id AS ad_id, a.title AS ad_title, u.name AS customer_name
       FROM ad_comments c
       JOIN ads a ON a.id = c.ad_id
       JOIN users u ON u.id = c.user_id
       ORDER BY c.created_at DESC
       LIMIT 20`
    );

    const [recentSokoOrders] = await db.execute(
      `SELECT o.id, o.order_reference, o.total_amount, o.bonus_mb_granted, o.bonus_minutes_granted, o.status, o.created_at,
              u.name AS customer_name, u.phone_number AS customer_phone
       FROM soko_orders o
       JOIN users u ON u.id = o.user_id
       ORDER BY o.created_at DESC
       LIMIT 15`
    );

    const [dailyEngagement] = await db.execute(
      `SELECT DATE(created_at) AS day, COUNT(*) AS likes
       FROM ad_likes
       WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 14 DAY)
       GROUP BY DATE(created_at)
       ORDER BY day ASC`
    );

    res.json({
      success: true,
      topLikedAds: topLikedAds || [],
      ctaTierBreakdown: ctaTierBreakdown || [],
      topCommodities: topCommodities || [],
      recentComments: recentComments || [],
      recentSokoOrders: recentSokoOrders || [],
      dailyEngagement: dailyEngagement || []
    });
  } catch (error) {
    console.error('Social analytics error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/soko/products', async (req, res) => {
  try {
    const [products] = await db.execute(
      `SELECT p.*, COALESCE(SUM(oi.quantity), 0) AS units_sold, COALESCE(SUM(oi.subtotal), 0) AS gross_revenue
       FROM soko_products p
       LEFT JOIN soko_order_items oi ON oi.product_id = p.id
       GROUP BY p.id
       ORDER BY p.id DESC`
    );
    res.json({ success: true, products: products || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/soko/products', async (req, res) => {
  try {
    const { name, description, category, price, stock_qty, icon_class, badge_label, bonus_mb, bonus_minutes, is_active } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ success: false, message: 'Product name is required' });
    const [result] = await db.execute(
      `INSERT INTO soko_products
       (name, description, category, price, stock_qty, icon_class, badge_label, bonus_mb, bonus_minutes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [
        String(name).trim().slice(0, 255),
        description ? String(description).trim() : null,
        String(category || 'Gear').trim().slice(0, 80),
        Math.max(0, Number(price || 0)),
        Math.max(0, parseInt(stock_qty || 0, 10) || 0),
        String(icon_class || 'fa-solid fa-wifi').trim().slice(0, 80),
        badge_label ? String(badge_label).trim().slice(0, 40) : null,
        Math.max(0, parseInt(bonus_mb || 0, 10) || 0),
        Math.max(0, parseInt(bonus_minutes || 0, 10) || 0),
        is_active === false || is_active === 0 ? 0 : 1
      ]
    );
    res.json({ success: true, id: result.insertId, message: 'Commodity added to Soko' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/soko/products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid product id' });
    const b = req.body || {};
    await db.execute(
      `UPDATE soko_products
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           category = COALESCE(?, category),
           price = COALESCE(?, price),
           stock_qty = COALESCE(?, stock_qty),
           badge_label = COALESCE(?, badge_label),
           bonus_mb = COALESCE(?, bonus_mb),
           bonus_minutes = COALESCE(?, bonus_minutes),
           is_active = COALESCE(?, is_active),
           updated_at = NOW()
       WHERE id = ?`,
      [
        b.name !== undefined ? String(b.name).trim() : null,
        b.description !== undefined ? String(b.description).trim() : null,
        b.category !== undefined ? String(b.category).trim() : null,
        b.price !== undefined ? Math.max(0, Number(b.price)) : null,
        b.stock_qty !== undefined ? Math.max(0, parseInt(b.stock_qty, 10) || 0) : null,
        b.badge_label !== undefined ? String(b.badge_label).trim() : null,
        b.bonus_mb !== undefined ? Math.max(0, parseInt(b.bonus_mb, 10) || 0) : null,
        b.bonus_minutes !== undefined ? Math.max(0, parseInt(b.bonus_minutes, 10) || 0) : null,
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : null,
        id
      ]
    );
    res.json({ success: true, message: 'Commodity updated' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
