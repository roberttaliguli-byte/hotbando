<template>
  <div class="investor-intel space-y-6" data-testid="investor-intelligence-panel">
    <!-- Executive Header Bar (hidden chrome buttons on print; clean print title appears) -->
    <div class="section-card p-4 sm:p-5 print-header-card">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#FF7A30]/15 text-[#FF7A30] border border-[#FF7A30]/30">
              Investor Telemetry &amp; Data Mining
            </span>
            <span v-if="intel.generatedAt" class="text-[11px] text-[#6b7280] font-mono">
              Updated {{ formatDateTime(intel.generatedAt) }}
            </span>
          </div>
          <h3 class="text-base sm:text-lg font-bold text-white mt-1.5 print-title">
            HotBando Network Proof, Monetization &amp; Unit Economics Dossier
          </h3>
          <p class="text-xs text-[#9ca3af] mt-0.5">
            Audited MySQL ledger, FreeRADIUS accounting bytes, MikroTik heartbeats, ad watch completions, and Soko commerce metrics ({{ periodDays }} days)
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 no-print">
          <div class="inline-flex rounded-xl p-1 bg-[#0a0a0f] border border-[#1e1e2a]">
            <button
              v-for="d in [7, 30, 90, 365]"
              :key="d"
              type="button"
              class="px-2.5 py-1 rounded-lg text-xs font-semibold transition"
              :class="periodDays === d ? 'bg-[#FF7A30] text-white' : 'text-[#9ca3af] hover:text-white'"
              @click="changePeriod(d)"
            >
              {{ d === 365 ? '1Y' : `${d}D` }}
            </button>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="loadIntel">
            <i class="fas fa-sync-alt mr-1.5" :class="{ 'fa-spin': loading }"></i>Refresh
          </button>
          <button type="button" data-testid="export-investor-csv-btn" class="btn btn-secondary btn-sm" :disabled="!intel.success" @click="exportCsv">
            <i class="fas fa-file-csv mr-1.5 text-emerald-400"></i>Export CSV
          </button>
          <button type="button" data-testid="print-investor-report-btn" class="btn btn-primary btn-sm" :disabled="!intel.success" @click="printReport">
            <i class="fas fa-print mr-1.5"></i>Print Organized Report
          </button>
        </div>
      </div>
    </div>

    <div v-if="loading && !intel.success" class="section-card p-8 text-center text-sm text-[#9ca3af]">
      <i class="fas fa-circle-notch fa-spin text-[#FF7A30] mr-2"></i>Mining verified telemetry &amp; ledger data...
    </div>

    <div v-else-if="error" class="rounded-xl p-4 text-xs flex items-center justify-between" style="background: rgba(239,68,68,0.12); border: 1px solid rgba(239,68,68,0.3); color: #fca5a5">
      <span><i class="fas fa-triangle-exclamation mr-1.5"></i>{{ error }}</span>
      <button type="button" class="underline font-bold" @click="loadIntel">Retry</button>
    </div>

    <template v-else>
      <!-- Top Investor Proof KPIs -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div class="stat-card">
          <p class="stat-label">Gross Revenue ({{ periodDays }}d)</p>
          <p class="stat-value text-base sm:text-lg text-emerald-400">TSh {{ fmt(streams.grandTotal) }}</p>
          <p class="text-[11px] text-[#6b7280] mt-1">ARPU: TSh {{ fmt(ov.arpuTzs) }}</p>
        </div>
        <div class="stat-card">
          <p class="stat-label">Verified Devices</p>
          <p class="stat-value text-base sm:text-lg text-white">{{ fmt(ov.verifiedDevices) }}</p>
          <p class="text-[11px] text-[#6b7280] mt-1">{{ fmt(ov.totalCustomers) }} registered accounts</p>
        </div>
        <div class="stat-card">
          <p class="stat-label">Paid &amp; Repeat Rate</p>
          <p class="stat-value text-base sm:text-lg text-[#FF7A30]">{{ ov.paidConversionRatePct || 0 }}%</p>
          <p class="text-[11px] text-[#6b7280] mt-1">{{ ov.repeatRatePct || 0 }}% repeat buyers ({{ fmt(ov.repeatBuyers) }})</p>
        </div>
        <div class="stat-card">
          <p class="stat-label">Ad Completion</p>
          <p class="stat-value text-base sm:text-lg text-blue-400">{{ ue.adCompletionRatePct || 0 }}%</p>
          <p class="text-[11px] text-[#6b7280] mt-1">{{ fmt(ue.completedViews) }} / {{ fmt(ue.totalViews) }} views · {{ ue.avgWatchSeconds || 0 }}s avg</p>
        </div>
        <div class="stat-card">
          <p class="stat-label">Ad CTR &amp; eCPM</p>
          <p class="stat-value text-base sm:text-lg text-purple-400">{{ ue.ctaConversionRatePct || 0 }}%</p>
          <p class="text-[11px] text-[#6b7280] mt-1">eCPM TSh {{ fmt(ue.effectiveEcpm) }} · CPC TSh {{ fmt(ue.effectiveCpc) }}</p>
        </div>
        <div class="stat-card">
          <p class="stat-label">RADIUS Proven Traffic</p>
          <p class="stat-value text-base sm:text-lg text-amber-400">{{ ov.radiusTrafficGb || 0 }} GB</p>
          <p class="text-[11px] text-[#6b7280] mt-1">{{ fmt(ov.totalRadiusSessions) }} sessions · {{ ov.onlineRouters || 0 }}/{{ ov.totalRouters || 0 }} online</p>
        </div>
      </div>

      <!-- Revenue Stream Matrix + 7-Stage Conversion Funnel -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-layer-group text-emerald-400"></i> Revenue Stream Breakdown</h3>
            <span class="text-xs font-mono text-emerald-400">Total TSh {{ fmt(streams.grandTotal) }}</span>
          </div>
          <div class="section-body space-y-3">
            <div v-for="row in streamRows" :key="row.key" class="p-3 rounded-xl bg-[#0d0d14] border border-[#1e1e2a]">
              <div class="flex items-center justify-between text-xs mb-1.5">
                <span class="font-semibold text-white">{{ row.label }}</span>
                <span class="font-bold text-white">TSh {{ fmt(row.amount) }} <span class="text-[#9ca3af] font-normal">({{ row.sharePct }}%)</span></span>
              </div>
              <div class="h-2 rounded-full bg-[#1a1a24] overflow-hidden">
                <div class="h-full rounded-full transition-all" :style="{ width: row.sharePct + '%', background: row.color }"></div>
              </div>
              <p class="text-[11px] text-[#6b7280] mt-1.5">{{ row.detail }}</p>
            </div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-filter text-[#FF7A30]"></i> 7-Stage Platform Conversion Funnel</h3>
            <span class="text-xs text-[#9ca3af]">MAC -> Monetized</span>
          </div>
          <div class="section-body space-y-2.5">
            <div v-for="(stage, idx) in funnel" :key="stage.stage" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="text-white/90 font-medium">{{ idx + 1 }}. {{ stage.label }}</span>
                <span class="font-mono text-white font-semibold">
                  {{ fmt(stage.count) }}
                  <span class="text-[10px] text-[#9ca3af] ml-1">({{ stage.pctOfTop }}% · step {{ stage.stepConvPct }}%)</span>
                </span>
              </div>
              <div class="h-2 rounded-full bg-[#1a1a24] overflow-hidden">
                <div class="h-full rounded-full bg-gradient-to-r from-[#FF7A30] to-emerald-400" :style="{ width: Math.max(stage.count > 0 ? 3 : 0, stage.pctOfTop) + '%' }"></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Ad Campaign Performance & ROI Matrix -->
      <div class="section-card">
        <div class="section-header">
          <h3 class="section-title"><i class="fas fa-table text-[#FF7A30]"></i> Mined Ad Campaign Engagement &amp; ROI Matrix</h3>
          <span class="text-xs text-[#9ca3af]">{{ adMatrix.length }} campaigns</span>
        </div>
        <div class="overflow-x-auto">
          <table class="re-table w-full text-xs">
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Sponsor</th>
                <th>Tier</th>
                <th class="text-right">Views</th>
                <th class="text-right">Completed</th>
                <th class="text-right">Avg Watch</th>
                <th class="text-right">Likes</th>
                <th class="text-right">Comments</th>
                <th class="text-right">Shares</th>
                <th class="text-right">CTA Clicks (CTR)</th>
                <th class="text-right">MB Rewarded</th>
                <th class="text-right">Ad Spend</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in adMatrix" :key="a.id">
                <td class="font-semibold text-white">{{ a.title }}</td>
                <td class="text-[#9ca3af]">{{ a.sponsor_name }}</td>
                <td>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="a.cta_tier === 'golden_orange' ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-300'">
                    {{ a.cta_tier === 'golden_orange' ? 'Golden Orange' : 'Standard Green' }}
                  </span>
                </td>
                <td class="text-right font-mono">{{ fmt(a.views) }}</td>
                <td class="text-right font-mono">{{ fmt(a.completed_views) }} ({{ a.completion_pct }}%)</td>
                <td class="text-right font-mono">{{ a.avg_watch_sec }}s</td>
                <td class="text-right font-mono">{{ fmt(a.likes) }}</td>
                <td class="text-right font-mono">{{ fmt(a.comments) }}</td>
                <td class="text-right font-mono">{{ fmt(a.shares) }}</td>
                <td class="text-right font-mono">{{ fmt(a.cta_clicks) }} ({{ a.ctr_pct }}%)</td>
                <td class="text-right font-mono">{{ a.mb_rewarded }} MB</td>
                <td class="text-right font-mono text-emerald-400">TSh {{ fmt(a.ad_spend) }}</td>
              </tr>
              <tr v-if="!adMatrix.length">
                <td colspan="12" class="text-center py-6 text-[#6b7280]">No ad campaigns recorded for this period.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Soko Commodity Sales & Router RADIUS Hardware Proof -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-shopping-bag text-emerald-400"></i> Soko Marketplace Commodity Matrix</h3>
            <span class="text-xs text-[#9ca3af]">{{ sokoMatrix.length }} SKUs</span>
          </div>
          <div class="overflow-x-auto">
            <table class="re-table w-full text-xs">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th class="text-right">Price</th>
                  <th class="text-right">Stock</th>
                  <th class="text-right">Sold</th>
                  <th class="text-right">Gross Revenue</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in sokoMatrix" :key="p.id">
                  <td class="font-semibold text-white">{{ p.name }}</td>
                  <td class="text-[#9ca3af]">{{ p.category }}</td>
                  <td class="text-right font-mono">TSh {{ fmt(p.price) }}</td>
                  <td class="text-right font-mono">{{ fmt(p.stock_qty) }}</td>
                  <td class="text-right font-mono font-bold text-white">{{ fmt(p.units_sold) }}</td>
                  <td class="text-right font-mono text-emerald-400">TSh {{ fmt(p.gross_revenue) }}</td>
                </tr>
                <tr v-if="!sokoMatrix.length">
                  <td colspan="6" class="text-center py-6 text-[#6b7280]">No Soko products recorded yet.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-server text-blue-400"></i> Hardware &amp; FreeRADIUS Traffic Proof</h3>
            <span class="text-xs text-[#9ca3af]">{{ routerProof.length }} nodes</span>
          </div>
          <div class="overflow-x-auto">
            <table class="re-table w-full text-xs">
              <thead>
                <tr>
                  <th>Node</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th class="text-right">Active</th>
                  <th class="text-right">RADIUS Sess.</th>
                  <th class="text-right">RADIUS Data</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in routerProof" :key="r.router_id">
                  <td>
                    <p class="font-semibold text-white">{{ r.router_name }}</p>
                    <p class="text-[10px] font-mono text-[#6b7280]">{{ r.model }}</p>
                  </td>
                  <td class="text-[#9ca3af]">{{ r.location_name }}</td>
                  <td>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="r.status === 'online' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'">
                      {{ r.status }}
                    </span>
                  </td>
                  <td class="text-right font-mono">{{ fmt(r.active_users) }}</td>
                  <td class="text-right font-mono">{{ fmt(r.radius_sessions) }}</td>
                  <td class="text-right font-mono text-amber-300">{{ r.radius_gb }} GB</td>
                </tr>
                <tr v-if="!routerProof.length">
                  <td colspan="6" class="text-center py-6 text-[#6b7280]">No active routers found.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { adminGet } from '../api/client'

const periodDays = ref(30)
const loading = ref(false)
const error = ref('')
const intel = ref({})

const ov = computed(() => intel.value.overview || {})
const streams = computed(() => intel.value.revenueStreams || {})
const ue = computed(() => intel.value.unitEconomics || {})
const funnel = computed(() => Array.isArray(intel.value.funnel) ? intel.value.funnel : [])
const adMatrix = computed(() => Array.isArray(intel.value.adMatrix) ? intel.value.adMatrix : [])
const sokoMatrix = computed(() => Array.isArray(intel.value.sokoMatrix) ? intel.value.sokoMatrix : [])
const routerProof = computed(() => Array.isArray(intel.value.routerProof) ? intel.value.routerProof : [])

const streamRows = computed(() => {
  const s = streams.value
  const total = Math.max(1, Number(s.grandTotal || 0))
  const list = [
    {
      key: 'packages',
      label: 'Direct Mobile Money / Packages',
      amount: Number(s.packages?.settled || 0),
      color: '#10b981',
      detail: `${fmt(s.packages?.count || 0)} settled package transactions`
    },
    {
      key: 'vouchers',
      label: 'Reseller & Spot Vouchers',
      amount: Number(s.vouchers?.settled || 0),
      color: '#FF7A30',
      detail: `${fmt(s.vouchers?.count || 0)} vouchers redeemed on MikroTik nodes`
    },
    {
      key: 'ads',
      label: 'Partner Ad Campaign Spend',
      amount: Number(s.ads?.settled || 0),
      color: '#60a5fa',
      detail: `${fmt(s.ads?.count || 0)} approved partner campaigns`
    },
    {
      key: 'soko',
      label: 'Soko Marketplace GMV',
      amount: Number(s.soko?.settled || 0),
      color: '#a78bfa',
      detail: `${fmt(s.soko?.orders || 0)} paid/fulfilled orders (+${fmt(s.soko?.bonus_mb_granted || 0)} bonus MB)`
    }
  ]
  return list.map(item => ({
    ...item,
    sharePct: s.grandTotal > 0 ? Number(((item.amount / total) * 100).toFixed(1)) : 0
  }))
})

function fmt(v) {
  return Number(v || 0).toLocaleString()
}

function formatDateTime(iso) {
  if (!iso) return ''
  try { return new Date(iso).toLocaleString() } catch { return iso }
}

async function loadIntel() {
  loading.value = true
  error.value = ''
  try {
    const res = await adminGet(`/investor-intelligence?days=${periodDays.value}`)
    intel.value = res || {}
  } catch (e) {
    error.value = e.response?.data?.message || 'Failed to mine investor telemetry'
  } finally {
    loading.value = false
  }
}

function changePeriod(days) {
  periodDays.value = days
  void loadIntel()
}

function printReport() {
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print()
  }
}

function csvCell(val) {
  const s = String(val ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportCsv() {
  const lines = []
  lines.push(`HotBando Investor Intelligence Report (${periodDays.value} Days),Generated ${intel.value.generatedAt || new Date().toISOString()}`)
  lines.push('')
  lines.push('SECTION,METRIC,VALUE')
  lines.push(`Overview,Gross Revenue (TZS),${streams.value.grandTotal || 0}`)
  lines.push(`Overview,ARPU (TZS),${ov.value.arpuTzs || 0}`)
  lines.push(`Overview,Verified Physical Devices (MACs),${ov.value.verifiedDevices || 0}`)
  lines.push(`Overview,Registered Customers,${ov.value.totalCustomers || 0}`)
  lines.push(`Overview,Paying Customers,${ov.value.payingUsers || 0}`)
  lines.push(`Overview,Repeat Buyers,${ov.value.repeatBuyers || 0}`)
  lines.push(`Overview,Paid Conversion Rate (%),${ov.value.paidConversionRatePct || 0}`)
  lines.push(`Overview,Repeat Buyer Rate (%),${ov.value.repeatRatePct || 0}`)
  lines.push(`Unit Economics,Total Ad Views,${ue.value.totalViews || 0}`)
  lines.push(`Unit Economics,Completed Views,${ue.value.completedViews || 0}`)
  lines.push(`Unit Economics,Ad Completion Rate (%),${ue.value.adCompletionRatePct || 0}`)
  lines.push(`Unit Economics,CTA Clicks,${ue.value.ctaClicks || 0}`)
  lines.push(`Unit Economics,CTR (%),${ue.value.ctaConversionRatePct || 0}`)
  lines.push(`Unit Economics,eCPM (TZS),${ue.value.effectiveEcpm || 0}`)
  lines.push(`Unit Economics,CPC (TZS),${ue.value.effectiveCpc || 0}`)
  lines.push(`Network,RADIUS Sessions,${ov.value.totalRadiusSessions || 0}`)
  lines.push(`Network,RADIUS Proven Traffic (GB),${ov.value.radiusTrafficGb || 0}`)
  lines.push('')
  lines.push('AD CAMPAIGN MATRIX')
  lines.push('Title,Sponsor,CTA Tier,Views,Completed Views,Completion %,Avg Watch Sec,Likes,Comments,Shares,CTA Clicks,CTR %,MB Rewarded,Ad Spend (TZS)')
  for (const a of adMatrix.value) {
    lines.push([a.title, a.sponsor_name, a.cta_tier, a.views, a.completed_views, a.completion_pct, a.avg_watch_sec, a.likes, a.comments, a.shares, a.cta_clicks, a.ctr_pct, a.mb_rewarded, a.ad_spend].map(csvCell).join(','))
  }
  lines.push('')
  lines.push('SOKO COMMODITY MATRIX')
  lines.push('Product,Category,Price (TZS),Stock,Units Sold,Gross Revenue (TZS)')
  for (const p of sokoMatrix.value) {
    lines.push([p.name, p.category, p.price, p.stock_qty, p.units_sold, p.gross_revenue].map(csvCell).join(','))
  }
  lines.push('')
  lines.push('ROUTER & FREERADIUS PROOF MATRIX')
  lines.push('Router ID,Name,Model,Location,Status,Active Users,RADIUS Sessions,RADIUS Data (GB)')
  for (const r of routerProof.value) {
    lines.push([r.router_id, r.router_name, r.model, r.location_name, r.status, r.active_users, r.radius_sessions, r.radius_gb].map(csvCell).join(','))
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `hotbando-investor-report-${periodDays.value}d-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

onMounted(loadIntel)
</script>

<style scoped>
@media print {
  .no-print { display: none !important; }
  .investor-intel {
    color: #111827 !important;
    background: #ffffff !important;
  }
  .investor-intel :deep(.section-card),
  .investor-intel :deep(.stat-card) {
    background: #ffffff !important;
    color: #111827 !important;
    border: 1px solid #d1d5db !important;
    box-shadow: none !important;
    break-inside: avoid;
  }
  .investor-intel :deep(.text-white),
  .investor-intel .print-title {
    color: #111827 !important;
  }
  .investor-intel :deep(.stat-label),
  .investor-intel :deep(.text-\[\#9ca3af\]),
  .investor-intel :deep(.text-\[\#6b7280\]) {
    color: #4b5563 !important;
  }
  .investor-intel :deep(table.re-table th),
  .investor-intel :deep(table.re-table td) {
    color: #111827 !important;
    border-color: #e5e7eb !important;
  }
}
</style>
