// controllers/adminController.js - KAMILI 100% - IMEBORESHEWA - KILA KITU KIPO
const db = require('../config/database');
const crypto = require('crypto');
const mikrotikService = require('../utils/mikrotik');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const { hasHotspotSessions, routerCustomerCountSql } = require('../utils/hotspotSessionsSupport');
const { getMp4DurationSeconds } = require('../utils/mediaDuration');
const { generateVoucherBatchPdf } = require('../utils/voucherPdf');

function stripRouterSecrets(router) {
  if (!router) return router;
  const safe = { ...router };
  delete safe.password;
  delete safe.wireguard_private_key;
  delete safe.wireguard_preshared_key;
  return safe;
}

class AdminController {
  // ==================== UTILITY: STATIC METHODS ====================
  static formatTimeAgo(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Sasa hivi';
    if (diffMins < 60) return `Dakika ${diffMins} zilizopita`;
    if (diffHours < 24) return `Saa ${diffHours} zilizopita`;
    if (diffDays === 1) return 'Jana';
    return `Siku ${diffDays} zilizopita`;
  }

  static async getDashboardData(req) {
    try {
      console.log('Inapakia takwimu za dashboard...');

      // 1. TOTAL VIEWS - Last 30 days
      const [totalViewsResult] = await db.execute(`
        SELECT COUNT(*) as count FROM ad_views 
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      `);
      const totalViews = totalViewsResult[0]?.count || 0;

      // 2. ACTIVE ADS
      const [activeAdsResult] = await db.execute(
        'SELECT COUNT(*) as count FROM ads WHERE approved = 1 AND is_active = 1'
      );
      const activeAds = activeAdsResult[0]?.count || 0;

      // 3. DATA DISTRIBUTED (in GB) — combines lifetime earned/used customer bytes & ad views
      const [dataDistributedResult] = await db.execute(`
        SELECT
          COALESCE(SUM(GREATEST(COALESCE(total_data_earned, 0), COALESCE(free_bytes, 0)) + COALESCE(total_data_used, 0)), 0) as user_bytes
        FROM users WHERE role = "customer"
      `);
      const [adBytesResult] = await db.execute(`
        SELECT COALESCE(SUM(data_earned), 0) as ad_bytes FROM ad_views
      `);
      const distributedBytes = Math.max(
        Number(dataDistributedResult[0]?.user_bytes || 0),
        Number(adBytesResult[0]?.ad_bytes || 0)
      );
      const dataDistributed = (distributedBytes / (1024 * 1024 * 1024)).toFixed(2);

      // 4. COMPLETION RATE
      const [completionResult] = await db.execute(`
        SELECT
          CASE
            WHEN COUNT(*) = 0 THEN 0
            ELSE ROUND(AVG(CASE WHEN av.watched_duration >= a.duration THEN 1 ELSE 0 END) * 100, 2)
          END as rate
        FROM ad_views av
        JOIN ads a ON av.ad_id = a.id
        WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      `);
      const completionRate = completionResult[0]?.rate || 0;

      // 5. VIEWS TREND - Last 7 days
      const viewsTrend = [];
      for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = date.toISOString().split('T')[0];
        const [dailyResult] = await db.execute(
          `SELECT COUNT(*) as total FROM ad_views WHERE DATE(created_at) = ?`,
          [dateStr]
        );
        viewsTrend.push({
          date: dateStr,
          total: dailyResult[0]?.total || 0
        });
      }

      // 6. ACTIVE ADS LIST
      const [activeAdsListResult] = await db.execute(`
        SELECT a.id, a.title, a.approved, COUNT(av.id) as views, a.created_at
        FROM ads a
        LEFT JOIN ad_views av ON a.id = av.ad_id
        WHERE a.approved = 1 AND a.is_active = 1
        GROUP BY a.id
        ORDER BY a.created_at DESC
        LIMIT 5
      `);
      const activeAdsList = activeAdsListResult || [];

      // 7. PENDING APPROVALS
      const [pendingApprovalsResult] = await db.execute(`
        SELECT a.id, a.title, u.name as sponsor_name, a.video_url, a.created_at
        FROM ads a
        LEFT JOIN users u ON a.sponsor_id = u.id
        WHERE a.approved = 0
        ORDER BY a.created_at DESC
        LIMIT 5
      `);
      const pendingApprovals = pendingApprovalsResult || [];

      // 8. RECENT ACTIVITY
      const recentActivity = [];
      
      const [recentViews] = await db.execute(`
        SELECT av.created_at, a.title, u.name as user_name
        FROM ad_views av
        JOIN ads a ON av.ad_id = a.id
        JOIN users u ON av.user_id = u.id
        ORDER BY av.created_at DESC
        LIMIT 3
      `);
      recentViews.forEach(view => {
        recentActivity.push({
          icon: 'eye',
          description: `${view.user_name} ametazama "${view.title}"`,
          time: AdminController.formatTimeAgo(view.created_at)
        });
      });

      const [recentVouchers] = await db.execute(`
        SELECT v.used_at, p.name as package_name, u.name as user_name
        FROM vouchers v
        JOIN packages p ON v.package_id = p.id
        JOIN users u ON v.used_by = u.id
        WHERE v.is_used = 1
        ORDER BY v.used_at DESC
        LIMIT 2
      `);
      recentVouchers.forEach(voucher => {
        recentActivity.push({
          icon: 'money-bill-wave',
          description: `${voucher.user_name} ametumia voucher ya ${voucher.package_name}`,
          time: AdminController.formatTimeAgo(voucher.used_at)
        });
      });

      // 9. CHART DATA
      const chartData = {
        labels: viewsTrend.map(item => {
          const date = new Date(item.date);
          return date.toLocaleDateString('sw-TZ', { day: 'numeric', month: 'short' });
        }),
        data: viewsTrend.map(item => item.total)
      };

      // 10. ROUTER STATS & DEVICE SENSOR LOCATIONS (using live WireGuard peer state)
      const [routerRows] = await db.execute(`
        SELECT m.id, m.router_id, m.router_name, m.model, m.ssid, m.status, m.setup_status,
               m.cpu_load, m.memory_usage, m.active_users, m.wireguard_ip, m.last_seen, m.last_heartbeat_at,
               m.location_id,
               COALESCE(m.location_name, l.name) as location_name,
               COALESCE(m.location_city, l.city) as city,
               COALESCE(m.location_region, l.region) as region,
               COALESCE(m.location_address, l.address) as location_address,
               COALESCE(m.latitude, l.latitude) as latitude,
               COALESCE(m.longitude, l.longitude) as longitude,
               l.coverage_radius_m,
               CASE
                 WHEN m.latitude IS NOT NULL AND m.longitude IS NOT NULL THEN 'device_sensor'
                 WHEN l.latitude IS NOT NULL AND l.longitude IS NOT NULL THEN 'site_location'
                 ELSE 'unassigned'
               END as location_source
        FROM mikrotiks m
        LEFT JOIN locations l ON m.location_id = l.id
        WHERE m.is_active = 1
        ORDER BY m.id DESC
      `);
      let wgResult = { success: false, peers: [] };
      try {
        const wireguardService = require('../utils/wireguard');
        wgResult = await wireguardService.getWireGuardPeers();
      } catch (_) {}
      const wgPeers = new Map((wgResult?.peers || []).map(peer => [String(peer.routerId), peer]));
      const routerLocations = (routerRows || []).map(r => {
        const peer = wgPeers.get(String(r.router_id));
        const liveOnline = r.setup_status === 'configured' && wgResult?.success === true && peer?.status === 'online';
        return {
          ...stripRouterSecrets(r),
          status: liveOnline ? 'online' : 'offline',
          peerState: peer?.peerState || (wgResult?.success === false ? 'status_source_unavailable' : 'not_approved'),
          lastHandshakeAt: peer?.lastHandshakeAt || null
        };
      });
      const totalRouters = routerLocations.length;
      const onlineRouters = routerLocations.filter(r => r.status === 'online').length;

      // 11. ACTIVE USERS (users with active paid time or active rewarded MB)
      const [activeUsersResult] = await db.execute(`
        SELECT COUNT(*) as count FROM users
        WHERE role = 'customer' AND is_active = 1
          AND ((usage_until > NOW() AND (paid_data_limit_bytes = 0 OR paid_bytes_remaining > 0)) OR free_bytes > 0)
      `);
      const activeUsers = activeUsersResult[0]?.count || 0;

      // 12. TOTAL USERS
      const [totalUsersResult] = await db.execute(`
        SELECT COUNT(*) as count FROM users WHERE role = 'customer'
      `);
      const totalUsers = totalUsersResult[0]?.count || 0;

      console.log('Takwimu zimepakuliwa kikamilifu');
      return {
        totalViews,
        activeAds,
        dataDistributed,
        completionRate,
        viewsTrend,
        activeAdsList,
        pendingApprovals,
        recentActivity,
        chartData,
        online_routers: onlineRouters,
        total_routers: totalRouters,
        routerLocations,
        active_users: activeUsers,
        total_users: totalUsers
      };
    } catch (error) {
      console.error('Hitilafu katika dashboard stats:', error);
      return {
        totalViews: 0,
        activeAds: 0,
        dataDistributed: 0,
        completionRate: 0,
        viewsTrend: Array.from({ length: 7 }, (_, i) => ({
          date: new Date(Date.now() - (6 - i) * 86400000).toISOString().split('T')[0],
          total: 0
        })),
        activeAdsList: [],
        pendingApprovals: [],
        recentActivity: [
          { icon: 'info-circle', description: 'Mfumo upo tayari', time: 'Sasa hivi' }
        ],
        chartData: {
          labels: ['Leo', 'Jana', 'Juzi', '3', '4', '5', '6'],
          data: [0, 0, 0, 0, 0, 0, 0]
        },
        online_routers: 0,
        total_routers: 0,
        active_users: 0,
        total_users: 0
      };
    }
  }

  // ==================== DASHBOARD METHODS ====================
  async dashboardStats(req, res) {
    try {
      const data = await AdminController.getDashboardData(req);
      return res.json({ success: true, ...data });
    } catch (error) {
      console.error('Hitilafu katika dashboard stats API:', error);
      return res.status(500).json({
        success: false,
        message: 'Hitilafu katika kupakua takwimu',
        error: error.message
      });
    }
  }

  // ==================== VIDEO UPLOAD METHODS ====================
  async uploadVideo(req, res) {
    try {
      console.log('Kupakia video mpya...');
      
      if (!req.files || !req.files.video) {
        return res.status(400).json({
          success: false,
          message: 'Tafadhali chagua faili ya video'
        });
      }

      const videoFile = req.files.video;
      const { title, description, sponsor_id, duration, reward_bytes, is_active } = req.body;

      if (!title || !description || !sponsor_id) {
        return res.status(400).json({
          success: false,
          message: 'Jina, maelezo na mdhamini vinahitajika'
        });
      }

      const allowedMimeTypes = ['video/mp4', 'video/mkv', 'video/avi', 'video/mov', 'video/wmv'];
      if (!allowedMimeTypes.includes(videoFile.mimetype)) {
        return res.status(400).json({
          success: false,
          message: 'Tafadhali chagua faili ya video sahihi (MP4, MKV, AVI, MOV, WMV)'
        });
      }

      const maxSize = 100 * 1024 * 1024;
      if (videoFile.size > maxSize) {
        return res.status(400).json({
          success: false,
          message: 'Faili ni kubwa sana. Ukubwa upewa ni 100MB pekee'
        });
      }

      const fileExtension = path.extname(videoFile.name);
      const fileName = `ad_${Date.now()}${fileExtension}`;
      const uploadPath = path.join(__dirname, '../public/uploads/videos', fileName);
      const uploadDir = path.dirname(uploadPath);

      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      await videoFile.mv(uploadPath);
      const videoUrl = `/uploads/videos/${fileName}`;
      const rewardBytes = parseInt(reward_bytes) * 1024 * 1024;
      const detectedDuration = getMp4DurationSeconds(uploadPath);
      const requestedDuration = parseInt(duration, 10);
      const resolvedDuration = detectedDuration && (!requestedDuration || requestedDuration > detectedDuration)
        ? detectedDuration
        : (requestedDuration || detectedDuration || 30);

      const [result] = await db.execute(
        `INSERT INTO ads
        (title, description, image_url, video_url, duration, reward_bytes, sponsor_id, approved, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          title,
          description,
          '/images/default-ad-thumbnail.jpg',
          videoUrl,
          resolvedDuration,
          rewardBytes || 10485760,
          sponsor_id,
          1,
          is_active ? 1 : 1
        ]
      );

      console.log('Video imepakiwa kikamilifu:', { title, videoUrl, adId: result.insertId });
      return res.json({
        success: true,
        message: 'Video imepakiwa kikamilifu na imeongezwa kwenye matangazo',
        data: { id: result.insertId, title, video_url: videoUrl }
      });
    } catch (error) {
      console.error('Hitilafu wakati wa kupakia video:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupakia video',
        error: error.message
      });
    }
  }

  // ==================== VIDEO ADS METHODS ====================
  async getVideoAds(req, res) {
    try {
      const [ads] = await db.execute(`
        SELECT a.*, u.name as sponsor_name,
               COUNT(av.id) as views_count,
               COALESCE(SUM(av.data_earned), 0) as total_data_distributed
        FROM ads a
        LEFT JOIN users u ON a.sponsor_id = u.id
        LEFT JOIN ad_views av ON a.id = av.ad_id
        WHERE a.video_url IS NOT NULL AND a.video_url != ''
        GROUP BY a.id
        ORDER BY a.created_at DESC
      `);
      return res.json({ success: true, data: ads, count: ads.length });
    } catch (error) {
      console.error('Hitilafu wakati wa kupata matangazo ya video:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata matangazo', error: error.message });
    }
  }

  // ==================== PACKAGES METHODS ====================
  async getPackages(req, res) {
    try {
      console.log('Inapakia vifurushi kutoka database...');
      const [packages] = await db.execute(`
        SELECT id, name, description, duration_hours, price, is_active
        FROM packages
        WHERE is_active = 1
        ORDER BY price ASC
      `);
      console.log('Vifurushi vilivyopatikana:', packages.length);
      return res.json({ success: true, data: packages, count: packages.length });
    } catch (error) {
      console.error('Hitilafu katika kupata vifurushi:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata vifurushi', error: error.message });
    }
  }

  // ==================== VOUCHER METHODS ====================
  async generateVoucher(req, res) {
    let conn = null;
    try {
      const { issuedto, vouchers } = req.body;
      console.log('Voucher generation request:', { issuedto, vouchers });

      if (!issuedto || !String(issuedto).trim()) {
        return res.status(400).json({ success: false, message: 'Tafadhali ingiza jina la mtoa huduma' });
      }
      if (!vouchers || typeof vouchers !== 'object' || Object.keys(vouchers).length === 0) {
        return res.status(400).json({ success: false, message: 'Tafadhali chagua angalau kifurushi kimoja' });
      }

      const [dbPackages] = await db.execute(
        'SELECT id, name, price, duration_hours, is_active FROM packages'
      );
      const packageByKey = new Map();
      for (const pkg of dbPackages || []) {
        packageByKey.set(String(pkg.id), pkg);
        if (pkg.name) packageByKey.set(String(pkg.name).trim().toUpperCase(), pkg);
      }

      const requestedItems = [];
      let totalVouchersRequested = 0;
      for (const [rawKey, count] of Object.entries(vouchers)) {
        const quantity = parseInt(count, 10);
        if (Number.isNaN(quantity) || quantity < 0) {
          return res.status(400).json({ success: false, message: `Idadi ya ${rawKey} si sahihi` });
        }
        if (quantity === 0) continue;
        const matchedPkg = packageByKey.get(String(rawKey).trim()) ||
          packageByKey.get(String(rawKey).trim().toUpperCase());
        if (!matchedPkg) {
          return res.status(400).json({ success: false, message: `Kifurushi "${rawKey}" hakipatikani kwenye mfumo` });
        }
        requestedItems.push({ pkg: matchedPkg, quantity });
        totalVouchersRequested += quantity;
      }

      if (totalVouchersRequested === 0) {
        return res.status(400).json({ success: false, message: 'Tafadhali ingiza idadi ya vouchers' });
      }
      if (totalVouchersRequested > 50000) {
        return res.status(400).json({ success: false, message: 'Idadi ya jumla ya vouchers haizidi 50,000 kwa mara moja' });
      }

      const executor = typeof db.getConnection === 'function' ? await db.getConnection() : db;
      if (executor !== db) {
        conn = executor;
        if (typeof conn.beginTransaction === 'function') await conn.beginTransaction();
      }

      const [batches] = await executor.execute('SELECT MAX(id) as maxId FROM voucher_batches');
      const nextBatchNumber = Number(batches[0]?.maxId || 0) + 1;
      const batchName = `BATCH-${new Date().toLocaleString('en-US', { month: 'short' }).toUpperCase()}-${nextBatchNumber.toString().padStart(3, '0')}`;

      const [batchResult] = await executor.execute(
        'INSERT INTO voucher_batches (batch_name, issued_to, total_vouchers, total_value, created_by) VALUES (?, ?, ?, ?, ?)',
        [batchName, String(issuedto).trim(), 0, 0, req.session?.admin_user?.id || 3]
      );
      const batchId = batchResult.insertId;

      const allVouchers = [];
      const generatedCodes = new Set();
      let totalVouchersGenerated = 0;
      let totalValue = 0;

      for (const { pkg, quantity } of requestedItems) {
        const unitPrice = Number(pkg.price || 0);
        const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
        for (let i = 0; i < quantity; i++) {
          let code = await adminController.generateUniqueVoucher(executor, generatedCodes);
          generatedCodes.add(code);
          allVouchers.push([
            code,
            pkg.id,
            unitPrice,
            0, null, null,
            batchId,
            expiresAt
          ]);
          totalVouchersGenerated++;
          totalValue += unitPrice;
        }
      }

      const chunkSize = 500;
      for (let offset = 0; offset < allVouchers.length; offset += chunkSize) {
        const chunk = allVouchers.slice(offset, offset + chunkSize);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(',');
        await executor.execute(
          `INSERT INTO vouchers (voucher_code, package_id, price, is_used, used_at, used_by, batch_id, expires_at) VALUES ${placeholders}`,
          chunk.flat()
        );
      }

      await executor.execute(
        'UPDATE voucher_batches SET total_vouchers = ?, total_value = ? WHERE id = ?',
        [totalVouchersGenerated, totalValue, batchId]
      );

      if (conn && typeof conn.commit === 'function') await conn.commit();

      console.log(`Vouchers zimeundwa kikamilifu: ${totalVouchersGenerated} vouchers, Jumla: TSH ${totalValue.toLocaleString()}`);
      return res.json({
        success: true,
        message: `Vouchers ${totalVouchersGenerated.toLocaleString()} zimeundwa kikamilifu!`,
        batchId,
        count: totalVouchersGenerated,
        totalValue,
        batchName,
        pdfUrl: `/api/admin/vouchers/batch/${batchId}/pdf`
      });
    } catch (error) {
      if (conn && typeof conn.rollback === 'function') {
        try { await conn.rollback(); } catch (_) {}
      }
      console.error('Hitilafu katika kuunda vouchers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuunda vouchers', error: error.message });
    } finally {
      if (conn && typeof conn.release === 'function') {
        try { conn.release(); } catch (_) {}
      }
    }
  }

  async generateUniqueVoucher(executor = db, reservedCodes = null) {
    let code;
    let exists = true;
    let attempts = 0;
    while (exists && attempts < 12) {
      const num = crypto.randomInt(100000, 999999);
      code = `HOT${num}`;
      if (reservedCodes && reservedCodes.has(code)) {
        attempts++;
        continue;
      }
      const [vouchers] = await executor.execute('SELECT id FROM vouchers WHERE voucher_code = ?', [code]);
      exists = vouchers.length > 0;
      attempts++;
    }
    if (exists) {
      code = `HOT${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    }
    return code;
  }

  async getBatches(req, res) {
    try {
      console.log('Inapakia batches kutoka database...');
      const [batches] = await db.execute(`
        SELECT vb.*, u.name as created_by_name,
               DATE_FORMAT(vb.created_at, '%Y-%m-%d %H:%i:%s') as formatted_date
        FROM voucher_batches vb
        LEFT JOIN users u ON vb.created_by = u.id
        ORDER BY vb.created_at DESC
        LIMIT 50
      `);
      console.log('Batches zilizopatikana:', batches.length);
      return res.json({ success: true, data: batches, count: batches.length });
    } catch (error) {
      console.error('Hitilafu katika kupata batches:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata batches', error: error.message });
    }
  }

  async getVoucherReport(req, res) {
    try {
      const { startDate, endDate, limit = 100 } = req.query;
      let query = `
        SELECT v.voucher_code, p.name as package_name, v.price, v.is_used, v.used_at,
               u.name as used_by_name, u.phone_number, vb.batch_name, vb.issued_to, vb.created_at as batch_date
        FROM vouchers v
        LEFT JOIN packages p ON v.package_id = p.id
        LEFT JOIN users u ON v.used_by = u.id
        LEFT JOIN voucher_batches vb ON v.batch_id = vb.id
        WHERE 1=1
      `;
      let params = [];
      if (startDate && endDate) {
        query += ' AND DATE(vb.created_at) BETWEEN ? AND ?';
          params.push(startDate, endDate);
      }
      query += ` ORDER BY v.created_at DESC LIMIT ${parseInt(limit)}`;
      const [vouchers] = await db.execute(query, params);
      return res.json({ success: true, data: vouchers, count: vouchers.length });
    } catch (error) {
      console.error('Hitilafu katika voucher report:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata ripoti ya vouchers', error: error.message });
    }
  }

  async getVouchersByBatch(req, res) {
    try {
      const { batchId } = req.params;
      const [vouchers] = await db.execute(`
        SELECT v.voucher_code, p.name as package_name, v.price, v.is_used, v.used_at,
               u.name as used_by_name, u.phone_number
        FROM vouchers v
        LEFT JOIN packages p ON v.package_id = p.id
        LEFT JOIN users u ON v.used_by = u.id
        WHERE v.batch_id = ?
        ORDER BY v.id DESC
      `, [batchId]);
      const [batchInfo] = await db.execute(`
        SELECT batch_name, issued_to, total_vouchers, total_value, created_at
        FROM voucher_batches WHERE id = ?
      `, [batchId]);
      return res.json({
        success: true,
        data: vouchers,
        count: vouchers.length,
        batchInfo: batchInfo[0] || null
      });
    } catch (error) {
      console.error('Hitilafu katika kupata vouchers za batch:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata vouchers', error: error.message });
    }
  }

  async downloadBatchPdf(req, res) {
    try {
      const { batchId } = req.params;
      const [batchInfo] = await db.execute(
        'SELECT id, batch_name, issued_to, total_vouchers, total_value, created_at FROM voucher_batches WHERE id = ?',
        [batchId]
      );
      if (!batchInfo || batchInfo.length === 0) {
        return res.status(404).json({ success: false, message: 'Batch haijapatikana' });
      }
      const [vouchers] = await db.execute(`
        SELECT v.voucher_code, v.price, v.is_used, v.expires_at,
               p.name AS package_name, p.duration_hours
        FROM vouchers v
        LEFT JOIN packages p ON v.package_id = p.id
        WHERE v.batch_id = ?
        ORDER BY v.id ASC
      `, [batchId]);

      const batch = batchInfo[0];
      const pdfBuffer = generateVoucherBatchPdf({ batchInfo: batch, vouchers });
      const safeName = String(batch.batch_name || `batch-${batchId}`).replace(/[^a-zA-Z0-9_-]/g, '-');
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `attachment; filename="hotbando-${safeName}.pdf"`);
      res.set('Cache-Control', 'no-store');
      return res.status(200).send(pdfBuffer);
    } catch (error) {
      console.error('Hitilafu katika kuunda PDF ya vouchers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuunda PDF ya vouchers', error: error.message });
    }
  }

  async getSalesSummary(req, res) {
    try {
      const today = new Date().toISOString().split('T')[0];
      const [todaySales] = await db.execute(
        `SELECT COALESCE(SUM(price), 0) as total FROM vouchers WHERE is_used = 1 AND DATE(used_at) = ?`,
        [today]
      );
      const [totalUsers] = await db.execute('SELECT COUNT(*) as count FROM users WHERE role = "customer"');
      const [activeSubs] = await db.execute('SELECT COUNT(*) as count FROM users WHERE usage_until > NOW() AND role = "customer"');
      const [totalRevenue] = await db.execute('SELECT COALESCE(SUM(price), 0) as total FROM vouchers WHERE is_used = 1');

      const salesTrend = [];
      for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = date.toISOString().split('T')[0];
        const [daily] = await db.execute(
          `SELECT COALESCE(SUM(price), 0) as total FROM vouchers WHERE is_used = 1 AND DATE(used_at) = ?`,
          [dateStr]
        );
        salesTrend.push({ date: dateStr, total: parseFloat(daily[0].total) || 0 });
      }

      return res.json({
        success: true,
        todaySales: parseFloat(todaySales[0].total) || 0,
        totalUsers: totalUsers[0].count || 0,
        activeSubscriptions: activeSubs[0].count || 0,
        totalRevenue: parseFloat(totalRevenue[0].total) || 0,
        trend: salesTrend
      });
    } catch (error) {
      console.error('Hitilafu katika sales summary:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata muhtasari wa mauzo', error: error.message });
    }
  }

  async getVoucherStats(req, res) {
    try {
      console.log('Inapakia takwimu za vouchers...');
      const today = new Date().toISOString().split('T')[0];
      const [usedTodayResult] = await db.execute(
        `SELECT COUNT(*) as count FROM vouchers WHERE is_used = 1 AND DATE(used_at) = ?`,
        [today]
      );
      const [availableResult] = await db.execute('SELECT COUNT(*) as count FROM vouchers WHERE is_used = 0');
      const usedToday = usedTodayResult[0]?.count || 0;
      const available = availableResult[0]?.count || 0;
      console.log('Takwimu za vouchers:', { usedToday, available });
      return res.json({ success: true, usedToday, availableVouchers: available });
    } catch (error) {
      console.error('Hitilafu katika kupata takwimu za vouchers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata takwimu za vouchers', error: error.message });
    }
  }

  // ==================== ANALYTICS METHODS ====================
  async getAnalyticsStats(req, res) {
    try {
        const [totalViews] = await db.execute(`
            SELECT COUNT(*) as count FROM ad_views 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        
        const [completion] = await db.execute(`
            SELECT
                CASE
                    WHEN COUNT(*) = 0 THEN 0
                    ELSE ROUND(AVG(CASE WHEN av.watched_duration >= a.duration THEN 1 ELSE 0 END) * 100, 2)
                END as rate
            FROM ad_views av
            JOIN ads a ON av.ad_id = a.id
            WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        
        const [avgWatchTime] = await db.execute(`
            SELECT COALESCE(AVG(watched_duration), 0) as avgTime
            FROM ad_views
            WHERE watched_duration > 0
            AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);

        const [totalClicks] = await db.execute(`
            SELECT COUNT(*) as count FROM ad_views 
            WHERE watched_duration >= 10
            AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);

        const [uniqueViewers] = await db.execute(`
            SELECT COUNT(DISTINCT user_id) as count FROM ad_views 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);

        return res.json({
            success: true,
            totalViews: totalViews[0].count || 0,
            completionRate: completion[0].rate || 0,
            avgWatchTime: Math.round(avgWatchTime[0].avgTime || 0),
            totalClicks: totalClicks[0].count || 0,
            uniqueViewers: uniqueViewers[0].count || 0
        });
    } catch (error) {
        console.error('Hitilafu katika analytics stats:', error);
        return res.status(500).json({
            success: false,
            message: 'Imeshindikana kupata takwimu za analytics',
            error: error.message
        });
    }
}

  async adminAnalytics(req, res) {
    try {
      const [totalViews] = await db.execute(`
        SELECT COUNT(*) as count FROM ad_views
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      `);
      const [completion] = await db.execute(`
        SELECT
          CASE
            WHEN COUNT(*) = 0 THEN 0
            ELSE ROUND(AVG(CASE WHEN av.watched_duration >= a.duration THEN 1 ELSE 0 END) * 100, 2)
          END as rate
        FROM ad_views av
        JOIN ads a ON av.ad_id = a.id
        WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      `);
      const [avgWatchTime] = await db.execute(`
        SELECT COALESCE(AVG(watched_duration), 0) as avgTime
        FROM ad_views
        WHERE watched_duration > 0
        AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      `);

      const salesTrend = [];
      for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = date.toISOString().split('T')[0];
        const [daily] = await db.execute(
          `SELECT COALESCE(SUM(price), 0) as total FROM vouchers WHERE is_used = 1 AND DATE(used_at) = ?`,
          [dateStr]
        );
        salesTrend.push({
          date: dateStr,
          total: parseFloat(daily[0].total) || 0
        });
      }

      const [popularPackages] = await db.execute(`
        SELECT p.name, COUNT(*) as count,
               ROUND((COUNT(*) / (SELECT COUNT(*) FROM vouchers WHERE is_used = 1) * 100), 2) as percentage
        FROM vouchers v
        JOIN packages p ON v.package_id = p.id
        WHERE v.is_used = 1
        GROUP BY p.name
        ORDER BY count DESC
        LIMIT 5
      `);

      const [viewsByLocation] = await db.execute(`
        SELECT u.location, COUNT(av.id) as count,
               ROUND((COUNT(av.id) / (SELECT COUNT(*) FROM ad_views) * 100), 2) as percentage
        FROM ad_views av
        JOIN users u ON av.user_id = u.id
        WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        GROUP BY u.location
        ORDER BY count DESC
        LIMIT 5
      `);

      return res.json({
        success: true,
        totalViews: totalViews[0].count || 0,
        completionRate: completion[0].rate || 0,
        avgWatchTime: Math.round(avgWatchTime[0].avgTime || 0),
        salesTrend,
        popularPackages: popularPackages || [],
        viewsByLocation: viewsByLocation || []
      });
    } catch (error) {
      console.error('Hitilafu katika analytics:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupata takwimu',
        error: error.message
      });
    }
  }




  async reportsData(req, res) {
    try {
      const [totalAdViews] = await db.execute(`
        SELECT COUNT(*) as count FROM ad_views
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      `);
      const [newUsers] = await db.execute(`
        SELECT COUNT(*) as count FROM users
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) AND role = "customer"
      `);
      const [pendingApprovals] = await db.execute(
        'SELECT COUNT(*) as count FROM ads WHERE approved = 0'
      );
      return res.json({
        success: true,
        totalAdViews: totalAdViews[0].count || 0,
        newUsers: newUsers[0].count || 0,
        pendingApprovals: pendingApprovals[0].count || 0
      });
    } catch (error) {
      console.error('Hitilafu katika reports data:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupata data ya ripoti',
        error: error.message
      });
    }
  }


  async getAnalyticsData(req, res) {
    try {
        console.log('📊 Inapakia data halisi ya analytics...');
        
        // 1. TOTAL VIEWS - Last 30 days
        const [totalViewsResult] = await db.execute(`
            SELECT COUNT(*) as count FROM ad_views 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        const totalViews = totalViewsResult[0]?.count || 0;

        // 2. COMPLETION RATE
        const [completionResult] = await db.execute(`
            SELECT
                CASE
                    WHEN COUNT(*) = 0 THEN 0
                    ELSE ROUND(AVG(CASE WHEN av.watched_duration >= a.duration THEN 1 ELSE 0 END) * 100, 2)
                END as rate
            FROM ad_views av
            JOIN ads a ON av.ad_id = a.id
            WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        const completionRate = completionResult[0]?.rate || 0;

        // 3. AVERAGE WATCH TIME
        const [avgWatchTimeResult] = await db.execute(`
            SELECT COALESCE(AVG(watched_duration), 0) as avgTime
            FROM ad_views
            WHERE watched_duration > 0
            AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        const avgWatchTime = Math.round(avgWatchTimeResult[0]?.avgTime || 0);

        // 4. TOTAL CLICKS (estimated from views with good watch time)
        const [totalClicksResult] = await db.execute(`
            SELECT COUNT(*) as count FROM ad_views 
            WHERE watched_duration >= 10
            AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        const totalClicks = totalClicksResult[0]?.count || 0;

        // 5. UNIQUE VIEWERS
        const [uniqueViewersResult] = await db.execute(`
            SELECT COUNT(DISTINCT user_id) as count FROM ad_views 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        `);
        const uniqueViewers = uniqueViewersResult[0]?.count || 0;

        // 6. VIEWS TREND - Last 7 days
        const viewsTrend = [];
        for (let i = 6; i >= 0; i--) {
            const date = new Date();
            date.setDate(date.getDate() - i);
            const dateStr = date.toISOString().split('T')[0];
            const [dailyResult] = await db.execute(
                `SELECT COUNT(*) as total FROM ad_views WHERE DATE(created_at) = ?`,
                [dateStr]
            );
            viewsTrend.push({
                date: dateStr,
                total: dailyResult[0]?.total || 0
            });
        }

        console.log('✅ Data ya analytics imepakuliwa:', {
            totalViews,
            completionRate,
            avgWatchTime,
            totalClicks,
            uniqueViewers
        });

        return res.json({
            success: true,
            data: {
                totalViews,
                completionRate,
                avgWatchTime,
                totalClicks,
                uniqueViewers,
                viewsTrend
            }
        });

    } catch (error) {
        console.error('❌ Hitilafu katika kupata data ya analytics:', error);
        return res.status(500).json({
            success: false,
            message: 'Imeshindikana kupata data ya analytics',
            error: error.message
        });
    }
}

async getAdViewsForAnalytics(req, res) {
    try {
        console.log('📈 Inapakia data ya maonyesho ya matangazo...');
        
        const [adViews] = await db.execute(`
            SELECT 
                av.id,
                av.ad_id,
                av.user_id,
                av.watched_duration,
                av.data_earned,
                av.created_at,
                a.title,
                a.duration as ad_duration,
                u.name as user_name,
                u.location
            FROM ad_views av
            JOIN ads a ON av.ad_id = a.id
            JOIN users u ON av.user_id = u.id
            WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
            ORDER BY av.created_at DESC
            LIMIT 1000
        `);

        console.log(`✅ ${adViews.length} records za ad views zimepatikana`);

        return res.json({
            success: true,
            data: adViews,
            count: adViews.length
        });

    } catch (error) {
        console.error('❌ Hitilafu katika kupata ad views:', error);
        return res.status(500).json({
            success: false,
            message: 'Imeshindikana kupata data ya maonyesho',
            error: error.message
        });
    }
}

  // ==================== USER/CUSTOMER METHODS ====================
  async getCustomers(req, res) {
    try {
      const { search, page = 1, limit = 50 } = req.query;
      const offset = (page - 1) * limit;
      let query = `
        SELECT
          id, name, phone_number, package, location,
          moneyspent, usage_start, usage_until,
          free_bytes / (1024*1024) as free_mb,
          mac_address, last_router_id, is_active,
          created_at, updated_at
        FROM users
        WHERE role = 'customer'
      `;
      let params = [];
      if (search) {
        query += ' AND (phone_number LIKE ? OR name LIKE ? OR mac_address LIKE ? OR location LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      query += ` ORDER BY id DESC LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`;
      const [customers] = await db.execute(query, params);

      let countQuery = 'SELECT COUNT(*) as total FROM users WHERE role = "customer"';
      if (search) {
        countQuery += ' AND (phone_number LIKE ? OR name LIKE ? OR mac_address LIKE ? OR location LIKE ?)';
      }
      const [totalResult] = await db.execute(
        countQuery,
        search ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`] : []
      );

      return res.json({
        success: true,
        data: customers,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: totalResult[0].total,
          pages: Math.ceil(totalResult[0].total / limit)
        }
      });
    } catch (error) {
      console.error('Hitilafu katika kupata customers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata wateja', error: error.message });
    }
  }

  async getOnlineCustomers(req, res) {
    try {
      const [onlineCustomers] = await db.execute(`
        SELECT
          u.id, u.name, u.phone_number, u.mac_address,
          u.location, u.last_router_id, u.usage_until,
          TIMESTAMPDIFF(MINUTE, u.updated_at, NOW()) as minutes_ago,
          m.router_name, m.status as router_status
        FROM users u
        LEFT JOIN mikrotiks m ON u.last_router_id = m.router_id
        WHERE u.usage_until > NOW()
        AND u.updated_at > DATE_SUB(NOW(), INTERVAL 10 MINUTE)
        AND u.role = 'customer'
        ORDER BY u.updated_at DESC
      `);
      return res.json({
        success: true,
        data: onlineCustomers,
        count: onlineCustomers.length
      });
    } catch (error) {
      console.error('Hitilafu katika kupata online customers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata wateja walio online', error: error.message });
    }
  }

  async suspendCustomer(req, res) {
    try {
      const { id } = req.params;
      const { reason, suspended_until, is_permanent } = req.body;

      const [users] = await db.execute('SELECT id, name FROM users WHERE id = ? AND role = "customer"', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'Mtumiaji hakupatikana' });
      }

      await db.execute(
        'INSERT INTO user_suspensions (user_id, reason, suspended_by, suspended_until, is_permanent) VALUES (?, ?, ?, ?, ?)',
        [id, reason || 'Imesimamishwa na msimamizi', req.session.admin_user.id, is_permanent ? null : (suspended_until || null), is_permanent || 0]
      );
      await db.execute(
        'UPDATE users SET usage_until = NOW(), is_active = 0 WHERE id = ?',
        [id]
      );

      return res.json({ success: true, message: 'Mtumiaji amesimamishwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kusimamisha mtumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kusimamisha mtumiaji', error: error.message });
    }
  }

  async unsuspendCustomer(req, res) {
    try {
      const { id } = req.params;
      await db.execute('UPDATE users SET is_active = 1 WHERE id = ?', [id]);
      return res.json({ success: true, message: 'Mtumiaji amerejeshwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kurejesha mtumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kurejesha mtumiaji', error: error.message });
    }
  }

  async adjustCustomerSubscription(req, res) {
    try {
      const { id } = req.params;
      const { usage_until, package_name, free_bytes } = req.body;
      const updateFields = [];
      const params = [];

      if (usage_until) {
        updateFields.push('usage_until = ?');
        params.push(usage_until);
      }
      if (package_name) {
        updateFields.push('package = ?');
        params.push(package_name);
      }
      if (free_bytes !== undefined) {
        updateFields.push('free_bytes = ?');
        params.push(free_bytes);
      }
      updateFields.push('updated_at = NOW()');
      params.push(id);

      await db.execute(
        `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`,
        params
      );

      return res.json({ success: true, message: 'Usajili wa mtumiaji umeongezewa muda kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kurekebisha usajili:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kurekebisha usajili', error: error.message });
    }
  }

  async deleteCustomer(req, res) {
    try {
      const { id } = req.params;
      const [result] = await db.execute('DELETE FROM users WHERE id = ? AND role = "customer"', [id]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Mtumiaji hakupatikana' });
      }
      return res.json({ success: true, message: 'Mtumiaji amefutwa kikamilifu', deletedId: id });
    } catch (error) {
      console.error('Hitilafu katika kufuta mtumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kufuta mtumiaji', error: error.message });
    }
  }

  // ==================== ADVERTISEMENT METHODS ====================
  
  async getAdsToApprove(req, res) {
    try {
      const [ads] = await db.execute(`
        SELECT a.*, u.name as sponsor_name
        FROM ads a
        LEFT JOIN users u ON a.sponsor_id = u.id
        WHERE a.approved = 0
        ORDER BY a.created_at DESC
      `);
      return res.json({ success: true, data: ads, count: ads.length });
    } catch (error) {
      console.error('Hitilafu katika kupata matangazo ya kuidhinisha:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata matangazo', error: error.message });
    }
  }

  async approveAd(req, res) {
    try {
      const { id } = req.params;
      const [ads] = await db.execute('SELECT id FROM ads WHERE id = ?', [id]);
      if (ads.length === 0) {
        return res.status(404).json({ success: false, message: 'Tangazo hakupatikana' });
      }
      await db.execute('UPDATE ads SET approved = 1, is_active = 1, updated_at = NOW() WHERE id = ?', [id]);
      return res.json({ success: true, message: 'Tangazo limeidhinishwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kuidhinisha tangazo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuidhinisha tangazo', error: error.message });
    }
  }

  async declineAd(req, res) {
    try {
      const { id } = req.params;
      const [ads] = await db.execute('SELECT id FROM ads WHERE id = ?', [id]);
      if (ads.length === 0) {
        return res.status(404).json({ success: false, message: 'Tangazo hakupatikana' });
      }
      await db.execute('UPDATE ads SET is_active = 0, approved = 0 WHERE id = ?', [id]);
      return res.json({ success: true, message: 'Tangazo limekataliwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kukataa tangazo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kukataa tangazo', error: error.message });
    }
  }

  async getMyAds(req, res) {
    try {
      const adminId = req.session.admin_user.id;
      const [ads] = await db.execute(`
        SELECT a.*, COUNT(av.id) as views_count,
               COALESCE(SUM(av.data_earned), 0) as total_data_earned
        FROM ads a
        LEFT JOIN ad_views av ON a.id = av.ad_id
        WHERE a.sponsor_id = ?
        GROUP BY a.id
        ORDER BY a.created_at DESC
      `, [adminId]);
      return res.json({ success: true, data: ads, count: ads.length });
    } catch (error) {
      console.error('Hitilafu katika kupata matangazo yangu:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata matangazo', error: error.message });
    }
  }
  async getMyAdsAPI(req, res) {
  try {
    console.log('🔍 API: Fetching ads for user:', req.session.admin_user?.id);
    
    if (!req.session.admin_user || !req.session.admin_user.id) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - Please login first'
      });
    }

    const [ads] = await db.execute(`
      SELECT 
        a.id,
        a.title,
        a.description,
        a.video_url,
        a.duration,
        a.reward_bytes,
        a.sponsor_id,
        a.approved,
        a.is_active,
        a.created_at,
        a.updated_at,
        COUNT(av.id) as views_count,
        COALESCE(SUM(av.data_earned), 0) as total_data_earned
      FROM ads a
      LEFT JOIN ad_views av ON a.id = av.ad_id
      WHERE a.sponsor_id = ?
      GROUP BY a.id
      ORDER BY a.created_at DESC
    `, [req.session.admin_user.id]);

    console.log('✅ API: Ads found:', ads.length);

    return res.json({
      success: true,
      data: ads || [],
      count: ads.length
    });
  } catch (error) {
    console.error('❌ Hitilafu katika API my-ads:', error);
    return res.status(500).json({
      success: false,
      message: 'Imeshindikana kupakia matangazo',
      error: error.message
    });
  }
}

  async createAd(req, res) {
    try {
      const { title, description, image_url, video_url, duration, reward_bytes, sponsor_id } = req.body;
      if (!title || !description) {
        return res.status(400).json({ success: false, message: 'Jina na maelezo yanahitajika' });
      }
      await db.execute(
        'INSERT INTO ads (title, description, image_url, video_url, duration, reward_bytes, sponsor_id, approved, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())',
        [title, description, image_url, video_url, duration || 30, reward_bytes || 10485760, sponsor_id, 1, 1]
      );
      return res.json({ success: true, message: 'Tangazo limeundwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kuunda tangazo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuunda tangazo', error: error.message });
    }
  }

  async updateAd(req, res) {
    try {
      const { id } = req.params;
      const { title, description, image_url, video_url, duration, reward_bytes, is_active } = req.body;
      const [ads] = await db.execute('SELECT id FROM ads WHERE id = ?', [id]);
      if (ads.length === 0) {
        return res.status(404).json({ success: false, message: 'Tangazo hakupatikana' });
      }
      await db.execute(
        'UPDATE ads SET title = ?, description = ?, image_url = ?, video_url = ?, duration = ?, reward_bytes = ?, is_active = ?, updated_at = NOW() WHERE id = ?',
        [title, description, image_url, video_url, duration, reward_bytes, is_active, id]
      );
      return res.json({ success: true, message: 'Tangazo limebadilishwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kubadilisha tangazo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kubadilisha tangazo', error: error.message });
    }
  }

  // ==================== MIKROTIK ROUTER METHODS ====================
  async getRouters(req, res) {
    try {
      // hotspot_sessions is optional in production: use it when present, else
      // fall back to users-only counts so admin requests never hit ER_NO_SUCH_TABLE.
      const counts = routerCustomerCountSql(await hasHotspotSessions());
      const [routers] = await db.execute(`
        SELECT m.*,
               COALESCE(m.location_name, l.name) as location_name,
               COALESCE(m.location_city, l.city) as city,
               COALESCE(m.location_region, l.region) as region,
               COALESCE(m.location_address, l.address) as location_address,
               COALESCE(m.latitude, l.latitude) as latitude,
               COALESCE(m.longitude, l.longitude) as longitude,
               l.coverage_radius_m,
               CASE
                 WHEN m.latitude IS NOT NULL AND m.longitude IS NOT NULL THEN 'device_sensor'
                 WHEN l.latitude IS NOT NULL AND l.longitude IS NOT NULL THEN 'site_location'
                 ELSE 'unassigned'
               END as location_source,
               b.name as branch_name,
               ${counts.customerCount} as customer_count,
               ${counts.activeBundleUsers} as active_bundle_users
        FROM mikrotiks m
        LEFT JOIN locations l ON m.location_id = l.id
        LEFT JOIN branches b ON b.id = l.branch_id
        ORDER BY m.id DESC
      `);
      // The dashboard's operational status comes from the live per-router
      // handshake map. If host status is missing/invalid, fail closed to offline.
      const wireguardService = require('../utils/wireguard');
      const wgResult = await wireguardService.getWireGuardPeers();
      const wgPeers = new Map((wgResult?.peers || []).map(peer => [String(peer.routerId), peer]));
      const safeRouters = routers.map(router => {
        const safe = stripRouterSecrets(router);
        const peerInfo = wgPeers.get(String(router.router_id));
        safe.status = router.setup_status === 'configured' && wgResult?.success === true
          && peerInfo?.status === 'online' ? 'online' : 'offline';
        safe.peerState = peerInfo?.peerState || (wgResult?.success === false ? 'status_unavailable' : 'not_approved');
        return safe;
      });
      return res.json({
        success: true,
        routers: safeRouters,
        data: safeRouters,
        count: safeRouters.length,
        wireguard: {
          fleetState: wgResult?.fleetState || (wgResult?.success === false ? 'status_source_unavailable' : 'no_registered_peers'),
          managementAvailable: wgResult?.managementAvailable !== false,
          hostStatusVerified: Boolean(wgResult?.hostStatusVerified),
          hasRegisteredPeers: Boolean(wgResult?.hasRegisteredPeers),
          peerCount: wgResult?.peerCount ?? (wgResult?.peers || []).length,
          statusSummary: wgResult?.statusSummary || null,
          code: wgResult?.code || null
        }
      });
    } catch (error) {
      console.error('Hitilafu katika kupata routers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata routers', error: error.message });
    }
  }

  async getRouterHealth(req, res) {
    try {
      const { routerID } = req.query;
      const health = await mikrotikService.getRouterHealth(routerID || 'router-default');
      return res.json({ success: true, data: health });
    } catch (error) {
      console.error('Hitilafu katika kupata hali ya router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata hali ya router', error: error.message });
    }
  }

  async addRouter(req, res) {
    try {
      const { router_id, router_name, host, user, password, port, location_id, ssid, model, serial_number } = req.body;
      if (!router_id || !router_name || !host || !user || !password) {
        return res.status(400).json({ success: false, message: 'Taarifa zote za msingi zinahitajika' });
      }
      const detector = require('../utils/mikrotikDetector');
      const physical = await detector.verifyMikrotik(host, Number(port) || 8728, user, password);
      if (!physical.isMikrotik || !physical.serialNumber) {
        return res.status(409).json({ success: false, message: 'Router could not provide a verified stable hardware serial' });
      }
      if (serial_number && String(serial_number).trim() !== physical.serialNumber) {
        return res.status(409).json({ success: false, message: 'Supplied serial does not match the serial read from the router' });
      }
      const routerManager = require('../utils/routerManager');
      const result = await routerManager.registerVerifiedRouter({
        expectedRouterID: router_id,
        serialNumber: physical.serialNumber,
        routerName: router_name,
        host,
        user,
        password,
        port: Number(port) || 8728,
        ssid,
        model: model || physical.model,
        firmware: physical.firmware
      });
      if (!result.success) {
        const conflict = result.code === 'ROUTER_IDENTITY_CONFLICT';
        return res.status(conflict ? 409 : 400).json({ success: false, message: result.message, code: result.code });
      }
      if (location_id) await db.execute('UPDATE mikrotiks SET location_id = ? WHERE router_id = ?', [location_id, result.data.routerID]);
      return res.json({ success: true, message: 'Router imeongezwa kikamilifu', router: result.data });
    } catch (error) {
      console.error('Hitilafu katika kuongeza router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuongeza router', error: error.message });
    }
  }

  // Connect a PENDING router (zero-touch approval: owner clicks CONNECT)
  async connectRouter(req, res) {
    try {
      const { routerID } = req.params;
      const routerProvision = require('../utils/routerProvision');
      const result = await routerProvision.connectRouter(routerID, { ssid: req.body?.ssid || null });
      return res.json({
        success: true,
        message: 'Router imeunganishwa — itapakua config kwenye poll ijayo',
        router: stripRouterSecrets(result.router),
        wireguardIp: result.wireguardIp,
        status: result.status
      });
    } catch (error) {
      console.error('Hitilafu katika kuunganisha router:', error);
      return res.status(500).json({ success: false, message: error.message || 'Imeshindikana kuunganisha router', error: error.message });
    }
  }

  async updateRouter(req, res) {
    try {
      const { id } = req.params;
      const isNumeric = /^\d+$/.test(String(id));
      const [routers] = await db.execute(
        isNumeric ? 'SELECT * FROM mikrotiks WHERE id = ? OR router_id = ? LIMIT 1' : 'SELECT * FROM mikrotiks WHERE router_id = ? LIMIT 1',
        isNumeric ? [Number(id), String(id)] : [String(id)]
      );
      if (routers.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }
      const cur = routers[0];
      const body = req.body || {};
      const routerName = body.router_name ?? cur.router_name;
      const host = body.host ?? cur.host;
      const user = body.user ?? cur.user;
      const port = body.port !== undefined && body.port !== '' ? Number(body.port) : (cur.port || 8728);
      const ssid = body.ssid !== undefined ? body.ssid : cur.ssid;
      const status = body.status ?? cur.status ?? 'offline';
      const locationId = body.location_id !== undefined ? (body.location_id || null) : cur.location_id;

      let locationName = body.location_name !== undefined ? body.location_name : cur.location_name;
      let locationCity = body.location_city !== undefined ? body.location_city : cur.location_city;
      let locationRegion = body.location_region !== undefined ? body.location_region : cur.location_region;
      let locationAddress = body.location_address !== undefined ? body.location_address : cur.location_address;
      let latitude = body.latitude !== undefined && body.latitude !== '' && body.latitude !== null ? Number(body.latitude) : cur.latitude;
      let longitude = body.longitude !== undefined && body.longitude !== '' && body.longitude !== null ? Number(body.longitude) : cur.longitude;

      if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
        return res.status(400).json({ success: false, message: 'Latitude si sahihi (-90 hadi 90).' });
      }
      if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
        return res.status(400).json({ success: false, message: 'Longitude si sahihi (-180 hadi 180).' });
      }

      if (locationId && (latitude === null || longitude === null || !locationName)) {
        try {
          const [locs] = await db.execute('SELECT name, city, region, address, latitude, longitude FROM locations WHERE id = ? LIMIT 1', [locationId]);
          if (locs.length) {
            if (!locationName) locationName = locs[0].name;
            if (!locationCity) locationCity = locs[0].city;
            if (!locationRegion) locationRegion = locs[0].region;
            if (!locationAddress) locationAddress = locs[0].address;
            if (latitude === null && locs[0].latitude != null) latitude = Number(locs[0].latitude);
            if (longitude === null && locs[0].longitude != null) longitude = Number(locs[0].longitude);
          }
        } catch (_) {}
      }

      if (body.password) {
        await db.execute(
          `UPDATE mikrotiks SET router_name = ?, host = ?, user = ?, password = ?, port = ?, ssid = ?, status = ?,
            location_id = ?, location_name = ?, location_city = ?, location_region = ?, location_address = ?,
            latitude = ?, longitude = ?, updated_at = NOW() WHERE id = ?`,
          [routerName, host, user, require('../utils/encryption').encrypt(body.password), port, ssid, status,
            locationId, locationName ?? null, locationCity ?? null, locationRegion ?? null, locationAddress ?? null,
            latitude ?? null, longitude ?? null, cur.id]
        );
      } else {
        await db.execute(
          `UPDATE mikrotiks SET router_name = ?, host = ?, user = ?, port = ?, ssid = ?, status = ?,
            location_id = ?, location_name = ?, location_city = ?, location_region = ?, location_address = ?,
            latitude = ?, longitude = ?, updated_at = NOW() WHERE id = ?`,
          [routerName, host, user, port, ssid, status,
            locationId, locationName ?? null, locationCity ?? null, locationRegion ?? null, locationAddress ?? null,
            latitude ?? null, longitude ?? null, cur.id]
        );
      }

      if (latitude !== null && longitude !== null && (Number(cur.latitude) !== latitude || Number(cur.longitude) !== longitude)) {
        await db.execute(
          `INSERT INTO router_location_history (router_id, latitude, longitude, location_name, location_type, moved_at)
           VALUES (?, ?, ?, ?, 'admin_updated', NOW())`,
          [cur.router_id, latitude, longitude, locationName || cur.router_name || cur.router_id]
        ).catch(() => {});
      }

      return res.json({ success: true, message: 'Router imebadilishwa kikamilifu' });
    } catch (error) {
      console.error('Hitilafu katika kubadilisha router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kubadilisha router', error: error.message });
    }
  }

  async updateRouterLocation(req, res) {
    try {
      const { id } = req.params;
      const isNumeric = /^\d+$/.test(String(id));
      const [routers] = await db.execute(
        isNumeric ? 'SELECT * FROM mikrotiks WHERE id = ? OR router_id = ? LIMIT 1' : 'SELECT * FROM mikrotiks WHERE router_id = ? LIMIT 1',
        isNumeric ? [Number(id), String(id)] : [String(id)]
      );
      if (routers.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }
      const cur = routers[0];
      const body = req.body || {};
      const locationId = body.location_id !== undefined ? (body.location_id || null) : cur.location_id;
      const locationName = body.location_name !== undefined ? body.location_name : cur.location_name;
      const locationCity = body.location_city !== undefined ? body.location_city : cur.location_city;
      const locationRegion = body.location_region !== undefined ? body.location_region : cur.location_region;
      const locationAddress = body.location_address !== undefined ? body.location_address : cur.location_address;
      const latitude = body.latitude !== undefined && body.latitude !== '' && body.latitude !== null ? Number(body.latitude) : cur.latitude;
      const longitude = body.longitude !== undefined && body.longitude !== '' && body.longitude !== null ? Number(body.longitude) : cur.longitude;

      if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
        return res.status(400).json({ success: false, message: 'Latitude si sahihi (-90 hadi 90).' });
      }
      if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
        return res.status(400).json({ success: false, message: 'Longitude si sahihi (-180 hadi 180).' });
      }

      await db.execute(
        `UPDATE mikrotiks SET
          location_id = ?, location_name = ?, location_city = ?, location_region = ?, location_address = ?,
          latitude = ?, longitude = ?, updated_at = NOW() WHERE id = ?`,
        [locationId, locationName ?? null, locationCity ?? null, locationRegion ?? null, locationAddress ?? null,
          latitude ?? null, longitude ?? null, cur.id]
      );

      if (latitude !== null && longitude !== null) {
        await db.execute(
          `INSERT INTO router_location_history (router_id, latitude, longitude, location_name, location_type, moved_at)
           VALUES (?, ?, ?, ?, 'admin_pinned', NOW())`,
          [cur.router_id, latitude, longitude, locationName || cur.router_name || cur.router_id]
        ).catch(() => {});
      }

      return res.json({
        success: true,
        message: 'Mahali pa router pamehifadhiwa',
        location: {
          router_id: cur.router_id,
          location_id: locationId,
          location_name: locationName ?? null,
          location_city: locationCity ?? null,
          location_region: locationRegion ?? null,
          location_address: locationAddress ?? null,
          latitude: latitude ?? null,
          longitude: longitude ?? null
        }
      });
    } catch (error) {
      console.error('Hitilafu katika kuhifadhi eneo la router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuhifadhi eneo la router', error: error.message });
    }
  }

  async getRouterLocationHistory(req, res) {
    try {
      const { routerID } = req.params;
      const [rows] = await db.execute(
        'SELECT id, router_id, latitude, longitude, location_name, location_type, moved_at FROM router_location_history WHERE router_id = ? ORDER BY moved_at DESC LIMIT 30',
        [routerID]
      );
      return res.json({ success: true, history: rows || [] });
    } catch (error) {
      console.error('Hitilafu katika historia ya eneo la router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata historia ya eneo', error: error.message });
    }
  }

  async getRouterSessions(req, res) {
    try {
      const { routerID } = req.params;
      const sessions = await mikrotikService.getHotspotUsers(routerID);
      return res.json({ success: true, data: sessions, count: sessions.length });
    } catch (error) {
      console.error('Hitilafu katika kupata sessions za router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata sessions', error: error.message });
    }
  }

  async rebootRouter(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.rebootRouter(routerID);
      return res.json({
        success: result.success !== false,
        message: result.success !== false ? 'Router imeanzishwa upya' : 'Imeshindikana kuanzisha upya router'
      });
    } catch (error) {
      console.error('Hitilafu katika kuanzisha upya router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuanzisha upya router', error: error.message });
    }
  }

  async getRouterById(req, res) {
    try {
      const { id } = req.params;
      const [routers] = await db.execute('SELECT * FROM mikrotiks WHERE id = ? OR router_id = ?', [id, id]);
      if (routers.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }
      return res.json({ success: true, router: stripRouterSecrets(routers[0]) });
    } catch (error) {
      console.error('Hitilafu katika kupata router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata router', error: error.message });
    }
  }

  async getAllRoutersStatus(req, res) {
    try {
      const [routers] = await db.execute(`
        SELECT m.router_id, m.router_name, m.status, m.setup_status, m.setup_completed_at,
               m.wireguard_configured, m.last_seen, m.last_heartbeat_at, m.last_poll_at,
               m.location_id,
               COALESCE(m.location_name, l.name) AS location_name,
               COALESCE(m.location_city, l.city) AS location_city,
               COALESCE(m.location_region, l.region) AS location_region,
               COALESCE(m.latitude, l.latitude) AS latitude,
               COALESCE(m.longitude, l.longitude) AS longitude,
               CASE
                 WHEN m.latitude IS NOT NULL AND m.longitude IS NOT NULL THEN 'device_sensor'
                 WHEN l.latitude IS NOT NULL AND l.longitude IS NOT NULL THEN 'site_location'
                 ELSE 'unassigned'
               END AS location_source,
               (SELECT COUNT(*) FROM users u WHERE u.last_router_id = m.router_id AND u.role = 'customer') AS total_users,
               (SELECT COUNT(*) FROM users u WHERE u.last_router_id = m.router_id
                 AND u.usage_until > NOW() AND u.role = 'customer') AS active_users
        FROM mikrotiks m
        LEFT JOIN locations l ON m.location_id = l.id
      `);
      const wireguardService = require('../utils/wireguard');
      const { isFreshHeartbeat, deriveOperationalState } = require('../utils/routerLifecycle');
      const wgResult = await wireguardService.getWireGuardPeers();
      const wgPeers = new Map((wgResult.peers || []).map(peer => [String(peer.routerId), peer]));
      const routers_status = routers.map(router => {
        const peerInfo = wgPeers.get(String(router.router_id));
        const tunnelOnline = wgResult.success === true
          && peerInfo?.status === 'online';
        const wireGuardStatus = wgResult.success === true
          ? (peerInfo?.status === 'online' ? 'online' : 'offline')
          : 'unknown';
        const heartbeatTimestamp = router.last_heartbeat_at || router.last_seen || null;
        const internetOnline = isFreshHeartbeat(heartbeatTimestamp);
        const internetStatus = internetOnline ? 'online' : 'offline';
        const handshakeEpochSeconds = wgResult.success === true
          ? (peerInfo?.handshakeEpochSeconds ?? null)
          : null;
        const operationalState = deriveOperationalState({
          status: router.status,
          setup_status: router.setup_status,
          last_seen: heartbeatTimestamp,
          handshakeEpochSeconds,
          vpnRunning: wgResult.success === true
        });
        return {
          routerId: router.router_id,
          routerName: router.router_name,
          isOnline: tunnelOnline,
          internetStatus,
          wireGuardStatus,
          operationalState,
          apiReachable: false, // This endpoint reports WireGuard & DB state, not an API probe.
          totalUsers: Number(router.total_users) || 0,
          activeUsers: null,
          cpu: null,
          memory: null,
          uptime: tunnelOnline ? 'WireGuard connected' : 'N/A',
          lastHandshakeAt: wgResult.success === true ? (peerInfo?.lastHandshakeAt || null) : null,
          lastHeartbeatAt: router.last_heartbeat_at || null,
          lastPollAt: router.last_poll_at || null,
          lastConfigurationVerifiedAt: router.setup_completed_at || null,
          locationName: router.location_name || null,
          city: router.location_city || null,
          region: router.location_region || null,
          latitude: router.latitude != null ? Number(router.latitude) : null,
          longitude: router.longitude != null ? Number(router.longitude) : null,
          locationSource: router.location_source || 'unassigned'
        };
      });
      return res.json({
        success: true,
        routers: routers_status,
        wireguard: {
          fleetState: wgResult?.fleetState || (wgResult?.success === false ? 'status_source_unavailable' : 'no_registered_peers'),
          managementAvailable: wgResult?.managementAvailable !== false,
          hostStatusVerified: Boolean(wgResult?.hostStatusVerified),
          hasRegisteredPeers: Boolean(wgResult?.hasRegisteredPeers),
          statusSummary: wgResult?.statusSummary || null,
          code: wgResult?.code || null
        }
      });
    } catch (error) {
      console.error('Hitilafu katika kupata status za routers:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata status', error: error.message });
    }
  }

  async getRouterLiveStatus(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.getFullRouterStatus(routerID);
      const status = result?.status || result || {};
      if (result?.success === false || status.managementReachable !== true) {
        return res.status(503).json({
          success: false,
          category: result?.category || status.errorCategory || 'router_unavailable',
          code: result?.code || status.code || 'ROUTER_API_UNAVAILABLE',
          message: result?.message || status.error || 'RouterOS management API is unavailable.',
          status
        });
      }
      return res.json({ success: true, status });
    } catch (error) {
      console.error('Hitilafu katika kupata status ya router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata status', error: error.message });
    }
  }

  async getRouterHotspotSessions(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.getActiveHotspotSessions(routerID);
      if (!result.success) {
        return res.status(503).json({ success: false, message: 'Imeshindikana kuthibitisha sessions za router', error: result.error });
      }
      return res.json({ success: true, sessions: result.sessions || [], count: result.count || 0 });
    } catch (error) {
      console.error('Hitilafu katika kupata hotspot sessions:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata sessions', error: error.message });
    }
  }

  async getRouterHotspotUsers(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.getHotspotUsersList(routerID);
      if (!result.success) {
        return res.status(503).json({ success: false, message: 'Imeshindikana kuthibitisha users za router', error: result.error });
      }
      return res.json({ success: true, users: result.users || [] });
    } catch (error) {
      console.error('Hitilafu katika kupata hotspot users:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata users', error: error.message });
    }
  }

  async kickHotspotUser(req, res) {
    try {
      const { routerID } = req.params;
      const { sessionId } = req.body;
      if (!sessionId) {
        return res.status(400).json({ success: false, message: 'Session ID inahitajika' });
      }
      const result = await mikrotikService.kickHotspotUser(routerID, sessionId);
      return res.json(result);
    } catch (error) {
      console.error('Hitilafu katika kumfukuza mtumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kumfukuza mtumiaji', error: error.message });
    }
  }

  async getRouterBindings(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.getIpBindings(routerID);
      if (!result.success) return res.status(503).json({ success: false, message: 'Imeshindikana kuthibitisha bindings za router', error: result.error });
      return res.json({ success: true, bindings: result.bindings || [] });
    } catch (error) {
      console.error('Hitilafu katika kupata bindings:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata bindings', error: error.message });
    }
  }

  async getRouterInterfaces(req, res) {
    try {
      const { routerID } = req.params;
      const result = await mikrotikService.getInterfaces(routerID);
      if (!result.success) return res.status(503).json({ success: false, message: 'Imeshindikana kuthibitisha interfaces za router', error: result.error });
      return res.json({ success: true, interfaces: result.interfaces || [] });
    } catch (error) {
      console.error('Hitilafu katika kupata interfaces:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata interfaces', error: error.message });
    }
  }

  async getRouterLogs(req, res) {
    try {
      const { routerID } = req.params;
      const limit = parseInt(req.query.limit) || 50;
      const result = await mikrotikService.getSystemLogs(routerID, limit);
      if (!result.success) return res.status(503).json({ success: false, message: 'Imeshindikana kuthibitisha logs za router', error: result.error });
      return res.json({ success: true, logs: result.logs || [] });
    } catch (error) {
      console.error('Hitilafu katika kupata logs:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata logs', error: error.message });
    }
  }

  async deleteRouter(req, res) {
    try {
      const { id } = req.params;
      const [existing] = await db.execute(
        'SELECT id, router_id, wireguard_ip, wireguard_public_key FROM mikrotiks WHERE id = ? OR router_id = ? LIMIT 1',
        [id, id]
      );
      if (existing.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }
      const target = existing[0];
      const wireguardService = require('../utils/wireguard');
      let wireguardRevoked = false;
      if (target.wireguard_public_key) {
        const rev = await wireguardService.removePeerFromServer(target.wireguard_public_key, {
          routerId: target.router_id,
          routerIp: target.wireguard_ip,
          reason: 'router_deleted'
        });
        wireguardRevoked = Boolean(rev?.success);
      }
      try {
        const { revokeCredentials } = require('../services/routerCredentials');
        await revokeCredentials(target.router_id);
      } catch (_) {}
      const [result] = await db.execute('DELETE FROM mikrotiks WHERE id = ?', [target.id]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }
      return res.json({ success: true, message: 'Router imefutwa kikamilifu', wireguardRevoked });
    } catch (error) {
      console.error('Hitilafu katika kufuta router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kufuta router', error: error.message });
    }
  }

  // Get active users on a specific router with subscription details
  async getRouterActiveUsers(req, res) {
    try {
      const { routerID } = req.params;

      // Get router info with location and owner details
      const [routerInfo] = await db.execute(`
        SELECT m.*,
               l.name as location_name, l.city, l.region,
               fo.name as owner_name, fo.phone_number as owner_phone, fo.email as owner_email
        FROM mikrotiks m
        LEFT JOIN locations l ON m.location_id = l.id
        LEFT JOIN users fo ON l.franchise_owner_id = fo.id
        WHERE m.router_id = ?
      `, [routerID]);

      if (routerInfo.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }

      // Get active users on this router
      const [activeUsers] = await db.execute(`
        SELECT
          u.id, u.name, u.phone_number, u.mac_address,
          u.package, u.usage_start, u.usage_until,
          u.free_bytes / (1024*1024) as free_mb,
          u.moneyspent,
          TIMESTAMPDIFF(SECOND, NOW(), u.usage_until) as seconds_remaining,
          CASE
            WHEN u.package IS NULL OR u.package = '' THEN 'ads'
            WHEN u.moneyspent > 0 THEN 'paid'
            ELSE 'ads'
          END as subscription_type,
          CASE
            WHEN u.usage_until <= NOW() THEN 0
            WHEN u.usage_start IS NULL THEN 0
            ELSE ROUND(
              (TIMESTAMPDIFF(SECOND, u.usage_start, NOW()) /
               TIMESTAMPDIFF(SECOND, u.usage_start, u.usage_until)) * 100
            )
          END as usage_progress_percent
        FROM users u
        WHERE u.last_router_id = ?
        AND u.usage_until > NOW()
        AND u.role = 'customer'
        ORDER BY u.usage_until ASC
      `, [routerID]);

      // Calculate summary stats
      const totalUsers = activeUsers.length;
      const paidUsers = activeUsers.filter(u => u.subscription_type === 'paid').length;
      const adsUsers = activeUsers.filter(u => u.subscription_type === 'ads').length;
      const totalRevenue = activeUsers.reduce((sum, u) => sum + (parseFloat(u.moneyspent) || 0), 0);

      return res.json({
        success: true,
        router: stripRouterSecrets(routerInfo[0]),
        activeUsers,
        stats: {
          totalUsers,
          paidUsers,
          adsUsers,
          totalRevenue
        }
      });
    } catch (error) {
      console.error('Hitilafu katika kupata watumiaji wa router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata watumiaji', error: error.message });
    }
  }

  // Get detailed router info with owner and coverage area
  async getRouterDetails(req, res) {
    try {
      const { routerID } = req.params;

      // hotspot_sessions is optional in production: use it when present, else
      // fall back to users-only counts so admin requests never hit ER_NO_SUCH_TABLE.
      const counts = routerCustomerCountSql(await hasHotspotSessions());
      const [router] = await db.execute(`
        SELECT m.*,
               l.name as location_name, l.city, l.region, l.address as location_address,
               l.latitude, l.longitude, l.location_type,
               b.name as branch_name,
               fo.name as owner_name, fo.phone_number as owner_phone, fo.email as owner_email,
               ${counts.activeUsersCount} as active_users_count,
               (SELECT COUNT(*) FROM users WHERE last_router_id = m.router_id AND role = 'customer') as total_users_count,
               (SELECT COALESCE(SUM(moneyspent), 0) FROM users WHERE last_router_id = m.router_id AND role = 'customer') as total_revenue
        FROM mikrotiks m
        LEFT JOIN locations l ON m.location_id = l.id
        LEFT JOIN branches b ON b.id = l.branch_id
        LEFT JOIN users fo ON l.franchise_owner_id = fo.id
        WHERE m.router_id = ?
      `, [routerID]);

      if (router.length === 0) {
        return res.status(404).json({ success: false, message: 'Router hakupatikana' });
      }

      return res.json({
        success: true,
        router: stripRouterSecrets(router[0])
      });
    } catch (error) {
      console.error('Hitilafu katika kupata taarifa za router:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata taarifa', error: error.message });
    }
  }

  // ==================== SYSTEM SETTINGS METHODS ====================
  async getSystemSettings(req, res) {
    try {
      const [settings] = await db.execute('SELECT * FROM system_settings');
      return res.json({ success: true, data: settings, count: settings.length });
    } catch (error) {
      console.error('Hitilafu katika kupata mipangilio ya mfumo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata mipangilio', error: error.message });
    }
  }

  async updateSystemSettings(req, res) {
    try {
      const { settings, id, setting_key, setting_value } = req.body || {};
      if (settings && Object.keys(settings).length > 0) {
        for (const [key, value] of Object.entries(settings)) {
          await db.execute(
            'UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = ?',
            [String(value ?? ''), key]
          );
        }
        return res.json({ success: true, message: 'Mipangilio ya mfumo imesasishwa kikamilifu' });
      }
      if ((id || setting_key) && setting_value !== undefined) {
        if (id) {
          await db.execute(
            'UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE id = ?',
            [String(setting_value ?? ''), id]
          );
        } else {
          await db.execute(
            'UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = ?',
            [String(setting_value ?? ''), setting_key]
          );
        }
        return res.json({ success: true, message: 'Mpangilio umesasishwa kikamilifu' });
      }
      return res.status(400).json({ success: false, message: 'Hakuna mipangilio iliyowasilishwa' });
    } catch (error) {
      console.error('Hitilafu katika kusasisha mipangilio:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kusasisha mipangilio', error: error.message });
    }
  }

  // ==================== NOTIFICATION METHODS ====================
  async getNotifications(req, res) {
    try {
      const [notifications] = await db.execute(`
        SELECT n.*, u.name as user_name
        FROM notifications n
        LEFT JOIN users u ON n.user_id = u.id
        WHERE n.is_read = 0
        ORDER BY n.created_at DESC
        LIMIT 50
      `);
      return res.json({ success: true, data: notifications, count: notifications.length });
    } catch (error) {
      console.error('Hitilafu katika kupata arifa:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata arifa', error: error.message });
    }
  }

  async markNotificationRead(req, res) {
    try {
      const { id } = req.params;
      const [notifications] = await db.execute('SELECT id FROM notifications WHERE id = ?', [id]);
      if (notifications.length === 0) {
        return res.status(404).json({ success: false, message: 'Arifa hakupatikana' });
      }
      await db.execute('UPDATE notifications SET is_read = 1 WHERE id = ?', [id]);
      return res.json({ success: true, message: 'Arifa imesomwa' });
    } catch (error) {
      console.error('Hitilafu katika kuweka arifa kama ilivyosomwa:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuweka arifa kama ilivyosomwa', error: error.message });
    }
  }

  // ==================== UTILITY METHODS ====================
  async getAdViewsData(req, res) {
    try {
      const { startDate, endDate, limit = 100 } = req.query;
      let query = `
        SELECT
          a.title, a.duration, av.watched_duration, av.created_at,
          u.name as user_name, u.location, av.data_earned
        FROM ad_views av
        JOIN ads a ON av.ad_id = a.id
        JOIN users u ON av.user_id = u.id
        WHERE 1=1
      `;
      let params = [];
      if (startDate && endDate) {
        query += ' AND DATE(av.created_at) BETWEEN ? AND ?';
        params.push(startDate, endDate);
      }
      query += ` ORDER BY av.created_at DESC LIMIT ${parseInt(limit)}`;
      const [views] = await db.execute(query, params);
      return res.json({ success: true, data: views, count: views.length });
    } catch (error) {
      console.error('Hitilafu katika kupata data ya maonyesho:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata data ya maonyesho', error: error.message });
    }
  }

  async getSponsors(req, res) {
    try {
      const [sponsors] = await db.execute('SELECT id, name, email FROM users WHERE role = "sponsor"');
      return res.json({ success: true, data: sponsors, count: sponsors.length });
    } catch (error) {
      console.error('Hitilafu katika kupata wadhamini:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata wadhamini', error: error.message });
    }
  }

  async setUnlimitedStatus(req, res) {
    try {
      const { user_id, is_unlimited } = req.body;
      const [users] = await db.execute('SELECT id, name FROM users WHERE id = ?', [user_id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'Mtumiaji hakupatikana' });
      }
      const now = new Date();
      if (is_unlimited) {
        await db.execute(
          `UPDATE users SET package = 'UNLIMITED', usage_start = ?,
           usage_until = '2030-12-31 23:59:59', updated_at = ? WHERE id = ?`,
          [now, now, user_id]
        );
        return res.json({ success: true, message: 'Mtumiaji amepewa ufikiaji usio na kikomo hadi 2030' });
      } else {
        await db.execute(
          `UPDATE users SET package = 'HAKUNA KIFURUSHI', usage_start = ?,
           usage_until = ?, updated_at = ? WHERE id = ?`,
          [now, now, now, user_id]
        );
        return res.json({ success: true, message: 'Ufikiaji usio na kikomo umeondolewa kwa mtumiaji' });
      }
    } catch (error) {
      console.error('Hitilafu katika kuweka hali ya ufikiaji usio na kikomo:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kuweka hali ya mtumiaji', error: error.message });
    }
  }

  async deleteUser(req, res) {
    try {
      const { id } = req.params;
      const [users] = await db.execute('SELECT id, role FROM users WHERE id = ?', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'Mtumiaji hakupatikana' });
      }
      // Only allow deleting customers, not admins or partners
      if (users[0].role !== 'customer') {
        return res.status(403).json({ error: 'Cannot delete non-customer users' });
      }
      await db.execute('DELETE FROM users WHERE id = ?', [id]);
      return res.json({ success: true, message: 'Mtumiaji amefutwa kikamilifu', deletedId: id });
    } catch (error) {
      console.error('Hitilafu katika kufuta mtumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kufuta mtumiaji', error: error.message });
    }
  }

  async getUserStats(req, res) {
    try {
      const [totalUsers] = await db.execute('SELECT COUNT(*) as count FROM users WHERE role = "customer"');
      const [activeUsers] = await db.execute('SELECT COUNT(*) as count FROM users WHERE usage_until > NOW() AND role = "customer"');
      const [newUsersToday] = await db.execute('SELECT COUNT(*) as count FROM users WHERE DATE(created_at) = CURDATE() AND role = "customer"');
      const [totalRevenue] = await db.execute('SELECT COALESCE(SUM(moneyspent), 0) as total FROM users WHERE role = "customer"');
      return res.json({
        success: true,
        data: {
          totalUsers: totalUsers[0].count || 0,
          activeUsers: activeUsers[0].count || 0,
          newUsersToday: newUsersToday[0].count || 0,
          totalRevenue: parseFloat(totalRevenue[0].total) || 0
        }
      });
    } catch (error) {
      console.error('Hitilafu katika takwimu za watumiaji:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kupata takwimu za watumiaji', error: error.message });
    }
  }

  async getMyAdsAPI(req, res) {
    try {
      const [ads] = await db.execute(`
        SELECT a.*,
               COUNT(av.id) as views_count,
               COALESCE(SUM(av.data_earned), 0) as total_data_earned
        FROM ads a
        LEFT JOIN ad_views av ON a.id = av.ad_id
        WHERE a.sponsor_id = ?
        GROUP BY a.id
        ORDER BY a.created_at DESC
      `, [req.session.admin_user.id]);

      return res.json({
        success: true,
        data: ads || [],
        count: ads.length
      });
    } catch (error) {
      console.error('Hitilafu katika API my-ads:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupakia matangazo',
        error: error.message
      });
    }
  }

  // Get recent activity for reports page
  async getRecentActivity(req, res) {
    try {
      const limit = parseInt(req.query.limit) || 20;

      // Get different types of activities and combine them
      const activities = [];

      // 1. Recent user registrations
      const [users] = await db.execute(`
        SELECT id, name, phone_number, role, created_at
        FROM users
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        ORDER BY created_at DESC
        LIMIT ${limit}
      `);

      users.forEach(user => {
        activities.push({
          created_at: user.created_at,
          description: 'Mtumiaji mpya amejiunga',
          user_name: user.name || user.phone_number,
          status_text: user.role === 'sponsor' ? 'Sponsor' : user.role === 'agent' ? 'Agent' : 'Customer',
          status_class: user.role === 'sponsor' ? 'bg-purple-100 text-purple-800' :
                       user.role === 'agent' ? 'bg-blue-100 text-blue-800' :
                       'bg-green-100 text-green-800'
        });
      });

      // 2. Recent ad views
      const [adViews] = await db.execute(`
        SELECT av.created_at, u.name, u.phone_number, a.title
        FROM ad_views av
        JOIN users u ON av.user_id = u.id
        JOIN ads a ON av.ad_id = a.id
        WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        ORDER BY av.created_at DESC
        LIMIT ${limit}
      `);

      adViews.forEach(view => {
        activities.push({
          created_at: view.created_at,
          description: `Ameangalia tangazo: ${view.title}`,
          user_name: view.name || view.phone_number,
          status_text: 'Ad View',
          status_class: 'bg-yellow-100 text-yellow-800'
        });
      });

      // 3. Recent payments
      const [payments] = await db.execute(`
        SELECT p.created_at, u.name, u.phone_number, p.amount, p.status
        FROM payments p
        JOIN users u ON p.user_id = u.id
        WHERE p.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        ORDER BY p.created_at DESC
        LIMIT ${limit}
      `);

      payments.forEach(payment => {
        activities.push({
          created_at: payment.created_at,
          description: `Malipo: TZS ${payment.amount.toLocaleString()}`,
          user_name: payment.name || payment.phone_number,
          status_text: payment.status === 'completed' ? 'Imekamilika' : payment.status === 'pending' ? 'Inasubiri' : 'Imefeli',
          status_class: payment.status === 'completed' ? 'bg-green-100 text-green-800' :
                       payment.status === 'pending' ? 'bg-yellow-100 text-yellow-800' :
                       'bg-red-100 text-red-800'
        });
      });

      // Sort all activities by date and limit
      activities.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const limitedActivities = activities.slice(0, limit);

      return res.json({
        success: true,
        activities: limitedActivities,
        count: limitedActivities.length
      });
    } catch (error) {
      console.error('Hitilafu katika kupakia shughuli:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupakia shughuli',
        error: error.message
      });
    }
  }

  // Download report
  async downloadReport(req, res) {
    try {
      const { format, startDate, endDate, reportType } = req.query;

      if (!startDate || !endDate) {
        return res.status(400).json({
          success: false,
          message: 'Tarehe za kuanzia na mwisho zinahitajika'
        });
      }

      // Get data based on report type
      let data = [];
      let headers = [];

      if (reportType === 'all' || reportType === 'users') {
        const [users] = await db.execute(`
          SELECT id, name, phone, email, role, created_at, free_bytes
          FROM users
          WHERE created_at BETWEEN ? AND ?
          ORDER BY created_at DESC
        `, [startDate, endDate]);

        if (reportType === 'users') {
          data = users;
          headers = ['ID', 'Jina', 'Simu', 'Email', 'Role', 'Tarehe', 'Data (MB)'];
        }
      }

      if (reportType === 'all' || reportType === 'ads') {
        const [ads] = await db.execute(`
          SELECT a.id, a.title, a.duration, a.reward_bytes,
                 COUNT(av.id) as views, a.created_at
          FROM ads a
          LEFT JOIN ad_views av ON a.id = av.ad_id
          WHERE a.created_at BETWEEN ? AND ?
          GROUP BY a.id
          ORDER BY a.created_at DESC
        `, [startDate, endDate]);

        if (reportType === 'ads') {
          data = ads;
          headers = ['ID', 'Jina', 'Muda (sec)', 'Zawadi (bytes)', 'Views', 'Tarehe'];
        }
      }

      if (reportType === 'all' || reportType === 'revenue') {
        const [payments] = await db.execute(`
          SELECT p.id, u.name, p.amount, p.payment_method, p.status, p.created_at
          FROM payments p
          JOIN users u ON p.user_id = u.id
          WHERE p.created_at BETWEEN ? AND ?
          ORDER BY p.created_at DESC
        `, [startDate, endDate]);

        if (reportType === 'revenue') {
          data = payments;
          headers = ['ID', 'Mtumiaji', 'Kiasi', 'Njia', 'Hali', 'Tarehe'];
        }
      }

      if (reportType === 'all' || reportType === 'campaigns') {
        const [campaigns] = await db.execute(`
          SELECT c.id, c.name, c.type, c.budget, c.data_reward, c.status, c.created_at
          FROM campaigns c
          WHERE c.created_at BETWEEN ? AND ?
          ORDER BY c.created_at DESC
        `, [startDate, endDate]);

        if (reportType === 'campaigns') {
          data = campaigns;
          headers = ['ID', 'Jina', 'Aina', 'Bajeti', 'Zawadi', 'Hali', 'Tarehe'];
        }
      }

      // Generate report based on format
      if (format === 'csv') {
        // Generate CSV
        let csv = headers.join(',') + '\n';
        data.forEach(row => {
          const values = Object.values(row).map(val => {
            if (val === null || val === undefined) return '';
           return `"${String(val).replace(/"/g, '""')}"`;
          });
          csv += values.join(',') + '\n';
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=hotbando_ripoti_${reportType}_${startDate}_to_${endDate}.csv`);
        return res.send(csv);

      } else if (format === 'excel') {
        // Simple TSV format (can be opened in Excel)
        let tsv = headers.join('\t') + '\n';
        data.forEach(row => {
          const values = Object.values(row).map(val => val === null || val === undefined ? '' : String(val));
          tsv += values.join('\t') + '\n';
        });

        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-Disposition', `attachment; filename=hotbando_ripoti_${reportType}_${startDate}_to_${endDate}.xls`);
        return res.send(tsv);

      } else if (format === 'pdf') {
        // Simple HTML that can be saved as PDF
        let html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>HotBando Ripoti</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 20px; }
    h1 { color: #FF7A30; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; }
    th { background: #FF7A30; color: white; padding: 10px; text-align: left; }
    td { border: 1px solid #ddd; padding: 8px; }
    tr:nth-child(even) { background-color: #f9f9f9; }
  </style>
</head>
<body>
  <h1>HotBando Ripoti - ${reportType.toUpperCase()}</h1>
  <p><strong>Kipindi:</strong> ${startDate} hadi ${endDate}</p>
  <p><strong>Tarehe ya Uchapisho:</strong> ${new Date().toLocaleDateString('sw-TZ')}</p>
  <table>
    <thead>
      <tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr>
    </thead>
    <tbody>
      ${data.map(row => `<tr>${Object.values(row).map(val => `<td>${val === null || val === undefined ? '' : val}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>
  <script>window.print();</script>
</body>
</html>`;

        res.setHeader('Content-Type', 'text/html');
        return res.send(html);
      }

      return res.status(400).json({
        success: false,
        message: 'Format si sahihi'
      });

    } catch (error) {
      console.error('Hitilafu katika kupakua ripoti:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindikana kupakua ripoti',
        error: error.message
      });
    }
  }

  // ==================== WIREGUARD METHODS ====================

  /**
   * Get all WireGuard peers (routers with WireGuard configured)
   */
  async getWireGuardPeers(req, res) {
    try {
      const wireguardService = require('../utils/wireguard');
      const result = await wireguardService.getWireGuardPeers();
      return res.json(result);
    } catch (error) {
      console.error('Error getting WireGuard peers:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindwa kupata WireGuard peers',
        error: error.message
      });
    }
  }

  /**
   * Generate WireGuard server config
   */
  async getWireGuardServerConfig(req, res) {
    try {
      const wireguardService = require('../utils/wireguard');
      const peersResult = await wireguardService.getWireGuardPeers();
      const config = wireguardService.generateServerConfig(peersResult.peers || []);

      return res.json({
        success: true,
        config,
        serverInfo: {
          publicIp: wireguardService.serverPublicIp,
          port: wireguardService.listenPort,
          network: wireguardService.networkCidr
        }
      });
    } catch (error) {
      console.error('Error generating server config:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindwa kutengeneza server config',
        error: error.message
      });
    }
  }

  /**
   * Generate WireGuard configuration for a router
   */
  async generateWireGuardConfig(req, res) {
    try {
      const { routerID } = req.params;
      const wireguardService = require('../utils/wireguard');
      const [rows] = await db.execute(
        'SELECT router_id, router_name, wireguard_ip, wireguard_public_key FROM mikrotiks WHERE router_id = ? LIMIT 1',
        [routerID]
      );
      if (!rows.length) {
        return res.status(404).json({ success: false, message: 'Router not found' });
      }
      const router = rows[0];
      if (!router.wireguard_ip || !router.wireguard_public_key) {
        return res.status(409).json({ success: false, message: 'Router has no assigned WireGuard tunnel identity yet' });
      }
      const serverKeys = wireguardService.ensureServerKeys();
      const config = wireguardService.generateMikroTikConfig({
        routerName: router.router_name || router.router_id,
        assignedIp: router.wireguard_ip,
        privateKey: '<ROUTER_PRIVATE_KEY>',
        publicKey: router.wireguard_public_key,
        serverPublicKey: serverKeys.publicKey,
        serverEndpoint: wireguardService.serverPublicIp
      });
      return res.json({
        success: true,
        routerId: router.router_id,
        assignedIp: router.wireguard_ip,
        config
      });
    } catch (error) {
      console.error('Error generating WireGuard config:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindwa kutengeneza WireGuard config',
        error: error.message
      });
    }
  }

  /**
   * Get VPS setup guide
   */
  async getVpsSetupGuide(req, res) {
    try {
      const wireguardService = require('../utils/wireguard');
      const guide = wireguardService.getVpsSetupGuide();

      return res.json({
        success: true,
        guide
      });
    } catch (error) {
      console.error('Error getting VPS guide:', error);
      return res.status(500).json({
        success: false,
        message: 'Imeshindwa kupata VPS guide',
        error: error.message
      });
    }
  }

  /**
   * Change the logged-in admin's password (Vue SPA endpoint).
   */
  async changePassword(req, res) {
    try {
      const { current_password, new_password, confirm_password } = req.body;
      const adminId = req.session.admin_user?.id;

      if (!adminId) {
        return res.status(401).json({ success: false, message: 'Admin access required' });
      }
      if (!current_password || !new_password || !confirm_password) {
        return res.status(400).json({ success: false, message: 'Jaza sehemu zote.' });
      }
      if (new_password !== confirm_password) {
        return res.status(400).json({ success: false, message: 'Neno la siri jipya halifanani.' });
      }
      if (new_password.length < 8) {
        return res.status(400).json({ success: false, message: 'Neno la siri linapaswa kuwa na herufi angalau 8.' });
      }

      const [users] = await db.execute('SELECT password FROM users WHERE id = ?', [adminId]);
      if (users.length === 0) {
        return res.status(401).json({ success: false, message: 'Admin access required' });
      }

      const isCurrentValid = await bcrypt.compare(current_password, users[0].password);
      if (!isCurrentValid) {
        return res.status(400).json({ success: false, message: 'Neno la siri la sasa sio sahihi.' });
      }

      const newHash = await bcrypt.hash(new_password, 12);
      await db.execute('UPDATE users SET password = ?, updated_at = NOW() WHERE id = ?', [newHash, adminId]);

      return res.json({ success: true, message: 'Neno la siri limebadilishwa.' });
    } catch (error) {
      console.error('Admin password change error:', error);
      return res.status(500).json({ success: false, message: 'Imeshindikana kubadilisha neno la siri.' });
    }
  }

  // ==================== INVESTOR DATA MINING & TELEMETRY MATRIX ====================
  async getInvestorIntelligence(req, res) {
    const allowedDays = new Set([7, 30, 90, 365]);
    const requestedDays = parseInt(req.query.days, 10);
    const days = allowedDays.has(requestedDays) ? requestedDays : 30;
    const seriesDays = Math.min(days, 30);

    const safeQuery = async (sql, params = [], fallback = []) => {
      try {
        const [rows] = await db.execute(sql, params);
        return Array.isArray(rows) ? rows : fallback;
      } catch (_) {
        return fallback;
      }
    };

    try {
      const [
        custRows,
        deviceRows,
        pkgPayRows,
        clickpesaRows,
        voucherRows,
        adRevRows,
        sokoSummaryRows,
        adWatchSummaryRows,
        ctaSummaryRows,
        radiusSummaryRows,
        routerSummaryRows,
        adMatrixRows,
        sokoMatrixRows,
        routerProofRows,
        dailyPayRows,
        dailyUserRows,
        dailyViewRows,
        dailyCtaRows
      ] = await Promise.all([
        safeQuery(
          `SELECT
             COUNT(*) AS total_customers,
             SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) THEN 1 ELSE 0 END) AS new_customers_period,
             SUM(CASE WHEN is_active = 1 AND ((usage_until > NOW() AND (paid_data_limit_bytes = 0 OR paid_bytes_remaining > 0)) OR free_bytes > 0) THEN 1 ELSE 0 END) AS active_customers,
             SUM(CASE WHEN is_active = 1 AND usage_until > NOW() AND (paid_data_limit_bytes = 0 OR paid_bytes_remaining > 0) THEN 1 ELSE 0 END) AS paid_active,
             SUM(CASE WHEN is_active = 1 AND (usage_until IS NULL OR usage_until <= NOW()) AND free_bytes > 0 THEN 1 ELSE 0 END) AS free_ad_active
           FROM users WHERE role = 'customer'`,
          [days]
        ),
        safeQuery(
          `SELECT COUNT(DISTINCT mac_hex) AS verified_devices FROM device_mac_accounts`,
          []
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS tx_count,
             COUNT(DISTINCT user_id) AS unique_payers,
             COALESCE(SUM(amount), 0) AS settled_amount
           FROM payments
           WHERE LOWER(status) IN ('completed', 'paid', 'settled', 'success')
             AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS tx_count,
             COUNT(DISTINCT user_id) AS unique_payers,
             COALESCE(SUM(amount), 0) AS settled_amount
           FROM clickpesa_transactions
           WHERE processed = 0
             AND UPPER(status) IN ('SUCCESS', 'SETTLED', 'COMPLETED')
             AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS redeemed_count,
             COUNT(DISTINCT used_by) AS unique_redeemers,
             COALESCE(SUM(price), 0) AS settled_amount
           FROM vouchers
           WHERE is_used = 1 AND used_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS campaign_count,
             COALESCE(SUM(price_shilling), 0) AS ad_spend
           FROM ads
           WHERE deleted_at IS NULL AND approved = 1
             AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS orders_count,
             COUNT(DISTINCT user_id) AS unique_buyers,
             COALESCE(SUM(total_amount), 0) AS gmv_amount,
             COALESCE(SUM(bonus_mb_granted), 0) AS bonus_mb_granted
           FROM soko_orders
           WHERE status IN ('paid', 'fulfilled')
             AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS total_views,
             COUNT(DISTINCT av.user_id) AS unique_viewers,
             SUM(CASE WHEN av.watched_duration >= GREATEST(1, COALESCE(a.duration, 15) * 0.8) THEN 1 ELSE 0 END) AS completed_views,
             COUNT(DISTINCT CASE WHEN av.watched_duration >= GREATEST(1, COALESCE(a.duration, 15) * 0.8) THEN av.user_id END) AS unique_completers,
             COALESCE(AVG(NULLIF(av.watched_duration, 0)), 0) AS avg_watch_seconds,
             COALESCE(SUM(av.data_earned), 0) AS bytes_distributed
           FROM ad_views av
           JOIN ads a ON a.id = av.ad_id
           WHERE av.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS cta_clicks,
             COUNT(DISTINCT user_id) AS unique_clickers,
             COALESCE(SUM(reward_bytes_granted), 0) AS cta_bytes_granted,
             COALESCE(SUM(reward_minutes_granted), 0) AS cta_minutes_granted
           FROM ad_cta_events
           WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS total_sessions,
             COUNT(DISTINCT mac_address) AS unique_radius_macs,
             COALESCE(SUM(COALESCE(input_octets, 0) + COALESCE(output_octets, 0)), 0) AS total_octets
           FROM radius_usage_sessions
           WHERE last_accounting_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
          [days]
        ),
        safeQuery(
          `SELECT
             COUNT(*) AS total_routers,
             SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) AS online_routers,
             COALESCE(SUM(active_users), 0) AS reported_active_users
           FROM mikrotiks WHERE is_active = 1`,
          []
        ),
        safeQuery(
          `SELECT
             a.id, a.title, a.cta_tier, a.cta_type,
             COALESCE(NULLIF(a.video_url, ''), NULLIF(a.image_url, '')) AS media_src,
             CASE WHEN NULLIF(a.video_url, '') IS NOT NULL THEN 'video' WHEN NULLIF(a.image_url, '') IS NOT NULL THEN 'image' ELSE 'text' END AS media_type,
             COALESCE(u.company_name, u.name, 'HotBando') AS sponsor_name,
             COALESCE(a.price_shilling, 0) AS ad_spend,
             COALESCE(a.likes_count, 0) AS likes_count,
             COALESCE(a.comments_count, 0) AS comments_count,
             COALESCE(a.shares_count, 0) AS shares_count,
             COALESCE(a.cta_clicks_count, 0) AS cta_clicks_count,
             COUNT(av.id) AS period_views,
             SUM(CASE WHEN av.watched_duration >= GREATEST(1, COALESCE(a.duration, 15) * 0.8) THEN 1 ELSE 0 END) AS completed_views,
             ROUND(COALESCE(AVG(NULLIF(av.watched_duration, 0)), 0), 1) AS avg_watch_sec,
             COALESCE(SUM(av.data_earned), 0) AS bytes_rewarded
           FROM ads a
           LEFT JOIN users u ON u.id = a.sponsor_id
           LEFT JOIN ad_views av ON av.ad_id = a.id AND av.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
           WHERE a.deleted_at IS NULL
           GROUP BY a.id
           ORDER BY period_views DESC, a.likes_count DESC, a.cta_clicks_count DESC
           LIMIT 25`,
          [days]
        ),
        safeQuery(
          `SELECT
             p.id, p.name, p.category, p.price, p.stock_qty, p.bonus_mb, p.bonus_minutes, p.is_active,
             COALESCE(SUM(oi.quantity), 0) AS units_sold,
             COALESCE(SUM(oi.subtotal), 0) AS gross_revenue
           FROM soko_products p
           LEFT JOIN soko_order_items oi ON oi.product_id = p.id
           GROUP BY p.id
           ORDER BY units_sold DESC, gross_revenue DESC
           LIMIT 25`,
          []
        ),
        safeQuery(
          `SELECT
             m.router_id, m.router_name, m.model, m.status, m.setup_status,
             m.cpu_load, m.memory_usage, m.active_users, m.last_heartbeat_at,
             COALESCE(m.location_name, l.name, 'Tanzania') AS location_name,
             COUNT(DISTINCT rus.id) AS radius_sessions,
             COALESCE(SUM(COALESCE(rus.input_octets, 0) + COALESCE(rus.output_octets, 0)), 0) AS radius_bytes
           FROM mikrotiks m
           LEFT JOIN locations l ON l.id = m.location_id
           LEFT JOIN radius_usage_sessions rus
             ON rus.nas_identity = m.router_id AND rus.last_accounting_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
           WHERE m.is_active = 1
           GROUP BY m.id
           ORDER BY radius_bytes DESC, m.active_users DESC
           LIMIT 30`,
          [days]
        ),
        safeQuery(
          `SELECT DATE(created_at) AS day, COALESCE(SUM(amount), 0) AS total
           FROM payments
           WHERE LOWER(status) IN ('completed', 'paid', 'settled', 'success')
             AND created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
           GROUP BY DATE(created_at)`,
          [seriesDays]
        ),
        safeQuery(
          `SELECT DATE(created_at) AS day, COUNT(*) AS total
           FROM users WHERE role = 'customer' AND created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
           GROUP BY DATE(created_at)`,
          [seriesDays]
        ),
        safeQuery(
          `SELECT DATE(created_at) AS day, COUNT(*) AS total
           FROM ad_views WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
           GROUP BY DATE(created_at)`,
          [seriesDays]
        ),
        safeQuery(
          `SELECT DATE(created_at) AS day, COUNT(*) AS total
           FROM ad_cta_events WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
           GROUP BY DATE(created_at)`,
          [seriesDays]
        )
      ]);

      // Repeat buyer calculation across payments + vouchers + soko
      const repeatRows = await safeQuery(
        `SELECT COUNT(*) AS repeat_buyers, SUM(CASE WHEN tx_cnt >= 1 THEN 1 ELSE 0 END) AS all_buyers
         FROM (
           SELECT user_id, COUNT(*) AS tx_cnt FROM (
             SELECT user_id FROM payments WHERE LOWER(status) IN ('completed', 'paid', 'settled', 'success') AND user_id IS NOT NULL
             UNION ALL
             SELECT used_by AS user_id FROM vouchers WHERE is_used = 1 AND used_by IS NOT NULL
             UNION ALL
             SELECT user_id FROM soko_orders WHERE status IN ('paid', 'fulfilled') AND user_id IS NOT NULL
           ) t GROUP BY user_id
         ) agg WHERE tx_cnt >= 2`,
        []
      );
      const allBuyersRows = await safeQuery(
        `SELECT COUNT(DISTINCT user_id) AS all_buyers FROM (
           SELECT user_id FROM payments WHERE LOWER(status) IN ('completed', 'paid', 'settled', 'success') AND user_id IS NOT NULL
           UNION ALL
           SELECT used_by AS user_id FROM vouchers WHERE is_used = 1 AND used_by IS NOT NULL
           UNION ALL
           SELECT user_id FROM soko_orders WHERE status IN ('paid', 'fulfilled') AND user_id IS NOT NULL
         ) buyers`,
        []
      );

      const c = custRows[0] || {};
      const pkg = pkgPayRows[0] || {};
      const cp = clickpesaRows[0] || {};
      const vch = voucherRows[0] || {};
      const adr = adRevRows[0] || {};
      const soko = sokoSummaryRows[0] || {};
      const av = adWatchSummaryRows[0] || {};
      const cta = ctaSummaryRows[0] || {};
      const rad = radiusSummaryRows[0] || {};
      const rtr = routerSummaryRows[0] || {};

      const totalCustomers = Number(c.total_customers || 0);
      const activeCustomers = Number(c.active_customers || 0);
      const paidActive = Number(c.paid_active || 0);
      const freeAdActive = Number(c.free_ad_active || 0);
      const dormantCustomers = Math.max(0, totalCustomers - activeCustomers);
      const verifiedDevices = Math.max(Number(deviceRows[0]?.verified_devices || 0), Number(rad.unique_radius_macs || 0));

      const packagesSettled = Number(pkg.settled_amount || 0) + Number(cp.settled_amount || 0);
      const packagesTxCount = Number(pkg.tx_count || 0) + Number(cp.tx_count || 0);
      const vouchersSettled = Number(vch.settled_amount || 0);
      const vouchersCount = Number(vch.redeemed_count || 0);
      const adsSettled = Number(adr.ad_spend || 0);
      const adsCount = Number(adr.campaign_count || 0);
      const sokoSettled = Number(soko.gmv_amount || 0);
      const sokoOrders = Number(soko.orders_count || 0);
      const grandTotalRevenue = packagesSettled + vouchersSettled + adsSettled + sokoSettled;

      const payingUsers = Number(allBuyersRows[0]?.all_buyers || 0);
      const repeatBuyers = Number(repeatRows[0]?.repeat_buyers || 0);
      const repeatRatePct = payingUsers > 0 ? Number(((repeatBuyers / payingUsers) * 100).toFixed(1)) : 0;
      const paidConversionRatePct = totalCustomers > 0 ? Number(((payingUsers / totalCustomers) * 100).toFixed(1)) : 0;
      const arpuTzs = activeCustomers > 0
        ? Math.round(grandTotalRevenue / activeCustomers)
        : (totalCustomers > 0 ? Math.round(grandTotalRevenue / totalCustomers) : 0);

      const totalViews = Number(av.total_views || 0);
      const completedViews = Number(av.completed_views || 0);
      const uniqueViewers = Number(av.unique_viewers || 0);
      const uniqueCompleters = Number(av.unique_completers || 0);
      const ctaClicks = Number(cta.cta_clicks || 0);
      const uniqueClickers = Number(cta.unique_clickers || 0);
      const adCompletionRatePct = totalViews > 0 ? Number(((completedViews / totalViews) * 100).toFixed(1)) : 0;
      const ctaConversionRatePct = totalViews > 0 ? Number(((ctaClicks / totalViews) * 100).toFixed(2)) : 0;
      const dataDistributedGb = Number(((Number(av.bytes_distributed || 0) + Number(cta.cta_bytes_granted || 0)) / (1024 ** 3)).toFixed(2));
      const radiusTrafficGb = Number((Number(rad.total_octets || 0) / (1024 ** 3)).toFixed(2));

      const effectiveEcpm = totalViews > 0 ? Math.round((adsSettled / totalViews) * 1000) : 0;
      const effectiveCpc = ctaClicks > 0 ? Math.round(adsSettled / ctaClicks) : 0;
      const effectiveCpcv = completedViews > 0 ? Math.round(adsSettled / completedViews) : 0;

      const rawFunnel = [
        { stage: 'devices', label: 'Verified Physical Devices (MACs)', count: Math.max(verifiedDevices, totalCustomers) },
        { stage: 'customers', label: 'Registered Customer Accounts', count: totalCustomers },
        { stage: 'viewers', label: 'Unique Ad Viewers', count: uniqueViewers },
        { stage: 'completers', label: 'Full-Watch Ad Completers', count: uniqueCompleters },
        { stage: 'cta', label: 'CTA Offer Clickers', count: uniqueClickers },
        { stage: 'payers', label: 'Paying Customers (Packages / Vouchers / Soko)', count: payingUsers },
        { stage: 'repeat', label: 'Repeat Buyers (2+ Transactions)', count: repeatBuyers }
      ];
      const topFunnel = Math.max(1, rawFunnel[0].count || 1);
      const funnel = rawFunnel.map((row, idx) => {
        const prev = idx === 0 ? row.count : Math.max(1, rawFunnel[idx - 1].count);
        const stepConvPct = idx === 0 ? 100 : (rawFunnel[idx - 1].count > 0 ? Number(((row.count / prev) * 100).toFixed(1)) : 0);
        return {
          ...row,
          pctOfTop: Number(((row.count / topFunnel) * 100).toFixed(1)),
          stepConvPct
        };
      });

      const adMatrix = (adMatrixRows || []).map((row) => {
        const views = Number(row.period_views || 0);
        const done = Number(row.completed_views || 0);
        const clicks = Number(row.cta_clicks_count || 0);
        return {
          id: row.id,
          title: row.title,
          sponsor_name: row.sponsor_name,
          media_type: row.media_type,
          cta_tier: row.cta_tier,
          cta_type: row.cta_type || 'website',
          views,
          completed_views: done,
          completion_pct: views > 0 ? Number(((done / views) * 100).toFixed(1)) : 0,
          avg_watch_sec: Number(row.avg_watch_sec || 0),
          likes: Number(row.likes_count || 0),
          comments: Number(row.comments_count || 0),
          shares: Number(row.shares_count || 0),
          cta_clicks: clicks,
          ctr_pct: views > 0 ? Number(((clicks / views) * 100).toFixed(2)) : 0,
          mb_rewarded: Number((Number(row.bytes_rewarded || 0) / (1024 * 1024)).toFixed(1)),
          ad_spend: Number(row.ad_spend || 0)
        };
      });

      const sokoMatrix = (sokoMatrixRows || []).map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category || 'Gear',
        price: Number(row.price || 0),
        stock_qty: Number(row.stock_qty || 0),
        units_sold: Number(row.units_sold || 0),
        gross_revenue: Number(row.gross_revenue || 0),
        bonus_mb: Number(row.bonus_mb || 0),
        bonus_minutes: Number(row.bonus_minutes || 0),
        is_active: Number(row.is_active || 0) === 1
      }));

      const routerProof = (routerProofRows || []).map((r) => ({
        router_id: r.router_id,
        router_name: r.router_name || r.router_id,
        model: r.model || 'MikroTik',
        location_name: r.location_name || 'Tanzania',
        status: r.status || 'offline',
        setup_status: r.setup_status || 'pending',
        cpu_load: Number(r.cpu_load || 0),
        memory_usage: Number(r.memory_usage || 0),
        active_users: Number(r.active_users || 0),
        radius_sessions: Number(r.radius_sessions || 0),
        radius_gb: Number((Number(r.radius_bytes || 0) / (1024 ** 3)).toFixed(3)),
        last_heartbeat_at: r.last_heartbeat_at || null
      }));

      const mapByDay = (rows) => {
        const m = new Map();
        (rows || []).forEach((r) => {
          const k = r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day || '').slice(0, 10);
          if (k) m.set(k, Number(r.total || 0));
        });
        return m;
      };
      const payMap = mapByDay(dailyPayRows);
      const usrMap = mapByDay(dailyUserRows);
      const vwMap = mapByDay(dailyViewRows);
      const ctaMap = mapByDay(dailyCtaRows);
      const dailySeries = [];
      for (let i = seriesDays - 1; i >= 0; i--) {
        const dt = new Date();
        dt.setDate(dt.getDate() - i);
        const key = dt.toISOString().slice(0, 10);
        dailySeries.push({
          day: key,
          revenue: payMap.get(key) || 0,
          new_users: usrMap.get(key) || 0,
          ad_views: vwMap.get(key) || 0,
          cta_clicks: ctaMap.get(key) || 0
        });
      }

      return res.json({
        success: true,
        generatedAt: new Date().toISOString(),
        periodDays: days,
        overview: {
          totalCustomers,
          newCustomersPeriod: Number(c.new_customers_period || 0),
          activeCustomers,
          paidActive,
          freeAdActive,
          dormantCustomers,
          verifiedDevices,
          payingUsers,
          repeatBuyers,
          repeatRatePct,
          paidConversionRatePct,
          arpuTzs,
          totalRouters: Number(rtr.total_routers || 0),
          onlineRouters: Number(rtr.online_routers || 0),
          reportedActiveUsers: Number(rtr.reported_active_users || 0),
          totalRadiusSessions: Number(rad.total_sessions || 0),
          radiusTrafficGb
        },
        revenueStreams: {
          packages: { settled: packagesSettled, count: packagesTxCount },
          vouchers: { settled: vouchersSettled, count: vouchersCount },
          ads: { settled: adsSettled, count: adsCount },
          soko: { settled: sokoSettled, orders: sokoOrders, bonus_mb_granted: Number(soko.bonus_mb_granted || 0) },
          grandTotal: grandTotalRevenue
        },
        unitEconomics: {
          totalViews,
          completedViews,
          uniqueViewers,
          ctaClicks,
          adCompletionRatePct,
          ctaConversionRatePct,
          avgWatchSeconds: Math.round(Number(av.avg_watch_seconds || 0)),
          dataDistributedGb,
          effectiveEcpm,
          effectiveCpc,
          effectiveCpcv
        },
        funnel,
        adMatrix,
        sokoMatrix,
        routerProof,
        dailySeries
      });
    } catch (error) {
      console.error('Investor intelligence error:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to mine platform intelligence report',
        error: error.message
      });
    }
  }
}

// ==================== EXPORT INSTANCE ====================
const adminController = new AdminController();
module.exports = adminController;
