<template>
  <div class="space-y-6">
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h2 class="text-lg font-bold text-white">Campaigns & Advertising</h2>
        <p class="text-sm" style="color: #6b7280">Manage ads, voucher campaigns, and conversion tracking</p>
      </div>
      <div class="flex gap-2">
        <button @click="loadAll()" class="btn btn-secondary btn-sm"><i class="fas fa-sync-alt"></i></button>
        <button @click="showCreateAd = true" class="btn btn-primary btn-sm"><i class="fas fa-plus mr-1"></i> New Ad</button>
      </div>
    </div>

    <!-- Stats -->
    <div class="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <div class="stat-card">
        <div class="flex items-center justify-between">
          <div><p class="stat-label">Total Ads</p><p class="stat-value">{{ campaignStats.total_ads || 0 }}</p></div>
          <div class="stat-icon" style="background: rgba(59,130,246,0.1); color: #60a5fa"><i class="fas fa-ad"></i></div>
        </div>
      </div>
      <div class="stat-card">
        <div class="flex items-center justify-between">
          <div><p class="stat-label">Active Ads</p><p class="stat-value" style="color: #34d399">{{ campaignStats.active || 0 }}</p></div>
          <div class="stat-icon" style="background: rgba(16,185,129,0.1); color: #34d399"><i class="fas fa-play-circle"></i></div>
        </div>
      </div>
      <div class="stat-card">
        <div class="flex items-center justify-between">
          <div><p class="stat-label">Total Views</p><p class="stat-value" style="color: #f59e0b">{{ fmtNum(campaignStats.total_views) }}</p></div>
          <div class="stat-icon" style="background: rgba(245,158,11,0.1); color: #f59e0b"><i class="fas fa-eye"></i></div>
        </div>
      </div>
      <div class="stat-card">
        <div class="flex items-center justify-between">
          <div><p class="stat-label">Completed Views</p><p class="stat-value" style="color: #a78bfa">{{ fmtNum(campaignStats.completed_views) }}</p></div>
          <div class="stat-icon" style="background: rgba(139,92,246,0.1); color: #a78bfa"><i class="fas fa-check-double"></i></div>
        </div>
      </div>
      <div class="stat-card">
        <div class="flex items-center justify-between">
          <div><p class="stat-label">Partner Campaigns</p><p class="stat-value" style="color: #FF7A30">{{ campaignStats.partner_campaigns || 0 }}</p><p v-if="campaignStats.pending_partner_campaigns > 0" class="text-[10px]" style="color:#f59e0b">{{ campaignStats.pending_partner_campaigns }} awaiting approval</p></div>
          <div class="stat-icon" style="background: rgba(255,122,48,0.1); color: #FF7A30"><i class="fas fa-bullhorn"></i></div>
        </div>
      </div>
    </div>

    <!-- Tabs -->
    <div class="section-card" style="padding: 4px">
      <div class="flex flex-wrap gap-1">
        <button v-for="t in ['ads','analytics','soko','partners','campaigns']" :key="t" @click="switchAdminTab(t)"
          class="flex-1 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all whitespace-nowrap"
          :style="activeTab === t ? 'background: linear-gradient(135deg, #FF7A30, #ea6a24); color: #fff' : 'background: transparent; color: #6b7280'">
          <template v-if="t === 'ads'">Customer Ads ({{ ads.length }})</template>
          <template v-else-if="t === 'analytics'">Social Matrix &amp; Charts</template>
          <template v-else-if="t === 'soko'">Soko Commodities ({{ sokoProducts.length }})</template>
          <template v-else-if="t === 'partners'">Partner Campaigns ({{ partnerCampaigns.length }})<span v-if="pendingCount" class="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-yellow-500/20 text-yellow-300">{{ pendingCount }} pending</span></template>
          <template v-else>Marketing Campaigns ({{ campaigns.length }})</template>
        </button>
      </div>
    </div>

    <!-- ADS TAB -->
    <template v-if="activeTab === 'ads'">
      <div class="section-card">
        <div class="section-header flex flex-wrap items-center justify-between gap-2">
          <h3 class="section-title"><i class="fas fa-ad" style="color: #FF7A30"></i> Video Advertisements ({{ visibleAds.length }})</h3>
          <div class="flex items-center gap-2">
            <button
              v-if="removedAdsCount > 0"
              type="button"
              @click="showRemovedAds = !showRemovedAds"
              class="text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition"
              :class="showRemovedAds ? 'bg-red-500/15 border-red-400/40 text-red-300' : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'"
            >
              {{ showRemovedAds ? 'Hide removed' : `Show removed (${removedAdsCount})` }}
            </button>
          </div>
        </div>
        <div class="section-body">
          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead><tr style="border-bottom: 1px solid var(--border)">
                <th class="text-left py-3 px-4 text-xs font-medium" style="color: #6b7280">Title</th>
                  <th class="text-left py-3 px-4 text-xs font-medium" style="color: #6b7280">Sponsor</th>
                  <th class="text-left py-3 px-4 text-xs font-medium" style="color: #6b7280">CTA Tier</th>
                  <th class="text-right py-3 px-4 text-xs font-medium" style="color: #6b7280">Watch / Click MB</th>
                  <th class="text-right py-3 px-4 text-xs font-medium" style="color: #6b7280">Engagement</th>
                  <th class="text-center py-3 px-4 text-xs font-medium" style="color: #6b7280">Completion %</th>
                <th class="text-center py-3 px-4 text-xs font-medium" style="color: #6b7280">Status</th>
                <th class="text-right py-3 px-4 text-xs font-medium" style="color: #6b7280">Actions</th>
              </tr></thead>
              <tbody>
                <tr v-for="ad in visibleAds" :key="ad.id" style="border-bottom: 1px solid rgba(30,30,42,0.5)" class="hover:bg-white/[0.02]">
                  <td class="py-3 px-4">
                    <div class="flex items-center gap-2">
                      <div class="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style="background: rgba(59,130,246,0.1)">
                        <i class="fas fa-play text-blue-400 text-xs"></i>
                      </div>
                      <div>
                        <p class="font-medium text-white text-sm">{{ ad.title }}</p>
                        <p class="text-xs truncate max-w-[200px]" style="color: #6b7280">{{ ad.description || 'No description' }}</p>
                      </div>
                    </div>
                  </td>
                  <td class="py-3 px-4 text-xs text-white">{{ ad.sponsor_name || 'Platform' }}</td>
                  <td class="py-3 px-4 text-xs">
                    <span v-if="ad.cta_tier === 'golden_orange'" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FF7A30]/20 text-orange-300">
                      Orange · {{ ad.cta_type || 'buy' }}
                    </span>
                    <span v-else-if="ad.cta_tier === 'standard_green'" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                      Green · {{ ad.cta_type || 'website' }}
                    </span>
                    <span v-else class="text-[10px] text-gray-500">None</span>
                  </td>
                  <td class="py-3 px-4 text-right text-xs text-white">
                    <span>Watch: {{ fmtMB(ad.reward_bytes || ad.reward_mb) }}</span>
                    <span v-if="ad.cta_tier !== 'none'" class="block text-[10px]" :class="ad.cta_tier === 'golden_orange' ? 'text-orange-300' : 'text-emerald-300'">
                      Click: +{{ fmtMB(ad.golden_reward_bytes || ad.reward_bytes) }}<template v-if="ad.golden_reward_minutes"> / {{ ad.golden_reward_minutes }}m</template>
                    </span>
                  </td>
                  <td class="py-3 px-4 text-right text-xs text-white">
                    <span>{{ fmtNum(ad.view_count || ad.views_count || 0) }}v</span> ·
                    <span class="text-pink-400">{{ ad.likes_count || 0 }}♥</span> ·
                    <span class="text-blue-400">{{ ad.comments_count || 0 }}💬</span> ·
                    <span class="text-amber-400">{{ ad.cta_clicks_count || 0 }}⚡</span>
                  </td>
                  <td class="py-3 px-4 text-center">
                    <div class="flex items-center gap-2">
                      <div class="flex-1 h-1.5 rounded-full" style="background: #1e1e2a">
                        <div class="h-full rounded-full" :style="{ width: completionRate(ad) + '%', background: completionRate(ad) > 60 ? '#34d399' : '#f59e0b' }"></div>
                      </div>
                      <span class="text-xs font-mono" style="color: #6b7280">{{ completionRate(ad) }}%</span>
                    </div>
                  </td>
                  <td class="py-3 px-4 text-center">
                    <span class="text-xs px-2 py-0.5 rounded-full" :class="adStatusClass(ad.ad_status)">
                      {{ adStatusLabel(ad.ad_status) }}
                    </span>
                  </td>
                  <td class="py-3 px-4 text-right space-x-1">
                    <button @click="openAdView(ad)" class="p-1.5 rounded-lg transition-colors text-blue-400 hover:bg-blue-500/10" title="View and engagement"><i class="fas fa-eye text-xs"></i></button>
                    <button v-if="ad.ad_status !== 'removed' && !ad.is_active" @click="approveAd(ad)" class="p-1.5 rounded-lg transition-colors text-green-400 hover:bg-green-500/10" title="Activate"><i class="fas fa-check text-xs"></i></button>
                    <button v-if="ad.ad_status !== 'removed' && ad.is_active" @click="declineAd(ad)" class="p-1.5 rounded-lg transition-colors text-yellow-400 hover:bg-yellow-500/10" title="Pause"><i class="fas fa-pause text-xs"></i></button>
                    <button v-if="ad.ad_status !== 'removed'" @click="openAdRemove(ad)" class="p-1.5 rounded-lg transition-colors text-red-400 hover:bg-red-500/10" title="Remove ad"><i class="fas fa-trash text-xs"></i></button>
                  </td>
                </tr>
                <tr v-if="!visibleAds.length"><td colspan="8" class="text-center py-12" style="color: #6b7280"><p>No live ads yet</p></td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>

    <!-- SOCIAL MATRIX & CHARTS TAB -->
    <template v-if="activeTab === 'analytics'">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-heart text-pink-400"></i> Most Liked &amp; Engaged Ads</h3>
          </div>
          <div class="section-body">
            <div class="h-64"><canvas ref="adsChartRef"></canvas></div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header">
            <h3 class="section-title"><i class="fas fa-bag-shopping text-[#FF7A30]"></i> Most Bought Soko Commodities</h3>
          </div>
          <div class="section-body">
            <div class="h-64"><canvas ref="sokoChartRef"></canvas></div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div v-for="tier in socialAnalytics.ctaTierBreakdown" :key="tier.cta_tier" class="stat-card">
          <p class="stat-label">{{ tier.cta_tier === 'golden_orange' ? 'Orange Golden CTAs' : 'Green Standard CTAs' }}</p>
          <p class="stat-value" :style="tier.cta_tier === 'golden_orange' ? 'color:#FF7A30' : 'color:#34d399'">
            {{ fmtNum(tier.total_clicks) }} clicks
          </p>
          <p class="text-xs mt-1 text-gray-400">
            {{ fmtBytesMB(tier.total_bytes) }} rewarded · {{ fmtNum(tier.total_minutes) }} internet mins
          </p>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="section-card">
          <div class="section-header"><h3 class="section-title"><i class="fas fa-comments text-blue-400"></i> Recent Customer Comments</h3></div>
          <div class="section-body space-y-2 max-h-80 overflow-y-auto">
            <div v-for="c in socialAnalytics.recentComments" :key="c.id" class="p-3 rounded-xl bg-[#0a0a0f] border border-[#1e1e2a]">
              <div class="flex justify-between text-xs mb-1">
                <span class="font-bold text-orange-300">{{ c.customer_name }}</span>
                <span class="text-gray-500">{{ c.ad_title }}</span>
              </div>
              <p class="text-xs text-gray-200">{{ c.comment_text }}</p>
            </div>
            <p v-if="!socialAnalytics.recentComments?.length" class="text-xs text-gray-500 text-center py-6">No customer comments yet.</p>
          </div>
        </div>

        <div class="section-card">
          <div class="section-header"><h3 class="section-title"><i class="fas fa-receipt text-emerald-400"></i> Recent Soko Orders</h3></div>
          <div class="section-body space-y-2 max-h-80 overflow-y-auto">
            <div v-for="o in socialAnalytics.recentSokoOrders" :key="o.id" class="p-3 rounded-xl bg-[#0a0a0f] border border-[#1e1e2a] flex justify-between items-center text-xs">
              <div>
                <p class="font-bold text-white">{{ o.customer_name }} ({{ o.customer_phone || '—' }})</p>
                <p class="text-gray-500 font-mono">{{ o.order_reference }} · Bonus +{{ o.bonus_mb_granted }}MB / {{ o.bonus_minutes_granted }}m</p>
              </div>
              <span class="font-bold text-emerald-400">TSh {{ fmtNum(o.total_amount) }}</span>
            </div>
            <p v-if="!socialAnalytics.recentSokoOrders?.length" class="text-xs text-gray-500 text-center py-6">No Soko orders yet.</p>
          </div>
        </div>
      </div>
    </template>

    <!-- SOKO COMMODITIES TAB -->
    <template v-if="activeTab === 'soko'">
      <div class="section-card">
        <div class="section-header">
          <h3 class="section-title"><i class="fas fa-store text-[#FF7A30]"></i> Soko Commodities</h3>
          <button @click="showCreateSoko = true" class="btn btn-primary btn-sm"><i class="fas fa-plus mr-1"></i> Add Commodity</button>
        </div>
        <div class="section-body overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr style="border-bottom: 1px solid var(--border)">
                <th class="text-left py-2.5 px-3 text-xs text-gray-400">Commodity</th>
                <th class="text-left py-2.5 px-3 text-xs text-gray-400">Category</th>
                <th class="text-right py-2.5 px-3 text-xs text-gray-400">Price</th>
                <th class="text-right py-2.5 px-3 text-xs text-gray-400">Stock</th>
                <th class="text-right py-2.5 px-3 text-xs text-gray-400">Bonus Reward</th>
                <th class="text-right py-2.5 px-3 text-xs text-gray-400">Sold</th>
                <th class="text-right py-2.5 px-3 text-xs text-gray-400">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in sokoProducts" :key="p.id" style="border-bottom: 1px solid rgba(30,30,42,0.5)">
                <td class="py-2.5 px-3 text-white font-medium">{{ p.name }}</td>
                <td class="py-2.5 px-3 text-xs text-gray-400">{{ p.category }}</td>
                <td class="py-2.5 px-3 text-right text-xs text-white">TSh {{ fmtNum(p.price) }}</td>
                <td class="py-2.5 px-3 text-right text-xs text-white">{{ p.stock_qty }}</td>
                <td class="py-2.5 px-3 text-right text-xs text-emerald-300">+{{ p.bonus_mb }}MB / {{ p.bonus_minutes }}m</td>
                <td class="py-2.5 px-3 text-right text-xs text-orange-300">{{ p.units_sold || p.total_sold || 0 }}</td>
                <td class="py-2.5 px-3 text-right">
                  <button @click="toggleSokoProduct(p)" class="text-xs px-2 py-0.5 rounded-full" :class="p.is_active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-gray-500/15 text-gray-400'">
                    {{ p.is_active ? 'Active' : 'Paused' }}
                  </button>
                </td>
              </tr>
              <tr v-if="!sokoProducts.length"><td colspan="7" class="text-center py-8 text-xs text-gray-500">No Soko commodities added yet.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- PARTNER CAMPAIGNS TAB -->
    <template v-if="activeTab === 'partners'">
      <div class="section-card">
        <div class="section-header">
          <h3 class="section-title"><i class="fas fa-handshake" style="color: #FF7A30"></i> Sponsor &amp; Bank Campaigns</h3>
        </div>
        <div class="section-body">
          <div v-for="c in partnerCampaigns" :key="c.id" class="p-4 rounded-xl mb-3" style="background: #0a0a0f; border: 1px solid var(--border)">
            <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-14 h-14 rounded-lg overflow-hidden flex items-center justify-center flex-shrink-0" style="background: rgba(59,130,246,0.1)">
                  <img v-if="c.image_url" :src="c.image_url" class="w-full h-full object-cover" @error="$event.target.style.display='none'">
                  <i v-else class="fas" :class="c.campaign_type === 'ad_video' ? 'fa-video' : c.campaign_type === 'bank_form' ? 'fa-file-signature' : 'fa-bullhorn'" style="color: #60a5fa"></i>
                </div>
                <div class="min-w-0">
                  <p class="font-medium text-white text-sm truncate">{{ c.campaign_name }}</p>
                  <p class="text-xs" style="color: #6b7280">{{ typeLabel(c.campaign_type) }} &bull; {{ c.company_name || c.owner_name || 'Partner' }} ({{ c.owner_role === 'bank_partner' ? 'Bank' : 'Sponsor' }})</p>
                  <p v-if="c.description" class="text-xs truncate max-w-md" style="color: #6b7280">{{ c.description }}</p>
                </div>
              </div>
              <div class="flex gap-1 flex-shrink-0">
                <template v-if="!c.approved_by">
                  <button @click="approvePartner(c)" class="text-xs px-3 py-1.5 rounded-lg bg-green-500/10 text-green-400"><i class="fas fa-check mr-1"></i>Approve</button>
                  <button @click="rejectPartner(c)" class="text-xs px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400"><i class="fas fa-times mr-1"></i>Reject</button>
                </template>
                <template v-else>
                  <button @click="togglePartner(c)" class="text-xs px-3 py-1.5 rounded-lg" :class="c.is_active ? 'bg-yellow-500/10 text-yellow-400' : 'bg-green-500/10 text-green-400'">
                    <i class="fas mr-1" :class="c.is_active ? 'fa-pause' : 'fa-play'"></i>{{ c.is_active ? 'Pause' : 'Resume' }}
                  </button>
                </template>
              </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-6 gap-3">
              <div class="p-2 rounded-lg" style="background: rgba(139,92,246,0.05)">
                <p class="text-xs" style="color: #6b7280">Status</p>
                <p class="text-sm font-medium" :style="{ color: !c.approved_by ? '#f59e0b' : c.is_active ? '#34d399' : '#6b7280' }">{{ !c.approved_by ? 'PENDING' : c.is_active ? 'LIVE' : 'PAUSED' }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(255,122,48,0.05)">
                <p class="text-xs" style="color: #6b7280">Reward</p>
                <p class="text-sm font-medium text-white">{{ fmtMB(c.reward_bytes) }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(59,130,246,0.05)">
                <p class="text-xs" style="color: #6b7280">Budget</p>
                <p class="text-sm font-medium text-white">TSh {{ fmtNum(c.total_budget) }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(239,68,68,0.05)">
                <p class="text-xs" style="color: #6b7280">Spent</p>
                <p class="text-sm font-medium text-white">TSh {{ fmtNum(c.spent_budget) }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(16,185,129,0.05)">
                <p class="text-xs" style="color: #6b7280">Completions</p>
                <p class="text-sm font-medium text-white">{{ c.total_completions || 0 }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(245,158,11,0.05)">
                <p class="text-xs" style="color: #6b7280">CPA</p>
                <p class="text-sm font-medium text-white">TSh {{ fmtNum(c.cost_per_action) }}</p>
              </div>
            </div>
            <p v-if="c.video_url" class="text-xs mt-2 truncate" style="color: #6b7280"><i class="fas fa-link mr-1"></i>{{ c.video_url }}</p>
            <p v-if="c.ad_id" class="text-xs mt-1" style="color: #34d399"><i class="fas fa-eye mr-1"></i>Served to customers as ad #{{ c.ad_id }}</p>
          </div>
          <div v-if="!partnerCampaigns.length" class="text-center py-12" style="color: #6b7280"><p>No partner campaigns submitted yet.</p></div>
        </div>
      </div>
    </template>

    <!-- CAMPAIGNS TAB -->
    <template v-if="activeTab === 'campaigns'">
      <div class="section-card">
        <div class="section-header">
          <h3 class="section-title"><i class="fas fa-bullhorn" style="color: #FF7A30"></i> Marketing Campaigns</h3>
          <button @click="showCreateCampaign = true" class="btn btn-primary btn-sm"><i class="fas fa-plus mr-1"></i> Create Campaign</button>
        </div>
        <div class="section-body">
          <div v-for="c in campaigns" :key="c.id" class="p-4 rounded-xl mb-3" style="background: #0a0a0f; border: 1px solid var(--border)">
            <div class="flex items-center justify-between mb-3">
              <div class="flex items-center gap-2">
                <div class="w-10 h-10 rounded-lg flex items-center justify-center" :style="{ background: statusBg(c.status) }">
                  <i class="fas" :class="statusIcon(c.status)" :style="{ color: statusColor(c.status) }"></i>
                </div>
                <div>
                  <p class="font-medium text-white text-sm">{{ c.name }}</p>
                  <p class="text-xs" style="color: #6b7280">{{ c.campaign_type || 'General' }} &bull; {{ c.target_audience || 'All' }}</p>
                </div>
              </div>
              <div class="flex gap-1">
                <button v-if="c.status === 'draft' || c.status === 'paused'" @click="lifecycle(c, 'activate')" class="text-xs px-2 py-1 rounded-lg bg-green-500/10 text-green-400">Activate</button>
                <button v-if="c.status === 'active'" @click="lifecycle(c, 'pause')" class="text-xs px-2 py-1 rounded-lg bg-yellow-500/10 text-yellow-400">Pause</button>
                <button v-if="c.status === 'active'" @click="lifecycle(c, 'complete')" class="text-xs px-2 py-1 rounded-lg bg-blue-500/10 text-blue-400">Complete</button>
                <button v-if="c.status !== 'completed' && c.status !== 'cancelled'" @click="lifecycle(c, 'cancel')" class="text-xs px-2 py-1 rounded-lg bg-red-500/10 text-red-400">Cancel</button>
              </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div class="p-2 rounded-lg" style="background: rgba(59,130,246,0.05)">
                <p class="text-xs" style="color: #6b7280">Budget</p>
                <p class="text-sm font-medium text-white">TSh {{ fmtNum(c.budget) }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(239,68,68,0.05)">
                <p class="text-xs" style="color: #6b7280">Spent</p>
                <p class="text-sm font-medium text-white">TSh {{ fmtNum(c.actual_spend || c.spent) }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(16,185,129,0.05)">
                <p class="text-xs" style="color: #6b7280">Completions</p>
                <p class="text-sm font-medium text-white">{{ c.completed_count || 0 }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(245,158,11,0.05)">
                <p class="text-xs" style="color: #6b7280">CPL</p>
                <p class="text-sm font-medium text-white">{{ c.completed_count > 0 ? 'TSh ' + fmtNum((c.actual_spend || c.spent || 0) / c.completed_count) : '—' }}</p>
              </div>
              <div class="p-2 rounded-lg" style="background: rgba(139,92,246,0.05)">
                <p class="text-xs" style="color: #6b7280">Status</p>
                <p class="text-sm font-medium" :style="{ color: statusColor(c.status) }">{{ (c.status || 'draft').toUpperCase() }}</p>
              </div>
            </div>
          </div>
          <div v-if="!campaigns.length" class="text-center py-12" style="color: #6b7280"><p>No campaigns yet. Create one to start tracking.</p></div>
        </div>
      </div>
    </template>

    <!-- VIEW AD MODAL -->
    <div v-if="viewAd" class="fixed inset-0 z-50 flex items-center justify-center p-4" style="background: rgba(0,0,0,0.7); backdrop-filter: blur(4px)">
      <div class="relative w-full max-w-lg rounded-2xl p-6 max-h-[90vh] overflow-y-auto" style="background: #111118; border: 1px solid #1e1e2a">
        <button @click="viewAd = null" class="absolute top-4 right-4" style="color: #6b7280"><i class="fas fa-times text-lg hover:text-white"></i></button>
        <h3 class="text-lg font-bold text-white mb-1">{{ viewAd.title }}</h3>
        <p class="text-xs mb-4" :class="adStatusClass(viewAd.ad_status).split(' ').find(c => c.startsWith('text-'))">{{ adStatusLabel(viewAd.ad_status) }}<span v-if="viewAd.ad_status === 'removed'"> &middot; {{ viewAd.delete_reason }}</span></p>
        <div class="rounded-xl overflow-hidden bg-black flex items-center justify-center" style="min-height: 180px">
          <video v-if="viewAd.video_url" :src="viewAd.video_url" controls class="w-full max-h-72"></video>
          <img v-else-if="viewAd.image_url" :src="viewAd.image_url" class="w-full max-h-72 object-contain">
          <p v-else class="text-sm" style="color: #6b7280">No media</p>
        </div>
        <p class="text-sm text-white/70 mt-3">{{ viewAd.description || 'No description' }}</p>
        <div class="grid grid-cols-2 gap-3 mt-4 text-sm">
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Total views</p><p class="text-white font-semibold">{{ fmtNum(viewAd.view_count) }}</p></div>
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Unique people</p><p class="text-white font-semibold">{{ fmtNum(viewAd.unique_viewers) }}</p></div>
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Watched fully</p><p class="text-green-400 font-semibold">{{ fmtNum(viewAd.completed_views) }} ({{ completionRate(viewAd) }}%)</p></div>
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Views today</p><p class="text-white font-semibold">{{ fmtNum(viewAd.views_today) }}</p></div>
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Data given away</p><p class="text-white font-semibold">{{ fmtBytesMB(viewAd.reward_bytes_given) }}</p></div>
          <div class="rounded-lg p-3" style="background: #0a0a0f"><p class="text-xs" style="color: #6b7280">Runs until</p><p class="text-white font-semibold">{{ viewAd.expires_date || 'No end date' }}</p></div>
        </div>
        <p class="text-xs mt-3" style="color: #6b7280">Shown for {{ viewAd.duration }}s &middot; reward {{ fmtMB(viewAd.reward_bytes) }} per full view</p>
      </div>
    </div>

    <!-- REMOVE AD MODAL -->
    <div v-if="removeAd" class="fixed inset-0 z-50 flex items-center justify-center p-4" style="background: rgba(0,0,0,0.7); backdrop-filter: blur(4px)">
      <div class="relative w-full max-w-md rounded-2xl p-5" style="background: #111118; border: 1px solid #1e1e2a">
        <button @click="removeAd = null" class="absolute top-4 right-4" style="color: #6b7280"><i class="fas fa-times text-lg hover:text-white"></i></button>
        <h3 class="text-base font-bold text-white mb-1.5">Remove ad</h3>
        <p class="text-xs mb-3" style="color: #9ca3af">"{{ removeAd.title }}" stops showing to customers immediately.</p>
        <div class="flex flex-wrap gap-1.5 mb-2.5">
          <button
            v-for="preset in ['Demo video removed', 'Expired campaign', 'Duplicate upload', 'Replace with new edit']"
            :key="preset"
            type="button"
            @click="removeReason = preset"
            class="text-[11px] px-2.5 py-1 rounded-full bg-white/5 hover:bg-[#FF7A30]/20 border border-white/10 text-gray-300"
          >
            {{ preset }}
          </button>
        </div>
        <label class="input-label">Reason (required)</label>
        <textarea v-model="removeReason" class="form-input text-xs" rows="2" placeholder="Tap a reason above or type custom reason..."></textarea>
        <button @click="confirmRemoveAd()" class="btn w-full mt-3 bg-red-600 text-white" :disabled="removeReason.trim().length < 3 || removing">
          <i v-if="removing" class="fas fa-spinner fa-spin mr-1"></i>
          {{ removing ? 'Removing...' : 'Remove ad immediately' }}
        </button>
      </div>
    </div>

    <!-- CREATE AD MODAL (Compact, Organized, Flexible Video Chunk Upload + Watch/Click MB Rewards) -->
    <div v-if="showCreateAd" data-testid="admin-create-ad-modal" class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4" style="background: rgba(0,0,0,0.72); backdrop-filter: blur(4px)">
      <div class="relative w-full max-w-xl rounded-2xl p-4 sm:p-5 max-h-[92vh] overflow-y-auto" style="background: #111118; border: 1px solid #262636">
        <button @click="closeCreateAdModal" class="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-gray-400 hover:text-white"><i class="fas fa-times text-sm"></i></button>
        <div class="mb-3 pr-8">
          <h3 class="text-base font-bold text-white">Upload &amp; Publish Ad</h3>
          <p class="text-[11px] text-gray-400">Supports any video length/format via fast chunked upload. Set watch &amp; button-click rewards clearly.</p>
        </div>

        <div class="space-y-3">
          <!-- 1. Campaign Basics -->
          <div class="p-3 rounded-xl bg-[#0a0a10] border border-[#1e1e2a] space-y-2.5">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2">
                <label class="input-label">Ad Title *</label>
                <input v-model="adForm.title" class="form-input text-xs py-2" placeholder="Short, catchy headline">
              </div>
              <div>
                <label class="input-label">Runs For</label>
                <select v-model="adForm.duration_option" class="form-input text-xs py-2">
                  <option value="1d">1 day</option>
                  <option value="5d">5 days</option>
                  <option value="1w">1 week</option>
                  <option value="2w">2 weeks</option>
                  <option value="1m">1 month</option>
                </select>
              </div>
            </div>
            <div>
              <label class="input-label">Caption / Description</label>
              <textarea v-model="adForm.description" class="form-input text-xs py-1.5" rows="2" placeholder="Short description customers see below the video"></textarea>
            </div>
          </div>

          <!-- 2. Flexible Video / Media Upload + Spinner Arch -->
          <div class="p-3 rounded-xl bg-[#0a0a10] border border-[#1e1e2a] space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label class="input-label m-0">Video or Image Media *</label>
              <span class="text-[10px] text-gray-400">MP4, WebM, MOV, MKV, AVI, JPG, PNG · Auto-resumable</span>
            </div>
            <input type="file" accept="video/*,image/*,.mp4,.webm,.mov,.m4v,.mkv,.avi,.3gp" @change="onAdFile($event)" class="form-input text-xs py-1.5">
            <div v-if="adForm.file || uploadProgress.show" class="flex items-center gap-3 p-2.5 rounded-xl bg-[#151520] border border-white/10">
              <!-- Spinner Arch -> Green Check Ring -->
              <div class="hb-admin-ring shrink-0" :class="{ spin: uploadProgress.show && !uploadProgress.done, done: uploadProgress.done }">
                <svg viewBox="0 0 36 36" class="w-8 h-8">
                  <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="3" />
                  <circle
                    cx="18" cy="18" r="14" fill="none"
                    :stroke="uploadProgress.done ? '#22c55e' : '#FF7A30'"
                    stroke-width="3" stroke-linecap="round"
                    stroke-dasharray="88"
                    :stroke-dashoffset="Math.max(0, 88 - Math.max(14, (88 * uploadProgress.pct) / 100))"
                  />
                  <path
                    v-if="uploadProgress.done"
                    d="M11.5 18.5l4.2 4.2 8.8-9.2"
                    fill="none" stroke="#22c55e" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"
                  />
                </svg>
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2 text-xs">
                  <span class="font-semibold text-white truncate">{{ adForm.file?.name || 'Media selected' }}</span>
                  <span class="font-mono font-bold shrink-0" :class="uploadProgress.done ? 'text-emerald-400' : 'text-orange-300'">
                    {{ uploadProgress.done ? '✓' : (uploadProgress.show ? `${uploadProgress.pct}%` : `${((adForm.file?.size || 0) / 1048576).toFixed(1)} MB`) }}
                  </span>
                </div>
                <p class="text-[10.5px] text-gray-400 mt-0.5 truncate">
                  {{ uploadProgress.label || (adForm.file ? `${((adForm.file.size) / 1048576).toFixed(2)} MB · Ready to upload` : '') }}
                </p>
                <div v-if="uploadProgress.show" class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mt-1.5">
                  <div
                    class="h-full transition-all duration-150"
                    :class="uploadProgress.done ? 'bg-emerald-500' : 'bg-[#FF7A30]'"
                    :style="{ width: uploadProgress.pct + '%' }"
                  ></div>
                </div>
              </div>
            </div>
          </div>

          <!-- 3. Watch Video & Click Button MB Rewards (Noticeable & Structured) -->
          <div class="p-3 rounded-xl bg-[#0a0a10] border border-[#FF7A30]/30 space-y-2.5">
            <div class="flex items-center justify-between">
              <p class="text-xs font-bold text-[#FF7A30] flex items-center gap-1.5">
                <i class="fas fa-gift"></i> Customer MB &amp; Action Rewards
              </p>
              <span class="text-[10px] text-gray-400">Watch MB + Click Button MB</span>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label class="input-label text-emerald-300">Watch Video Reward (MB) *</label>
                <input v-model.number="adForm.reward_mb" data-testid="ad-watch-reward-mb" type="number" min="0" class="form-input text-xs py-1.5" placeholder="15">
              </div>
              <div>
                <label class="input-label">Watch Duration (sec)</label>
                <input v-model.number="adForm.duration_seconds" type="number" min="1" max="600" class="form-input text-xs py-1.5" placeholder="30">
              </div>
              <div class="col-span-2 sm:col-span-1">
                <label class="input-label">Action Button Tier</label>
                <select v-model="adForm.cta_tier" class="form-input text-xs py-1.5">
                  <option value="standard_green">Green Button (Visit/Call)</option>
                  <option value="golden_orange">Orange Golden (Buy/Order)</option>
                  <option value="none">Watch Only (No Button)</option>
                </select>
              </div>
            </div>

            <template v-if="adForm.cta_tier !== 'none'">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-white/5">
                <div>
                  <label class="input-label">Action Type</label>
                  <select v-model="adForm.cta_type" class="form-input text-xs py-1.5">
                    <template v-if="adForm.cta_tier === 'standard_green'">
                      <option value="phone">Phone Call</option>
                      <option value="whatsapp">WhatsApp</option>
                      <option value="social">Social Media</option>
                      <option value="website">External Website</option>
                    </template>
                    <template v-else>
                      <option value="buy">Buy Product/Offer</option>
                      <option value="order">Order Service</option>
                      <option value="apply">Apply Now</option>
                      <option value="install_app">Install App</option>
                    </template>
                  </select>
                </div>
                <div>
                  <label class="input-label">Button Label</label>
                  <input v-model="adForm.cta_label" class="form-input text-xs py-1.5" placeholder="e.g. Tembelea / Nunua">
                </div>
                <div>
                  <label class="input-label">Target Phone / URL</label>
                  <input v-model="adForm.cta_target" class="form-input text-xs py-1.5" placeholder="https:// or 07XXXXXXXX">
                </div>
              </div>

              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="input-label text-orange-300">Click Button Reward (MB) *</label>
                  <input v-model.number="adForm.cta_reward_mb" data-testid="ad-click-reward-mb" type="number" min="0" class="form-input text-xs py-1.5" :placeholder="adForm.cta_tier === 'golden_orange' ? '50' : '20'">
                </div>
                <div>
                  <label class="input-label">Click Bonus Time (mins)</label>
                  <input v-model.number="adForm.golden_reward_minutes" type="number" min="0" class="form-input text-xs py-1.5" :placeholder="adForm.cta_tier === 'golden_orange' ? '30' : '0'">
                </div>
              </div>
            </template>
          </div>

          <p v-if="createError" class="text-xs text-red-400 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">{{ createError }}</p>

          <button
            @click="createAd()"
            class="btn btn-primary w-full py-2.5 text-sm font-bold flex items-center justify-center gap-2"
            :disabled="!adForm.title || !adForm.file || creating"
          >
            <i v-if="creating" class="fas fa-circle-notch fa-spin"></i>
            <span>{{ creating ? (uploadProgress.label || 'Uploading & publishing...') : 'Upload and Publish Ad' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- CREATE CAMPAIGN MODAL -->
    <div v-if="showCreateCampaign" class="fixed inset-0 z-50 flex items-center justify-center p-4" style="background: rgba(0,0,0,0.7); backdrop-filter: blur(4px)">
      <div class="relative w-full max-w-md rounded-2xl p-6" style="background: #111118; border: 1px solid #1e1e2a">
        <button @click="showCreateCampaign = false" class="absolute top-4 right-4" style="color: #6b7280"><i class="fas fa-times text-lg hover:text-white"></i></button>
        <h3 class="text-lg font-bold text-white mb-4">Create Campaign</h3>
        <div class="space-y-3">
          <div><label class="input-label">Campaign Name *</label><input v-model="campForm.name" class="form-input" placeholder="Q4 Growth Campaign"></div>
          <div><label class="input-label">Type</label>
            <select v-model="campForm.campaign_type" class="form-input">
              <option value="social_media">Social Media</option>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
              <option value="radio">Radio</option>
              <option value="tv">TV</option>
              <option value="flyer">Flyers</option>
              <option value="event">Event</option>
              <option value="referral">Referral</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="input-label">Budget (TSh)</label><input v-model.number="campForm.budget" type="number" class="form-input" placeholder="1000000"></div>
            <div><label class="input-label">Description</label><input v-model="campForm.description" class="form-input" placeholder="Short note"></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="input-label">Start Date</label><input v-model="campForm.start_date" type="date" class="form-input"></div>
            <div><label class="input-label">End Date</label><input v-model="campForm.end_date" type="date" class="form-input"></div>
          </div>
          <div><label class="input-label">Target Audience</label>
            <select v-model="campForm.target_audience" class="form-input">
              <option value="all">All Users</option>
              <option value="students">Students</option>
              <option value="business">Business</option>
              <option value="resellers">Resellers</option>
            </select>
          </div>
          <button @click="createCampaign()" class="btn btn-primary w-full" :disabled="!campForm.name || creating"><i v-if="creating" class="fas fa-spinner fa-spin mr-1"></i> Create Campaign</button>
        </div>
      </div>
    </div>

    <!-- CREATE SOKO COMMODITY MODAL -->
    <div v-if="showCreateSoko" class="fixed inset-0 z-50 flex items-center justify-center p-4" style="background: rgba(0,0,0,0.7); backdrop-filter: blur(4px)">
      <div class="relative w-full max-w-md rounded-2xl p-6" style="background: #111118; border: 1px solid #1e1e2a">
        <button @click="showCreateSoko = false" class="absolute top-4 right-4 text-gray-400 hover:text-white"><i class="fas fa-times"></i></button>
        <h3 class="text-lg font-bold text-white mb-4">Add Soko Commodity</h3>
        <div class="space-y-3">
          <div><label class="input-label">Commodity Name *</label><input v-model="sokoForm.name" class="form-input" placeholder="e.g. Pocket MiFi 4G"></div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="input-label">Category</label><input v-model="sokoForm.category" class="form-input" placeholder="Gear"></div>
            <div><label class="input-label">Badge Label</label><input v-model="sokoForm.badge_label" class="form-input" placeholder="Best Seller"></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="input-label">Price (TSh) *</label><input v-model.number="sokoForm.price" type="number" min="0" class="form-input"></div>
            <div><label class="input-label">Stock Qty</label><input v-model.number="sokoForm.stock_qty" type="number" min="0" class="form-input"></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="input-label">Bonus MB Reward</label><input v-model.number="sokoForm.bonus_mb" type="number" min="0" class="form-input"></div>
            <div><label class="input-label">Internet Time (mins)</label><input v-model.number="sokoForm.bonus_minutes" type="number" min="0" class="form-input"></div>
          </div>
          <div><label class="input-label">Description</label><textarea v-model="sokoForm.description" rows="2" class="form-input"></textarea></div>
          <button @click="createSokoProduct()" class="btn btn-primary w-full" :disabled="!sokoForm.name || creatingSoko">
            {{ creatingSoko ? 'Saving...' : 'Publish Commodity' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="toast.show" class="fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl text-sm font-medium" :style="toast.type === 'success' ? 'background: rgba(16,185,129,0.9); color: #fff' : 'background: rgba(239,68,68,0.9); color: #fff'">{{ toast.message }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, nextTick } from 'vue'
import api, { adminGet, adminPost, adminPut, apiPost } from '../../api/client'

const activeTab = ref('ads')
const creating = ref(false)
const ads = ref([])
const campaigns = ref([])
const campaignStats = ref({})
const showCreateAd = ref(false)
const showCreateCampaign = ref(false)
const showCreateSoko = ref(false)
const creatingSoko = ref(false)
const sokoProducts = ref([])
const socialAnalytics = ref({ topLikedAds: [], ctaTierBreakdown: [], topCommodities: [], recentComments: [], recentSokoOrders: [] })
const adsChartRef = ref(null)
const sokoChartRef = ref(null)
let adsChart = null
let sokoChart = null

const emptyAdForm = () => ({
  title: '', description: '', file: null, duration_option: '1m', duration_seconds: 30, reward_mb: 15,
  cta_tier: 'standard_green', cta_type: 'website', cta_label: '', cta_target: '', cta_reward_mb: 25, golden_reward_mb: 50, golden_reward_minutes: 0
})
const adForm = ref(emptyAdForm())
const showRemovedAds = ref(false)
const visibleAds = computed(() => showRemovedAds.value ? ads.value : ads.value.filter(a => a.ad_status !== 'removed'))
const removedAdsCount = computed(() => ads.value.filter(a => a.ad_status === 'removed').length)
const uploadProgress = ref({ show: false, pct: 0, done: false, label: '' })
let adminUploadToken = 0
const adminPreupload = ref({ token: 0, mediaUrl: '', duration: 30, done: false, promise: null })
const emptySokoForm = () => ({ name: '', category: 'Gear', price: 0, stock_qty: 10, bonus_mb: 100, bonus_minutes: 60, badge_label: '', description: '' })
const sokoForm = ref(emptySokoForm())
const viewAd = ref(null)
const removeAd = ref(null)
const removeReason = ref('')
const removing = ref(false)
const createError = ref('')
const partnerCampaigns = ref([])
const pendingCount = computed(() => partnerCampaigns.value.filter(c => !c.approved_by).length)
const emptyCampForm = () => ({ name: '', description: '', campaign_type: 'social_media', budget: 0, start_date: new Date().toISOString().slice(0, 10), end_date: '', target_audience: 'all' })
const campForm = ref(emptyCampForm())

const toast = ref({ show: false, message: '', type: 'success' })
function showToast(msg, type = 'success') { toast.value = { show: true, message: msg, type }; setTimeout(() => toast.value.show = false, 3000) }

function fmtNum(n) { return Number(n || 0).toLocaleString() }
function fmtMB(bytes) { if (!bytes) return '0 MB'; return (bytes / 1024 / 1024).toFixed(0) + ' MB' }
function completionRate(ad) { const t = (ad.view_count || ad.views_count || 0); return t > 0 ? Math.round((ad.completed_views || 0) / t * 100) : 0 }

function statusBg(s) { return { active: 'rgba(16,185,129,0.1)', paused: 'rgba(245,158,11,0.1)', completed: 'rgba(59,130,246,0.1)', cancelled: 'rgba(239,68,68,0.1)', draft: 'rgba(107,114,128,0.1)' }[s] || 'rgba(107,114,128,0.1)' }
function statusColor(s) { return { active: '#34d399', paused: '#f59e0b', completed: '#60a5fa', cancelled: '#f87171', draft: '#6b7280' }[s] || '#6b7280' }
function statusIcon(s) { return { active: 'fa-play', paused: 'fa-pause', completed: 'fa-check', cancelled: 'fa-times', draft: 'fa-pencil-alt' }[s] || 'fa-circle' }

async function loadAll() {
  try {
    const [r, sa, sp] = await Promise.all([
      adminGet('/business/campaigns'),
      adminGet('/business/social-analytics').catch(() => ({})),
      adminGet('/business/soko/products').catch(() => ({}))
    ])
    ads.value = r.ads || []
    partnerCampaigns.value = r.partnerCampaigns || []
    campaigns.value = r.campaigns || []
    campaignStats.value = r.stats || {}
    if (sa?.success) socialAnalytics.value = sa
    if (sp?.success) sokoProducts.value = sp.products || []
    if (activeTab.value === 'analytics') {
      await nextTick()
      renderSocialCharts()
    }
  } catch (e) { console.error(e) }
}

async function switchAdminTab(tab) {
  activeTab.value = tab
  if (tab === 'analytics') {
    await nextTick()
    renderSocialCharts()
  }
}

function renderSocialCharts() {
  if (typeof Chart === 'undefined') return
  if (adsChartRef.value) {
    if (adsChart) adsChart.destroy()
    const topAds = socialAnalytics.value.topLikedAds || []
    adsChart = new Chart(adsChartRef.value, {
      type: 'bar',
      data: {
        labels: topAds.map(a => a.title?.slice(0, 18) || `#${a.id}`),
        datasets: [
          { label: 'Likes', data: topAds.map(a => Number(a.likes_count || 0)), backgroundColor: '#f43f5e' },
          { label: 'Comments', data: topAds.map(a => Number(a.comments_count || 0)), backgroundColor: '#60a5fa' },
          { label: 'CTA Clicks', data: topAds.map(a => Number(a.cta_clicks_count || 0)), backgroundColor: '#FF7A30' }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#d1d5db' } } },
        scales: {
          x: { ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          y: { beginAtZero: true, ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } }
        }
      }
    })
  }
  if (sokoChartRef.value) {
    if (sokoChart) sokoChart.destroy()
    const topItems = socialAnalytics.value.topCommodities || []
    sokoChart = new Chart(sokoChartRef.value, {
      type: 'bar',
      data: {
        labels: topItems.map(p => p.name?.slice(0, 18) || `#${p.id}`),
        datasets: [
          { label: 'Units Sold', data: topItems.map(p => Number(p.units_sold || 0)), backgroundColor: '#34d399' }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#d1d5db' } } },
        scales: {
          x: { ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } },
          y: { beginAtZero: true, ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } }
        }
      }
    })
  }
}

async function createSokoProduct() {
  creatingSoko.value = true
  try {
    await adminPost('/business/soko/products', sokoForm.value)
    showToast('Soko commodity added')
    showCreateSoko.value = false
    sokoForm.value = emptySokoForm()
    loadAll()
  } catch (e) {
    showToast('Failed: ' + (e.response?.data?.message || e.message), 'error')
  } finally {
    creatingSoko.value = false
  }
}

async function toggleSokoProduct(p) {
  try {
    await adminPut(`/business/soko/products/${p.id}`, { is_active: p.is_active ? 0 : 1 })
    showToast(p.is_active ? 'Commodity paused' : 'Commodity activated')
    loadAll()
  } catch {
    showToast('Failed', 'error')
  }
}

function fmtBytesMB(bytes) { return ((Number(bytes) || 0) / 1048576).toFixed(1) + ' MB' }

function adStatusLabel(s) {
  return { live: 'LIVE', expired: 'EXPIRED', removed: 'REMOVED', inactive: 'PAUSED' }[s] || 'PAUSED'
}
function adStatusClass(s) {
  return {
    live: 'bg-green-500/10 text-green-400',
    expired: 'bg-gray-500/10 text-gray-400',
    removed: 'bg-red-500/10 text-red-400',
    inactive: 'bg-yellow-500/10 text-yellow-400',
  }[s] || 'bg-yellow-500/10 text-yellow-400'
}

function openAdView(ad) { viewAd.value = ad }
function openAdRemove(ad) { removeAd.value = ad; removeReason.value = '' }

async function confirmRemoveAd() {
  if (!removeAd.value) return
  removing.value = true
  const targetId = removeAd.value.id
  try {
    await api.delete(`/admin/business/ads/${targetId}`, { data: { reason: removeReason.value.trim() }, timeout: 30000 })
    ads.value = ads.value.map(a => a.id === targetId ? { ...a, ad_status: 'removed', is_active: 0 } : a)
    showToast('Ad removed immediately from customers')
    removeAd.value = null
    void loadAll()
  } catch (e) {
    showToast('Failed: ' + (e.response?.data?.message || e.message), 'error')
  }
  removing.value = false
}

function closeCreateAdModal() {
  adminUploadToken += 1
  adminPreupload.value = { token: 0, mediaUrl: '', duration: 30, done: false, promise: null }
  uploadProgress.value = { show: false, pct: 0, done: false, label: '' }
  showCreateAd.value = false
}

function fingerprintFile(file, chunkBytes) {
  const raw = `${file.name || 'media'}|${file.size}|${file.lastModified || 0}|${chunkBytes}`
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `adm_${file.size.toString(36)}_${(h >>> 0).toString(36)}`
}

async function uploadAdminMediaChunked(file, token, onPct) {
  const CHUNK_BYTES = 192 * 1024
  const conn = typeof navigator !== 'undefined' ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection) : null
  const slowNet = Boolean(conn && (conn.saveData || /2g/i.test(String(conn.effectiveType || ''))))
  const CONCURRENCY = slowNet ? 1 : 2
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_BYTES))
  const uploadId = fingerprintFile(file, CHUNK_BYTES)
  const loadedPerChunk = new Array(totalChunks).fill(0)

  let alreadyUploaded = new Set()
  try {
    const st = await api.get(`/admin/business/uploads/status?uploadId=${encodeURIComponent(uploadId)}`, { timeout: 30000 })
    if (Array.isArray(st.data?.uploaded)) {
      alreadyUploaded = new Set(st.data.uploaded.filter(i => Number.isInteger(i) && i >= 0 && i < totalChunks))
      for (const i of alreadyUploaded) {
        const start = i * CHUNK_BYTES
        loadedPerChunk[i] = Math.min(file.size, start + CHUNK_BYTES) - start
      }
    }
  } catch {}

  const report = () => {
    const sent = loadedPerChunk.reduce((a, b) => a + b, 0)
    const pct = Math.min(99, Math.round((sent / Math.max(1, file.size)) * 100))
    if (onPct) onPct(pct, sent)
  }
  report()

  const pending = []
  for (let i = 0; i < totalChunks; i++) {
    if (!alreadyUploaded.has(i)) pending.push(i)
  }

  let cursor = 0
  const sendChunk = async (idx) => {
    if (token !== adminUploadToken) throw new Error('Upload cancelled')
    const start = idx * CHUNK_BYTES
    const end = Math.min(file.size, start + CHUNK_BYTES)
    const slice = file.slice(start, end)
    for (let attempt = 0; attempt < 5; attempt++) {
      if (token !== adminUploadToken) throw new Error('Upload cancelled')
      try {
        const fd = new FormData()
        fd.append('uploadId', uploadId)
        fd.append('index', String(idx))
        fd.append('chunk', slice, 'chunk.bin')
        await api.post('/admin/business/uploads/chunk', fd, {
          timeout: 60000,
          onUploadProgress: (ev) => {
            if (ev.total) {
              const frac = Math.min(0.85, ev.loaded / ev.total)
              loadedPerChunk[idx] = Math.round((end - start) * frac)
              report()
            }
          }
        })
        loadedPerChunk[idx] = end - start
        report()
        return
      } catch (err) {
        loadedPerChunk[idx] = 0
        report()
        if (attempt === 4) throw err
        await new Promise(r => setTimeout(r, Math.min(4000, 650 * (attempt + 1))))
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async () => {
      while (cursor < pending.length) {
        const nextIdx = pending[cursor++]
        await sendChunk(nextIdx)
      }
    })
  )

  if (token !== adminUploadToken) throw new Error('Upload cancelled')
  const doneRes = await api.post('/admin/business/uploads/complete', {
    uploadId,
    totalChunks,
    filename: file.name || 'video.mp4',
    mime: file.type || ''
  }, { timeout: 60000 })
  return doneRes.data
}

function onAdFile(event) {
  const file = event.target.files?.[0] || null
  adForm.value.file = file
  createError.value = ''
  if (!file) {
    uploadProgress.value = { show: false, pct: 0, done: false, label: '' }
    return
  }

  // Probe local video metadata to suggest exact duration flexibly
  if (file.type?.startsWith('video/') && typeof URL !== 'undefined') {
    try {
      const objUrl = URL.createObjectURL(file)
      const vid = document.createElement('video')
      vid.preload = 'metadata'
      vid.onloadedmetadata = () => {
        const d = Math.round(Number(vid.duration || 0))
        if (Number.isFinite(d) && d > 0) {
          adForm.value.duration_seconds = Math.min(600, Math.max(1, d))
        }
        URL.revokeObjectURL(objUrl)
      }
      vid.onerror = () => URL.revokeObjectURL(objUrl)
      vid.src = objUrl
    } catch {}
  }

  if (file.size <= 384 * 1024) {
    adminPreupload.value = { token: 0, mediaUrl: '', duration: adForm.value.duration_seconds || 30, done: false, promise: null }
    uploadProgress.value = { show: true, pct: 100, done: true, label: 'Media ready · Instant upload' }
    return
  }

  const token = ++adminUploadToken
  const totalMb = (file.size / 1048576).toFixed(1)
  uploadProgress.value = { show: true, pct: 2, done: false, label: `Uploading 0% (0.0 / ${totalMb} MB)...` }
  const preState = { token, mediaUrl: '', duration: 30, done: false, promise: null }
  preState.promise = uploadAdminMediaChunked(file, token, (pct, sent) => {
    if (token !== adminUploadToken) return
    uploadProgress.value = {
      show: true,
      pct,
      done: false,
      label: `Uploading ${pct}% (${(sent / 1048576).toFixed(1)} / ${totalMb} MB)...`
    }
  }).then((res) => {
    if (token !== adminUploadToken) return null
    preState.mediaUrl = res?.mediaUrl || ''
    preState.duration = Number(res?.duration || adForm.value.duration_seconds || 30)
    preState.done = !!preState.mediaUrl
    uploadProgress.value = { show: true, pct: 100, done: true, label: 'Uploaded · Ready to publish!' }
    return preState
  }).catch(() => {
    if (token !== adminUploadToken) return null
    uploadProgress.value = { show: false, pct: 0, done: false, label: 'Paused — click Publish to finish upload' }
    return null
  })
  adminPreupload.value = preState
}

async function createAd() {
  creating.value = true
  createError.value = ''
  try {
    const file = adForm.value.file
    let uploadedMediaUrl = ''

    if (file && file.size > 384 * 1024) {
      if (adminPreupload.value.promise) {
        uploadProgress.value = {
          show: true,
          pct: adminPreupload.value.done ? 100 : uploadProgress.value.pct,
          done: adminPreupload.value.done,
          label: adminPreupload.value.done ? 'Media ready · Saving ad...' : uploadProgress.value.label
        }
        await adminPreupload.value.promise
      }
      if (adminPreupload.value.done && adminPreupload.value.mediaUrl) {
        uploadedMediaUrl = adminPreupload.value.mediaUrl
      } else {
        const token = ++adminUploadToken
        const totalMb = (file.size / 1048576).toFixed(1)
        const res = await uploadAdminMediaChunked(file, token, (pct, sent) => {
          uploadProgress.value = {
            show: true,
            pct,
            done: false,
            label: `Uploading ${pct}% (${(sent / 1048576).toFixed(1)} / ${totalMb} MB)...`
          }
        })
        uploadedMediaUrl = res?.mediaUrl || ''
      }
    }

    uploadProgress.value = { show: true, pct: 95, done: false, label: 'Publishing ad campaign...' }

    const body = new FormData()
    body.append('title', adForm.value.title)
    body.append('description', adForm.value.description || '')
    body.append('duration_option', adForm.value.duration_option || '1m')
    body.append('duration_seconds', String(adForm.value.duration_seconds || 30))
    body.append('reward_mb', String(adForm.value.reward_mb ?? 15))
    body.append('cta_tier', adForm.value.cta_tier || 'standard_green')
    body.append('cta_type', adForm.value.cta_type || 'website')
    body.append('cta_label', adForm.value.cta_label || '')
    body.append('cta_target', adForm.value.cta_target || '')
    const btnMb = Number(adForm.value.cta_reward_mb ?? adForm.value.golden_reward_mb ?? 0)
    body.append('cta_reward_mb', String(btnMb))
    body.append('golden_reward_mb', String(btnMb))
    body.append('golden_reward_minutes', String(adForm.value.golden_reward_minutes || 0))
    if (uploadedMediaUrl) {
      body.append('uploadedMediaUrl', uploadedMediaUrl)
    } else if (file) {
      body.append('media', file)
    }

    await api.post('/admin/business/ads', body, {
      timeout: 300000,
      onUploadProgress: (ev) => {
        if (!uploadedMediaUrl && ev.total) {
          const p = Math.min(95, Math.round((ev.loaded / ev.total) * 100))
          uploadProgress.value = { show: true, pct: p, done: false, label: `Uploading ad ${p}%...` }
        }
      }
    })

    uploadProgress.value = { show: true, pct: 100, done: true, label: 'Ad uploaded & published!' }
    await new Promise(r => setTimeout(r, 600))
    showToast('Ad uploaded and published')
    closeCreateAdModal()
    adForm.value = emptyAdForm()
    loadAll()
  } catch (e) {
    uploadProgress.value = { ...uploadProgress.value, done: false }
    createError.value = e.response?.data?.message || e.message
    showToast('Failed: ' + createError.value, 'error')
  }
  creating.value = false
}

async function approveAd(ad) {
  try {
    await adminPut('/business/ads/' + ad.id, { approved: 1, is_active: 1 })
    showToast('Ad approved')
    loadAll()
  } catch (e) { showToast('Failed', 'error') }
}

async function declineAd(ad) {
  try {
    await adminPut('/business/ads/' + ad.id, { approved: 0, is_active: 0 })
    showToast('Ad deactivated')
    loadAll()
  } catch (e) { showToast('Failed', 'error') }
}

async function createCampaign() {
  creating.value = true
  try {
    await adminPost('/business/campaigns', campForm.value)
    showToast('Campaign created')
    showCreateCampaign.value = false
    campForm.value = emptyCampForm()
    loadAll()
  } catch (e) { showToast('Failed: ' + (e.response?.data?.message || e.message), 'error') }
  creating.value = false
}

function typeLabel(t) { return { ad_video: 'Video Ad', ad_image: 'Image Ad', bank_form: 'Lead Form', survey: 'Survey', app_install: 'App Install' }[t] || t }

async function approvePartner(c) {
  try {
    const r = await apiPost('/campaigns/admin/' + c.id + '/approve')
    showToast(r.ad_id ? 'Approved — now visible to customers' : 'Campaign approved')
    loadAll()
  } catch (e) { showToast('Failed: ' + (e.response?.data?.error || e.message), 'error') }
}

async function rejectPartner(c) {
  const reason = window.prompt('Reason for rejecting "' + c.campaign_name + '" (sent to the partner):', '')
  if (reason === null) return
  try {
    await apiPost('/campaigns/admin/' + c.id + '/reject', { reason })
    showToast('Campaign rejected')
    loadAll()
  } catch (e) { showToast('Failed: ' + (e.response?.data?.error || e.message), 'error') }
}

async function togglePartner(c) {
  try {
    await apiPost('/campaigns/' + c.id + '/toggle')
    showToast(c.is_active ? 'Campaign paused' : 'Campaign resumed')
    loadAll()
  } catch (e) { showToast('Failed: ' + (e.response?.data?.error || e.message), 'error') }
}

async function lifecycle(c, action) {
  try {
    await adminPost('/business/campaigns/' + c.id + '/lifecycle', { action })
    showToast('Campaign ' + action + 'd')
    loadAll()
  } catch (e) { showToast('Failed', 'error') }
}

onMounted(loadAll)
</script>

<style scoped>
.hb-admin-ring svg {
  transform: rotate(-90deg);
}
.hb-admin-ring.spin svg {
  animation: hbAdminSpin 1s linear infinite;
}
.hb-admin-ring.done svg {
  animation: none;
  transform: rotate(0deg);
}
@keyframes hbAdminSpin {
  to { transform: rotate(270deg); }
}
</style>
