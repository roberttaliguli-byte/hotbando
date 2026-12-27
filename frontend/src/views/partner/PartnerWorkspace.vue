<template>
  <div class="hb-partner-root" :data-partner-theme="partnerTheme" :class="{ 'onboard-mode': isOnboardMode }">
    <!-- Fullscreen Transition Loader -->
    <div class="loader" :class="{ on: loaderOpen, done: loaderDone }" aria-live="polite">
      <div class="arch" aria-hidden="true">
        <svg viewBox="0 0 56 56">
          <circle class="track" cx="28" cy="28" r="20" />
          <circle class="prog" cx="28" cy="28" r="20" />
        </svg>
      </div>
      <div class="arch-success" aria-hidden="true">
        <svg viewBox="0 0 56 56">
          <circle class="ok-ring" cx="28" cy="28" r="20" />
          <path class="ok-check" d="M18 28.5l6.2 6.2L38 20.8" />
        </svg>
      </div>
      <p>{{ loaderText }}</p>
    </div>

    <div class="shell" :class="{ 'has-side': !isOnboardMode, 'side-open': sideOpen }">
      <div class="side-scrim" @click="sideOpen = false"></div>

      <!-- Sidebar -->
      <aside class="sidebar">
        <div class="side-brand">
          <div class="side-mark">HB</div>
          <strong>HotBando <span>Partner</span></strong>
        </div>

        <div class="nav-group-label">Workspace</div>
        <button type="button" class="nav-btn" :class="{ active: currentNav === 'dashboard' }" @click="setNav('dashboard')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 13V8M8 13V3M13 13V6" /></svg>
          Dashboard
        </button>
        <button type="button" class="nav-btn" :class="{ active: currentNav === 'ads' }" @click="setNav('ads')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M5 7h6M5 10h4" /></svg>
          Campaigns &amp; Ads
          <span class="nav-count">{{ ads.length }}</span>
        </button>
        <button type="button" class="nav-btn" :class="{ active: currentNav === 'products' }" @click="setNav('products')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 5.5L8 3l5 2.5v5L8 13l-5-2.5v-5z" /><path d="M8 8v5M3 5.5L8 8l5-2.5" /></svg>
          Products
          <span class="nav-count">{{ products.length }}</span>
        </button>
        <button type="button" class="nav-btn" :class="{ active: currentNav === 'account' }" @click="setNav('account')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="6" r="2.5" /><path d="M3 13c1.5-2.5 8.5-2.5 10 0" /></svg>
          Account &amp; Status
        </button>

        <div class="side-foot">
          <div class="side-user">
            <div class="su-av">{{ partnerInitial }}</div>
            <div style="min-width:0">
              <strong>{{ partnerDisplayName }}</strong>
              <span>{{ statusInfo(partner?.appStatus).label }}</span>
            </div>
          </div>
          <button type="button" class="nav-btn" @click="togglePartnerTheme">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="8" r="3" /><path d="M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1 1M11.2 11.2l1 1M3.8 12.2l1-1M11.2 4.8l1-1" /></svg>
            <span>{{ partnerTheme === 'dark' ? 'Light mode' : 'Dark mode' }}</span>
          </button>
          <button type="button" class="nav-btn" @click="router.push('/hotspot/dashboard')">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 3.5L5.5 8 10 12.5" /></svg>
            Back to App
          </button>
          <button type="button" class="nav-btn" @click="handleSignOut">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 3H3.5A1.5 1.5 0 002 4.5v7A1.5 1.5 0 003.5 13H6M10.5 11.5L14 8l-3.5-3.5M14 8H6" /></svg>
            Sign out
          </button>
        </div>
      </aside>

      <!-- Main Column -->
      <div class="col">
        <header class="topbar">
          <div class="top-left">
            <div class="page-title">{{ topTitle }}</div>
          </div>
          <div class="top-right">
            <span v-if="!isOnboardMode && partner" class="chip">{{ partner.name }}</span>
            <button v-if="!isOnboardMode" type="button" class="btn btn-p btn-sm" @click="openAd()">+ New ad</button>
            <button v-if="!isOnboardMode" type="button" class="icon-btn menu-btn-right" aria-label="Open menu" @click="sideOpen = !sideOpen">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></svg>
            </button>
          </div>
        </header>

        <main class="main" :data-view="activeMainView">
          <!-- Loading state -->
          <div v-if="bootLoading" class="empty">
            <div class="empty-ic">
              <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="8" cy="8" r="5" /></svg>
            </div>
            <strong>Loading HotBando Partner…</strong>
            <span>Connecting to your partner account and live telemetry.</span>
          </div>

          <!-- 0. PARTNER SIGN IN (for /partner/login or signed-out visitors choosing Sign in) -->
          <section v-else-if="viewMode === 'login'" class="screen active">
            <div class="onboard-wrap">
              <div class="card">
                <div class="card-h">
                  <h1>Sign in to Partnership</h1>
                  <p>Access your HotBando Partner workspace to manage adverts and Soko products.</p>
                </div>

                <form class="form" style="margin-top: 16px;" @submit.prevent="submitPartnerLogin">
                  <div class="field">
                    <label for="plIdentifier">Phone number or Email</label>
                    <input id="plIdentifier" v-model="loginForm.identifier" autocomplete="username" placeholder="07XXXXXXXX or you@business.com" required />
                  </div>
                  <div class="field">
                    <label for="plPassword">Password</label>
                    <input id="plPassword" v-model="loginForm.password" type="password" autocomplete="current-password" placeholder="Enter your password" required />
                  </div>
                  <div v-if="loginError" class="notice-bar" style="background: var(--danger-soft); border-color: var(--danger-border); color: var(--danger);">
                    <span>{{ loginError }}</span>
                  </div>
                  <button type="submit" class="btn btn-p" :disabled="loginBusy">
                    {{ loginBusy ? 'Signing in…' : 'Sign in to Partnership' }}
                  </button>
                </form>

                <div style="margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 10px; justify-content: space-between; font-size: 12.5px;">
                  <span>New business? <button type="button" style="color: var(--orange); font-weight: 600;" @click="switchAuthView('onboard')">Sign up for Partnership</button></span>
                  <button type="button" style="color: var(--muted);" @click="router.push('/hotspot/dashboard')">Back to App</button>
                </div>
              </div>
            </div>
          </section>

          <!-- 1. ONBOARDING / PARTNERSHIP APPLICATION -->
          <section v-else-if="viewMode === 'onboard'" class="screen active">
            <div class="onboard-wrap">
              <div class="card">
                <div class="card-h">
                  <h1>Partner application</h1>
                  <p>{{ authenticated ? 'Complete 3 short steps to apply for Partnership & open your workspace.' : 'Create your HotBando Partner account in 3 short steps.' }}</p>
                </div>
                <div class="steps" aria-hidden="true">
                  <div class="step-dot" :class="{ on: regStep === 1, done: regStep > 1 }"></div>
                  <div class="step-dot" :class="{ on: regStep === 2, done: regStep > 2 }"></div>
                  <div class="step-dot" :class="{ on: regStep === 3 }"></div>
                </div>
                <div class="step-label">
                  {{ regStep === 1 ? 'Step 1 of 3 · Business' : regStep === 2 ? 'Step 2 of 3 · Contact' : 'Step 3 of 3 · Presence' }}
                </div>

                <form class="form" novalidate @submit.prevent="handleRegPrimary">
                  <div v-show="regStep === 1" class="form">
                    <div class="field">
                      <label for="regName">Business name</label>
                      <input id="regName" v-model="regForm.name" :class="{ 'is-invalid': regErr.name }" autocomplete="organization" placeholder="e.g. Sunrise Foods Ltd" />
                      <div class="field-err" :class="{ show: regErr.name }">Enter your business name.</div>
                    </div>
                    <div class="field">
                      <label for="regType">Partnership type</label>
                      <select id="regType" v-model="regForm.type">
                        <option value="advertiser">Advertiser</option>
                        <option value="bank">Bank / leads</option>
                        <option value="merchant">Marketplace merchant</option>
                      </select>
                    </div>
                    <div class="field">
                      <label for="regCategory">Business category</label>
                      <select id="regCategory" v-model="regForm.category">
                        <option value="retail">Retail</option>
                        <option value="food">Food &amp; drink</option>
                        <option value="finance">Finance</option>
                        <option value="telco">Telecom</option>
                        <option value="electronics">Electronics</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div v-show="regStep === 2" class="form">
                    <div class="field">
                      <label for="regContact">Contact person</label>
                      <input id="regContact" v-model="regForm.contact" :class="{ 'is-invalid': regErr.contact }" autocomplete="name" placeholder="Full name" />
                      <div class="field-err" :class="{ show: regErr.contact }">Enter a contact person.</div>
                    </div>
                    <div class="field">
                      <label for="regPhone">Phone number</label>
                      <input id="regPhone" v-model="regForm.phone" type="tel" :class="{ 'is-invalid': regErr.phone }" autocomplete="tel" placeholder="+255 7XX XXX XXX" />
                      <div class="field-err" :class="{ show: regErr.phone }">Enter a valid phone number.</div>
                    </div>
                    <div class="field">
                      <label for="regEmail">Email address</label>
                      <input id="regEmail" v-model="regForm.email" type="email" :class="{ 'is-invalid': regErr.email }" autocomplete="email" placeholder="you@business.com" />
                      <div class="field-err" :class="{ show: regErr.email }">Enter a valid email address.</div>
                    </div>
                    <div v-if="!authenticated" class="field">
                      <label for="regPassword">Password</label>
                      <input id="regPassword" v-model="regForm.password" type="password" :class="{ 'is-invalid': regErr.password }" autocomplete="new-password" placeholder="At least 6 characters" />
                      <div class="field-err" :class="{ show: regErr.password }">Password must be at least 6 characters.</div>
                    </div>
                  </div>

                  <div v-show="regStep === 3" class="form">
                    <div class="field">
                      <label for="regCity">City or region</label>
                      <input id="regCity" v-model="regForm.city" placeholder="Dar es Salaam" />
                    </div>
                    <div class="field">
                      <label for="regWebsite">Website or social link <span class="opt">Optional</span></label>
                      <input id="regWebsite" v-model="regForm.website" type="url" :class="{ 'is-invalid': regErr.website }" placeholder="https://example.com" />
                      <div class="field-err" :class="{ show: regErr.website }">Enter a valid URL starting with http:// or https://</div>
                    </div>
                    <div class="field">
                      <label for="regNote">What will you promote? <span class="opt">Optional</span></label>
                      <textarea id="regNote" v-model="regForm.note" rows="2" placeholder="Briefly describe your products, offers, or campaigns"></textarea>
                    </div>
                  </div>

                  <div v-if="regServerError" class="notice-bar" style="background: var(--danger-soft); border-color: var(--danger-border); color: var(--danger);">
                    <span>{{ regServerError }}</span>
                  </div>

                  <div class="actions" style="justify-content:space-between; margin-top:4px;">
                    <button v-if="regStep > 1" type="button" class="btn btn-g" @click="regStep--">Back</button>
                    <div style="flex:1"></div>
                    <button type="submit" class="btn btn-p" :disabled="regBusy">
                      {{ regStep === 3 ? (regBusy ? 'Submitting…' : 'Submit application') : 'Continue' }}
                    </button>
                  </div>
                </form>

                <div style="margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 10px; justify-content: space-between; font-size: 12.5px;">
                  <span v-if="!authenticated">Already a partner? <button type="button" style="color: var(--orange); font-weight: 600;" @click="switchAuthView('login')">Sign in for Partnership</button></span>
                  <span v-else-if="partner">Already applied? <button type="button" style="color: var(--orange); font-weight: 600;" @click="viewMode = 'workspace'">Open Workspace</button></span>
                  <button type="button" style="color: var(--muted);" @click="router.push('/hotspot/dashboard')">Back to App</button>
                </div>
              </div>
            </div>
          </section>

          <!-- WORKSPACE SCREENS -->
          <template v-else>
            <!-- 2. DASHBOARD -->
            <section v-if="currentNav === 'dashboard'" class="screen active">
              <div class="dash">
                <div class="dh">
                  <div>
                    <h1>Overview</h1>
                    <p>
                      {{ partner?.name || 'Your business' }} ·
                      <template v-if="liveCount"><span class="live-dot"></span>{{ liveCount }} live</template>
                      <template v-else>0 live</template>
                      · {{ scheduledCount }} scheduled · {{ draftCount }} draft{{ draftCount === 1 ? '' : 's' }}
                    </p>
                  </div>
                  <div class="dh-r">
                    <div class="rng">
                      <button
                        v-for="r in RANGES"
                        :key="r[0]"
                        type="button"
                        :class="{ on: dashRange === r[0] }"
                        @click="changeDashRange(r[0])"
                      >{{ r[1] }}</button>
                    </div>
                    <span class="badge" :class="statusInfo(partner?.appStatus).cls">
                      {{ statusInfo(partner?.appStatus).label }}
                    </span>
                  </div>
                </div>

                <div v-if="!ads.length" class="empty">
                  <div class="empty-ic" v-html="IC.v"></div>
                  <strong>No campaigns yet</strong>
                  <span>Create your first advert to track real impressions, clicks, and linked Soko product sales.</span>
                  <button type="button" class="btn btn-p btn-sm" style="margin-top:8px" @click="openAd()">+ Create your first ad</button>
                </div>

                <template v-else>
                  <div class="kpis">
                    <button
                      v-for="k in ['v', 'c', 'p', 'rev']"
                      :key="k"
                      type="button"
                      class="kpi"
                      :class="{ on: dashMetric === k }"
                      @click="dashMetric = k"
                    >
                      <div class="kpi-h"><span class="kpi-ic" v-html="IC[k]"></span>{{ METRICS[k].label }}</div>
                      <div class="kpi-n">{{ METRICS[k].type === 'm' ? moneyC(dashTotals[k]) : fmt(dashTotals[k]) }}</div>
                      <div class="kpi-f">
                        <span class="dl" :class="deltaInfo(dashTotals[k], dashPrevTotals ? dashPrevTotals[k] : null).cls">
                          {{ deltaInfo(dashTotals[k], dashPrevTotals ? dashPrevTotals[k] : null).text }}
                        </span>
                        <span class="spark" v-html="sparkSvg(dashCur.map(b => b[k]))"></span>
                      </div>
                    </button>
                  </div>

                  <div class="mks">
                    <div class="mk">
                      <div class="mk-l">Click rate (CTR)</div>
                      <div class="mk-n">{{ pctS(dashCtr, 2) }}</div>
                      <div class="mk-f"><span>Clicks ÷ views</span></div>
                    </div>
                    <div class="mk">
                      <div class="mk-l">Conversion (CVR)</div>
                      <div class="mk-n">{{ pctS(dashCvr, 2) }}</div>
                      <div class="mk-f"><span>Purchases ÷ clicks</span></div>
                    </div>
                    <div class="mk">
                      <div class="mk-l">Campaign spend</div>
                      <div class="mk-n">{{ moneyC(dashTotals.spend) }}</div>
                      <div class="mk-f"><span>Paid campaigns</span></div>
                    </div>
                    <div class="mk">
                      <div class="mk-l">ROAS</div>
                      <div class="mk-n">{{ dashRoas.toFixed(2) }}×</div>
                      <div class="mk-f"><span>Revenue ÷ spend</span></div>
                    </div>
                  </div>

                  <div class="grid-main">
                    <div class="panel">
                      <div class="panel-h">
                        <div>
                          <h2>{{ METRICS[dashMetric].label }} over time</h2>
                          <p><strong>{{ METRICS[dashMetric].type === 'm' ? moneyC(dashTotals[dashMetric]) : fmt(dashTotals[dashMetric]) }}</strong> · {{ analytics?.label || 'vs prev period' }}</p>
                        </div>
                        <div class="legend">
                          <span><i style="background:var(--orange)"></i>Current</span>
                          <span v-if="dashPrev && dashPrev.length"><i style="background:var(--line-2)"></i>Previous</span>
                        </div>
                      </div>
                      <div class="chart" ref="chartWrapEl" @pointermove="onChartPointerMove" @pointerleave="chartHover.visible = false">
                        <svg :viewBox="`0 0 ${chartMeta.W} ${chartMeta.H}`">
                          <defs>
                            <linearGradient id="hbPartnerGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0" stop-color="#FF6A00" stop-opacity=".18" />
                              <stop offset="1" stop-color="#FF6A00" stop-opacity="0" />
                            </linearGradient>
                          </defs>
                          <g v-for="g in chartGeom.gridLines" :key="g.y">
                            <line class="gl" :x1="chartMeta.PL" :x2="chartMeta.W - chartMeta.PR" :y1="g.y" :y2="g.y" />
                            <text class="ax" :x="chartMeta.PL - 8" :y="g.y + 3.5" text-anchor="end">{{ compact(g.val) }}</text>
                          </g>
                          <text
                            v-for="xl in chartGeom.xLabels"
                            :key="xl.idx"
                            class="ax"
                            :x="xl.x"
                            :y="chartMeta.H - 8"
                            :text-anchor="xl.anchor"
                          >{{ xl.text }}</text>
                          <path v-if="chartGeom.areaPath" :d="chartGeom.areaPath" fill="url(#hbPartnerGrad)" />
                          <path v-if="chartGeom.prevPath" class="ln prev" :d="chartGeom.prevPath" />
                          <path v-if="chartGeom.curPath" class="ln cur" :d="chartGeom.curPath" />
                          <line class="vl" :x1="chartHover.px" :x2="chartHover.px" :y1="chartMeta.PT" :y2="chartMeta.PT + chartMeta.ih" :style="{ opacity: chartHover.visible ? 1 : 0 }" />
                          <circle class="dt" r="4.5" :cx="chartHover.px" :cy="chartHover.py" :style="{ opacity: chartHover.visible ? 1 : 0 }" />
                        </svg>
                        <div class="tip" :style="{ left: chartHover.tipLeft + 'px', opacity: chartHover.visible ? 1 : 0 }">
                          <span>{{ chartHover.dateLabel }}</span>
                          <b>{{ chartHover.valueLabel }}</b>
                          <span>{{ METRICS[dashMetric].label }}</span>
                        </div>
                      </div>
                    </div>

                    <div class="panel">
                      <div class="panel-h"><div><h2>Conversion funnel</h2><p>From impression to purchase</p></div></div>
                      <div class="fn">
                        <div>
                          <div class="fn-t"><span>Views</span><span>{{ fmt(dashTotals.v) }}</span></div>
                          <div class="fn-bar"><i :style="{ width: funnelWidth(dashTotals.v) + '%' }"></i></div>
                        </div>
                        <div>
                          <div class="fn-t"><span>Clicks</span><span>{{ fmt(dashTotals.c) }}</span></div>
                          <div class="fn-bar"><i :style="{ width: funnelWidth(dashTotals.c) + '%' }"></i></div>
                          <div class="fn-s">{{ pctS(dashCtr, 2) }} CTR</div>
                        </div>
                        <div>
                          <div class="fn-t"><span>Purchases</span><span>{{ fmt(dashTotals.p) }}</span></div>
                          <div class="fn-bar"><i :style="{ width: funnelWidth(dashTotals.p) + '%' }"></i></div>
                          <div class="fn-s">{{ pctS(dashCvr, 2) }} CVR</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="grid-main">
                    <div class="panel">
                      <div class="panel-h"><div><h2>Campaign performance</h2><p>{{ sortedCampaignRows.length }} campaign{{ sortedCampaignRows.length === 1 ? '' : 's' }}</p></div></div>
                      <template v-if="sortedCampaignRows.length">
                        <div class="perf-head">
                          <span>Campaign</span>
                          <button type="button" :class="{ on: dashSort === 'v' }" @click="dashSort = 'v'">Views</button>
                          <button type="button" :class="{ on: dashSort === 'c' }" @click="dashSort = 'c'">Clicks</button>
                          <button type="button" class="hide-sm" :class="{ on: dashSort === 'ctr' }" @click="dashSort = 'ctr'">CTR</button>
                          <button type="button" :class="{ on: dashSort === 'p' }" @click="dashSort = 'p'">Orders</button>
                          <button type="button" class="hide-sm" :class="{ on: dashSort === 'rev' }" @click="dashSort = 'rev'">Revenue</button>
                          <button type="button" class="hide-sm" :class="{ on: dashSort === 'roas' }" @click="dashSort = 'roas'">ROAS</button>
                        </div>
                        <button
                          v-for="r in sortedCampaignRows"
                          :key="r.id"
                          type="button"
                          class="perf-row"
                          @click="openAdView(r.id)"
                        >
                          <span class="pr-t">
                            <strong>{{ r.title }}</strong>
                            <small>{{ r.status === 'live' ? daysLeftText(r.end) : statusInfo(r.status).label }}</small>
                          </span>
                          <span class="num">{{ compact(r.v) }}</span>
                          <span class="num">{{ compact(r.c) }}</span>
                          <span class="num hide-sm">{{ pctS(r.ctr, 1) }}</span>
                          <span class="num">{{ fmt(r.p) }}</span>
                          <span class="num hide-sm">{{ moneyC(r.rev) }}</span>
                          <span class="num hide-sm">{{ r.roas.toFixed(1) }}×</span>
                        </button>
                      </template>
                      <p v-else class="hint">Publish a campaign to track its performance here.</p>
                    </div>

                    <div class="panel">
                      <div class="panel-h"><div><h2>Workspace notes</h2><p>Quick actions &amp; hygiene</p></div></div>
                      <div class="ins">
                        <div v-if="partner?.appStatus !== 'approved'" class="ins-i">
                          <i>!</i>
                          <span>Your partnership status is <strong>{{ statusInfo(partner?.appStatus).label }}</strong>. Active products and paid ads go live on HotBando once approved.</span>
                        </div>
                        <div v-if="!liveCount" class="ins-i">
                          <i>!</i>
                          <span>No campaigns are live right now. Review drafts or schedule and pay for a new advert.</span>
                        </div>
                        <div v-if="adsWithoutProductCount" class="ins-i">
                          <i>i</i>
                          <span>{{ adsWithoutProductCount }} advert(s) have no Soko product linked. Link a product to track marketplace purchases.</span>
                        </div>
                        <div class="ins-i">
                          <i>✓</i>
                          <span>Metrics are backed by live views, CTA clicks, and Soko orders across HotBando WiFi &amp; App.</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </section>

            <!-- 3. CAMPAIGNS & ADS -->
            <section v-if="currentNav === 'ads'" class="screen active">
              <div class="stats-strip">
                <div class="stat-mini"><div class="n">{{ ads.length }}</div><div class="l">Total ads</div></div>
                <div class="stat-mini"><div class="n ac">{{ liveCount }}</div><div class="l">Live</div></div>
                <div class="stat-mini"><div class="n">{{ scheduledCount }}</div><div class="l">Scheduled</div></div>
                <div class="stat-mini"><div class="n">{{ draftCount + unpaidCount }}</div><div class="l">Draft / Unpaid</div></div>
                <div class="stat-mini"><div class="n">{{ moneyC(totalPaidSpend) }}</div><div class="l">Paid spend</div></div>
              </div>

              <div class="toolbar">
                <div class="filter-pills">
                  <button
                    v-for="f in [['all', 'All'], ['live', 'Live'], ['scheduled', 'Scheduled'], ['draft', 'Drafts'], ['unpaid', 'Unpaid'], ['ended', 'Ended']]"
                    :key="f[0]"
                    type="button"
                    class="fp"
                    :class="{ on: adFilter === f[0] }"
                    @click="adFilter = f[0]"
                  >{{ f[1] }}</button>
                </div>
                <button type="button" class="btn btn-p btn-sm" @click="openAd()">+ New ad</button>
              </div>

              <div v-if="!filteredAds.length" class="empty">
                <strong>No {{ adFilter === 'all' ? 'adverts' : adFilter + ' adverts' }}</strong>
                <span>{{ ads.length ? 'Try switching filters.' : 'Create your first advert to get started.' }}</span>
                <button v-if="!ads.length" type="button" class="btn btn-p btn-sm" style="margin-top:8px" @click="openAd()">+ New ad</button>
              </div>

              <div v-else class="ad-list-card">
                <article v-for="ad in filteredAds" :key="ad.id" class="ad-row">
                  <div class="ad-thumb">
                    <video v-if="ad.video_url" :src="ad.video_url" muted playsinline preload="metadata"></video>
                    <img v-else-if="ad.image_url" :src="ad.image_url" alt="" />
                    <img v-else-if="ad.productSnapshot?.image_url" :src="ad.productSnapshot.image_url" alt="" />
                    <div v-else class="ph">No media</div>
                    <span v-if="ad.video_url" class="play">▶</span>
                  </div>
                  <div class="ad-main">
                    <div class="ad-title">{{ ad.title || 'Untitled advert' }}</div>
                    <div class="ad-sub">{{ ad.productSnapshot?.name ? 'Linked: ' + ad.productSnapshot.name : (ad.body || 'No description') }}</div>
                    <div class="ad-meta">
                      <span><b>{{ ad.hours || 0 }}h</b></span>
                      <span><b>{{ money(ad.charge || 0) }}</b></span>
                      <span v-if="ad.ctas?.length"><b>{{ ad.ctas.length }}</b>CTA{{ ad.ctas.length === 1 ? '' : 's' }}</span>
                      <span>{{ ad.status === 'live' ? daysLeftText(ad.end) : when(ad.start) }}</span>
                    </div>
                  </div>
                  <div class="ad-side">
                    <span class="badge" :class="adBadgeClass(ad.status)">{{ adStatusLabel(ad.status) }}</span>
                    <div class="actions">
                      <button type="button" class="btn btn-g btn-sm" @click="openAdView(ad.id)">View</button>
                      <button type="button" class="btn btn-g btn-sm" @click="openAd(ad.id)">Edit</button>
                      <button type="button" class="btn btn-d btn-sm" @click="deleteAd(ad)">Delete</button>
                    </div>
                  </div>
                </article>
              </div>
            </section>

            <!-- 4. PRODUCTS -->
            <section v-if="currentNav === 'products'" class="screen active">
              <div class="toolbar">
                <div>
                  <h2>Marketplace products</h2>
                  <p class="hint" style="margin-top:2px">Manage Soko products independently and link them to any campaign.</p>
                </div>
                <button type="button" class="btn btn-p btn-sm" @click="openProdModal()">+ Add product</button>
              </div>

              <div v-if="!products.length" class="empty">
                <strong>No products yet</strong>
                <span>Add products here to sell on Soko and link them into your advertising campaigns.</span>
                <button type="button" class="btn btn-p btn-sm" style="margin-top:8px" @click="openProdModal()">+ Add product</button>
              </div>

              <div v-else class="prod-grid">
                <article v-for="p in products" :key="p.id" class="prod-card">
                  <div class="prod-top">
                    <img v-if="p.image" class="prod-img" :src="p.image" alt="" />
                    <div v-else class="prod-img">□</div>
                    <div class="prod-info">
                      <h3>{{ p.name }}</h3>
                      <div class="prod-price">{{ money(p.price) }}</div>
                      <div class="prod-meta">
                        <span>{{ p.stock ?? 0 }} in stock</span>
                        <span v-if="p.sku">SKU: {{ p.sku }}</span>
                        <span v-if="p.category">{{ p.category }}</span>
                      </div>
                    </div>
                  </div>
                  <p v-if="p.desc" class="prod-desc">{{ p.desc }}</p>
                  <div class="prod-foot">
                    <span class="badge" :class="p.status === 'active' ? 'b-live' : p.status === 'out' ? 'b-rejected' : 'b-draft'">{{ p.status || 'active' }}</span>
                    <div class="actions">
                      <button type="button" class="btn btn-g btn-sm" @click="openProdModal(p.id)">Edit</button>
                      <button type="button" class="btn btn-d btn-sm" @click="deleteProduct(p)">Delete</button>
                    </div>
                  </div>
                </article>
              </div>
            </section>

            <!-- 5. ACCOUNT & STATUS -->
            <section v-if="currentNav === 'account'" class="screen active">
              <div v-if="partner" class="card acct">
                <div class="acct-hero">
                  <div class="acct-av">{{ partnerInitial }}</div>
                  <div class="acct-id">
                    <h2>{{ partner.name }}</h2>
                    <p>{{ partner.type || 'Partner' }} · {{ partner.category || '—' }}</p>
                    <div class="acct-chips">
                      <span class="badge" :class="statusInfo(partner.appStatus).cls">{{ statusInfo(partner.appStatus).label }}</span>
                      <span class="acct-chip">ID: {{ partner.accountId || '—' }}</span>
                      <span class="acct-chip">Wallet: {{ money(walletBalance) }}</span>
                    </div>
                  </div>
                  <div class="actions">
                    <button type="button" class="btn btn-g btn-sm" @click="loadWorkspaceState()">Refresh status</button>
                    <button type="button" class="btn btn-p btn-sm" @click="openEditApplication()">Edit application</button>
                  </div>
                </div>

                <div class="acct-stats">
                  <div class="acct-stat"><div class="n">{{ ads.length }}</div><div class="l">Campaigns</div></div>
                  <div class="acct-stat"><div class="n">{{ liveCount }}</div><div class="l">Live now</div></div>
                  <div class="acct-stat"><div class="n">{{ products.length }}</div><div class="l">Products</div></div>
                </div>

                <div class="acct-sec">
                  <div
                    class="notice-bar"
                    style="margin-bottom:14px"
                    :style="partner.appStatus === 'approved' ? 'background: var(--ok-soft); border-color: var(--ok-border); color: var(--ok);' : partner.appStatus === 'rejected' ? 'background: var(--danger-soft); border-color: var(--danger-border); color: var(--danger);' : ''"
                  >
                    <span>
                      <strong>Application status:</strong>
                      <template v-if="partner.appStatus === 'approved'"> Your partnership is approved. Active Soko products and paid adverts go live immediately.</template>
                      <template v-else-if="partner.appStatus === 'info'"> Admin requested more information. Review the note below and update your application.</template>
                      <template v-else-if="partner.appStatus === 'rejected'"> This application was rejected. {{ partner.adminNote ? 'Note: ' + partner.adminNote : 'Update details and re-submit if eligible.' }}</template>
                      <template v-else> Your application is pending review by HotBando HQ. You can prepare draft ads and products in the meantime.</template>
                    </span>
                  </div>
                  <div v-if="partner.adminNote" class="acct-item full" style="margin-bottom: 12px;">
                    <span class="acct-label">Reviewer note</span>
                    <div class="acct-val">{{ partner.adminNote }}</div>
                  </div>
                  <div class="acct-grid">
                    <div class="acct-item"><span class="acct-label">Contact person</span><div class="acct-val">{{ partner.contact || '—' }}</div></div>
                    <div class="acct-item"><span class="acct-label">Phone</span><div class="acct-val">{{ partner.phone || '—' }}</div></div>
                    <div class="acct-item"><span class="acct-label">Email</span><div class="acct-val">{{ partner.email || '—' }}</div></div>
                    <div class="acct-item"><span class="acct-label">City / region</span><div class="acct-val">{{ partner.city || '—' }}</div></div>
                    <div class="acct-item full">
                      <span class="acct-label">Website / social</span>
                      <div class="acct-val">
                        <a v-if="partner.website && isValidUrl(partner.website)" :href="partner.website" target="_blank" rel="noopener noreferrer">{{ partner.website }}</a>
                        <span v-else>{{ partner.website || '—' }}</span>
                      </div>
                    </div>
                    <div v-if="partner.note" class="acct-item full"><span class="acct-label">Promotion description</span><div class="acct-val">{{ partner.note }}</div></div>
                  </div>
                </div>
              </div>
            </section>
          </template>
        </main>
      </div>
    </div>

    <!-- MODAL: AD CREATOR / EDITOR (WITH LIVE PREVIEW & MULTI-CTA) -->
    <div class="bd" :class="{ open: modalAdOpen }" role="dialog" aria-modal="true" @click.self="modalAdOpen = false">
      <div class="modal modal-wide">
        <div class="m-bar">
          <h3>{{ adForm.id ? 'Edit advert' : 'New advert' }}</h3>
          <button type="button" class="icon-btn" aria-label="Close" @click="modalAdOpen = false">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <div class="m-body">
          <div class="ad-creator-grid">
            <!-- Left: Form Steps -->
            <form novalidate @submit.prevent>
              <div class="ad-stepper">
                <button type="button" class="ad-step-dot" :class="{ on: adStep === 1, done: adStep > 1 }" @click="adStep = 1"><span>1</span> Creative</button>
                <button type="button" class="ad-step-dot" :class="{ on: adStep === 2, done: adStep > 2 }" @click="adStep = 2"><span>2</span> Product</button>
                <button type="button" class="ad-step-dot" :class="{ on: adStep === 3 }" @click="adStep = 3"><span>3</span> Schedule</button>
              </div>

              <!-- Step 1: Creative & Multi-CTA -->
              <div v-show="adStep === 1" class="ad-step">
                <div class="field">
                  <label for="adTitle">Advert title</label>
                  <input id="adTitle" v-model="adForm.title" :class="{ 'is-invalid': adErr.title }" maxlength="80" placeholder="Short, clear headline" />
                  <div class="field-err" :class="{ show: adErr.title }">Title is required.</div>
                </div>
                <div class="field">
                  <label for="adBody">Message</label>
                  <textarea id="adBody" v-model="adForm.body" :class="{ 'is-invalid': adErr.body }" maxlength="280" rows="3" placeholder="Tell customers what you are offering"></textarea>
                  <div class="field-err" :class="{ show: adErr.body }">Message is required.</div>
                </div>
                <div class="field">
                  <label>Media <span class="opt">Video or Image · optional</span></label>
                  <div class="media">
                    <div class="media-row">
                      <div class="media-thumb">{{ adForm.previewUrl ? '✓' : '▶' }}</div>
                      <div class="media-meta">
                        <strong>{{ adForm.mediaName || 'No media attached' }}</strong>
                        <span>MP4, WebM, JPG or PNG</span>
                      </div>
                      <label class="btn btn-g btn-sm file-btn">
                        Upload
                        <input type="file" accept="video/*,image/*" @change="onAdMediaSelect" />
                      </label>
                    </div>
                    <div v-if="adUploadPct > 0 && adSaving" style="display:flex;align-items:center;gap:8px">
                      <div style="flex:1;height:5px;background:var(--line);border-radius:999px;overflow:hidden"><div :style="{ width: adUploadPct + '%', height: '100%', background: 'var(--orange)' }"></div></div>
                      <span style="font-size:11px;color:var(--muted)">{{ adUploadPct }}%</span>
                    </div>
                    <button v-if="adForm.previewUrl" type="button" class="btn btn-g btn-sm" @click="clearAdMedia">Remove media</button>
                  </div>
                </div>
                <div class="field">
                  <label>
                    <span>Call-to-action buttons</span>
                    <button type="button" class="btn btn-g btn-sm" style="height:24px;font-size:11px" @click="adForm.ctas.push({ label: '', url: '' })">+ Add CTA</button>
                  </label>
                  <div class="cta-list">
                    <div v-for="(c, idx) in adForm.ctas" :key="idx" class="cta-item">
                      <input type="text" v-model="c.label" placeholder="Button label (e.g. Shop now)" maxlength="24" />
                      <input type="url" v-model="c.url" placeholder="https://example.com" />
                      <button type="button" class="btn btn-d btn-sm btn-icon-sm" aria-label="Remove CTA" @click="adForm.ctas.splice(idx, 1)">×</button>
                    </div>
                  </div>
                  <div class="hint">Add one or more destinations. URLs must start with http:// or https://</div>
                </div>
              </div>

              <!-- Step 2: Product -->
              <div v-show="adStep === 2" class="ad-step">
                <div class="field">
                  <label>Marketplace product</label>
                  <div class="seg">
                    <button type="button" :class="{ on: adProdMode === 'none' }" @click="setAdProdMode('none')">None</button>
                    <button type="button" :class="{ on: adProdMode === 'link' }" @click="setAdProdMode('link')">Link existing</button>
                    <button type="button" :class="{ on: adProdMode === 'new' }" @click="setAdProdMode('new')">+ Create new</button>
                  </div>
                </div>

                <div v-if="adProdMode === 'link'">
                  <div class="field" style="margin-bottom:8px">
                    <input v-model="prodPickSearch" type="search" placeholder="Search your products…" style="height:34px;font-size:12.5px" />
                  </div>
                  <div class="pick-list">
                    <button
                      v-for="p in filteredPickProducts"
                      :key="p.id"
                      type="button"
                      class="pick"
                      :class="{ on: adForm.productId === p.id }"
                      @click="adForm.productId = p.id"
                    >
                      <div>
                        <div class="nm">{{ p.name }}</div>
                        <div class="dt">{{ money(p.price) }} · {{ p.stock ?? 0 }} in stock</div>
                      </div>
                      <span class="pick-mark">✓</span>
                    </button>
                  </div>
                  <p v-if="!filteredPickProducts.length" class="hint">No matching products.</p>
                </div>

                <div v-if="adProdMode === 'new'" class="form">
                  <div class="row c2">
                    <div class="field">
                      <label for="npName">Product name</label>
                      <input id="npName" v-model="newInlineProd.name" placeholder="e.g. 1GB Data Pack" />
                    </div>
                    <div class="field">
                      <label for="npCategory">Category</label>
                      <select id="npCategory" v-model="newInlineProd.category">
                        <option value="">Select</option>
                        <option value="retail">Retail</option>
                        <option value="food">Food &amp; drink</option>
                        <option value="electronics">Electronics</option>
                        <option value="fashion">Fashion</option>
                        <option value="beauty">Beauty</option>
                        <option value="finance">Finance</option>
                        <option value="services">Services</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                  </div>
                  <div class="row c2">
                    <div class="field">
                      <label for="npPrice">Price (TZS)</label>
                      <input id="npPrice" v-model="newInlineProd.price" type="number" min="0" step="100" placeholder="5000" />
                    </div>
                    <div class="field">
                      <label for="npStock">Stock</label>
                      <input id="npStock" v-model="newInlineProd.stock" type="number" min="0" step="1" placeholder="50" />
                    </div>
                  </div>
                  <div class="field">
                    <label for="npDesc">Short description <span class="opt">Optional</span></label>
                    <textarea id="npDesc" v-model="newInlineProd.desc" rows="2" maxlength="160" placeholder="One-line summary"></textarea>
                  </div>
                </div>
              </div>

              <!-- Step 3: Schedule & Pricing -->
              <div v-show="adStep === 3" class="ad-step">
                <div class="field">
                  <label>Campaign duration</label>
                  <div class="dur-hint">
                    <button
                      v-for="d in [[1,'1h'],[6,'6h'],[24,'1 day'],[72,'3 days'],[168,'7 days'],[336,'14 days']]"
                      :key="d[0]"
                      type="button"
                      class="dur-chip"
                      :class="{ on: adDurationPreset === d[0] }"
                      @click="applyDurationPreset(d[0])"
                    >{{ d[1] }}</button>
                  </div>
                </div>
                <div class="row c2">
                  <div class="field">
                    <label for="adStart">Start date &amp; time</label>
                    <input id="adStart" v-model="adForm.start" type="datetime-local" @input="adDurationPreset = 0" />
                  </div>
                  <div class="field">
                    <label for="adEnd">End date &amp; time</label>
                    <input id="adEnd" v-model="adForm.end" type="datetime-local" @input="adDurationPreset = 0" />
                  </div>
                </div>
                <div class="field-err" :class="{ show: adScheduleHours <= 0 }">End time must be at least 1 hour after start time.</div>
                <div class="price-box">
                  <div>
                    <div class="l">Estimated charge</div>
                    <div class="h">{{ adScheduleHours > 0 ? `${adScheduleHours} hour${adScheduleHours === 1 ? '' : 's'} × TZS 2,000` : 'Invalid range (min 1 hour)' }}</div>
                  </div>
                  <div class="v">{{ adScheduleHours > 0 ? money(adScheduleHours * RATE) : '—' }}</div>
                </div>
                <p class="hint">Rate: TZS 2,000 per hour (minimum 1 hour). Saving a draft does not trigger payment.</p>
              </div>
            </form>

            <!-- Right: Live Advert Preview -->
            <div class="preview-shell">
              <div class="preview-label">
                <span>Live preview</span>
                <span>{{ adForm.status ? adForm.status.toUpperCase() : 'DRAFT' }}</span>
              </div>
              <div class="ad-preview-card">
                <div class="ap-header">
                  <div class="ap-av">{{ partnerInitial }}</div>
                  <div class="ap-brand">
                    <strong>{{ partner?.name || 'Your Business' }}</strong>
                    <span>Sponsored · HotBando</span>
                  </div>
                </div>
                <div class="ap-media">
                  <template v-if="adForm.previewUrl">
                    <img v-if="adForm.previewIsImage" :src="adForm.previewUrl" alt="" />
                    <video v-else :src="adForm.previewUrl" muted playsinline controls></video>
                  </template>
                  <template v-else>No media attached</template>
                </div>
                <div class="ap-body">
                  <div class="ap-title">{{ adForm.title.trim() || 'Your advert headline' }}</div>
                  <div class="ap-msg">{{ adForm.body.trim() || 'Your message will appear here as you type.' }}</div>
                  <div v-if="previewLinkedProduct" class="ap-prod">
                    <strong>{{ previewLinkedProduct.name }}</strong>
                    <span>{{ money(previewLinkedProduct.price) }}</span>
                  </div>
                  <div class="ap-ctas">
                    <template v-if="previewCtas.length">
                      <span v-for="(c, i) in previewCtas" :key="i" class="ap-cta-btn" :class="{ secondary: i > 0 }">{{ c.label }}</span>
                    </template>
                    <span v-else class="ap-cta-btn">Learn more</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="m-foot">
          <button v-if="adStep > 1" type="button" class="btn btn-g" @click="adStep--">Back</button>
          <button type="button" class="btn btn-g" :disabled="adSaving" @click="saveAd('draft')">{{ adSaving ? 'Saving…' : 'Save draft' }}</button>
          <button v-if="adStep < 3" type="button" class="btn btn-p" @click="adStep++">Next</button>
          <button v-else type="button" class="btn btn-p" :disabled="adSaving" @click="saveAd('unpaid')">{{ adSaving ? 'Saving…' : 'Review & pay' }}</button>
        </div>
      </div>
    </div>

    <!-- MODAL: PRODUCT -->
    <div class="bd" :class="{ open: modalProdOpen }" role="dialog" aria-modal="true" @click.self="modalProdOpen = false">
      <div class="modal">
        <div class="m-bar">
          <h3>{{ prodForm.id ? 'Edit product' : 'Add product' }}</h3>
          <button type="button" class="icon-btn" aria-label="Close" @click="modalProdOpen = false">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <form id="formProd" class="m-body" novalidate @submit.prevent="saveProduct">
          <div class="field">
            <label for="pName">Product name</label>
            <input id="pName" v-model="prodForm.name" :class="{ 'is-invalid': prodErr.name }" placeholder="e.g. Premium Coffee Beans 500g" />
            <div class="field-err" :class="{ show: prodErr.name }">Product name is required.</div>
          </div>
          <div class="row c2">
            <div class="field">
              <label for="pPrice">Price (TZS)</label>
              <input id="pPrice" v-model="prodForm.price" type="number" min="0" step="100" :class="{ 'is-invalid': prodErr.price }" placeholder="5000" />
              <div class="field-err" :class="{ show: prodErr.price }">Enter a valid price.</div>
            </div>
            <div class="field">
              <label for="pStock">Stock quantity</label>
              <input id="pStock" v-model="prodForm.stock" type="number" min="0" step="1" placeholder="50" />
            </div>
          </div>
          <div class="row c2">
            <div class="field">
              <label for="pCategory">Category</label>
              <select id="pCategory" v-model="prodForm.category">
                <option value="">Select category</option>
                <option value="retail">Retail</option>
                <option value="food">Food &amp; drink</option>
                <option value="electronics">Electronics</option>
                <option value="fashion">Fashion</option>
                <option value="beauty">Beauty</option>
                <option value="finance">Finance</option>
                <option value="services">Services</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div class="field">
              <label for="pStatus">Status</label>
              <select id="pStatus" v-model="prodForm.status">
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="out">Out of stock</option>
              </select>
            </div>
          </div>
          <div class="row c2">
            <div class="field">
              <label for="pSku">SKU <span class="opt">Optional</span></label>
              <input id="pSku" v-model="prodForm.sku" placeholder="HB-001" />
            </div>
            <div class="field">
              <label for="pLink">Product link <span class="opt">Optional</span></label>
              <input id="pLink" v-model="prodForm.link" type="url" placeholder="https://…" />
            </div>
          </div>
          <div class="field">
            <label>Product image <span class="opt">Optional</span></label>
            <div class="media">
              <div class="media-row">
                <img class="media-thumb" alt="Preview" :src="prodForm.previewUrl || defaultProdThumb" />
                <div class="media-meta">
                  <strong>{{ prodForm.imageName || 'No image' }}</strong>
                  <span>JPG, PNG or WebP · max 10MB</span>
                </div>
                <label class="btn btn-g btn-sm file-btn">
                  Upload
                  <input type="file" accept="image/*" @change="onProdImageSelect" />
                </label>
              </div>
              <button v-if="prodForm.previewUrl" type="button" class="btn btn-g btn-sm" @click="clearProdImage">Remove image</button>
            </div>
          </div>
          <div class="field">
            <label for="pDesc">Description <span class="opt">Optional</span></label>
            <textarea id="pDesc" v-model="prodForm.desc" rows="2" maxlength="200" placeholder="Short product description"></textarea>
          </div>
        </form>
        <div class="m-foot">
          <button type="button" class="btn btn-g" @click="modalProdOpen = false">Cancel</button>
          <button type="submit" form="formProd" class="btn btn-p" :disabled="prodSaving">{{ prodSaving ? 'Saving…' : 'Save product' }}</button>
        </div>
      </div>
    </div>

    <!-- MODAL: PAYMENT CONFIRMATION (REAL CLICKPESA & WALLET) -->
    <div class="bd" :class="{ open: modalPayOpen }" role="dialog" aria-modal="true" @click.self="modalPayOpen = false">
      <div class="modal">
        <div class="m-bar">
          <h3>Payment confirmation</h3>
          <button type="button" class="icon-btn" aria-label="Close" @click="modalPayOpen = false">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <div class="m-body">
          <div class="pay-box">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--muted)">Amount due</div>
            <div class="pay-amt">{{ money(pendingPayAd?.charge || 0) }}</div>
            <div class="hint" style="margin:0">{{ pendingPayAd?.title }} · {{ pendingPayAd?.hours }}h · {{ when(pendingPayAd?.start) }} → {{ when(pendingPayAd?.end) }}</div>
          </div>
          <div class="field">
            <label>Payment method</label>
            <div class="pay-methods">
              <button type="button" class="pm-btn" :class="{ on: payMethod === 'mpesa' }" @click="payMethod = 'mpesa'">M-Pesa</button>
              <button type="button" class="pm-btn" :class="{ on: payMethod === 'tigopesa' }" @click="payMethod = 'tigopesa'">Tigo Pesa</button>
              <button type="button" class="pm-btn" :class="{ on: payMethod === 'airtel' }" @click="payMethod = 'airtel'">Airtel Money</button>
            </div>
            <button
              v-if="walletBalance >= (pendingPayAd?.charge || 0) && (pendingPayAd?.charge || 0) > 0"
              type="button"
              class="pm-btn"
              style="margin-top:8px; width:100%;"
              :class="{ on: payMethod === 'wallet' }"
              @click="payMethod = 'wallet'"
            >Use Wallet Balance ({{ money(walletBalance) }})</button>
          </div>
          <div v-if="payMethod !== 'wallet'" class="field">
            <label for="payPhone">Mobile money number</label>
            <input id="payPhone" v-model="payPhone" type="tel" :class="{ 'is-invalid': payErrPhone }" placeholder="+255 7XX XXX XXX" autocomplete="tel" />
            <div class="field-err" :class="{ show: payErrPhone }">Enter a valid mobile money number.</div>
          </div>
          <div v-if="payErrorMsg" class="notice-bar" style="background: var(--danger-soft); border-color: var(--danger-border); color: var(--danger);">
            <span>{{ payErrorMsg }}</span>
          </div>
        </div>
        <div class="m-foot">
          <button type="button" class="btn btn-g" @click="modalPayOpen = false">Keep unpaid</button>
          <button type="button" class="btn btn-p" :disabled="payBusy" @click="confirmPayment">
            {{ payBusy ? 'Processing…' : (payMethod === 'wallet' ? 'Pay with wallet' : 'Pay & publish') }}
          </button>
        </div>
      </div>
    </div>

    <!-- MODAL: AD DETAILS -->
    <div class="bd" :class="{ open: !!viewingAd }" role="dialog" aria-modal="true" @click.self="viewingAd = null">
      <div v-if="viewingAd" class="modal">
        <div class="m-bar">
          <h3>Advert details</h3>
          <button type="button" class="icon-btn" aria-label="Close" @click="viewingAd = null">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <div class="m-body">
          <img v-if="viewingAd.image_url" :src="viewingAd.image_url" style="width:100%;max-height:220px;object-fit:cover;border-radius:10px" />
          <video v-else-if="viewingAd.video_url" :src="viewingAd.video_url" controls playsinline style="width:100%;max-height:220px;border-radius:10px;background:#000"></video>

          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
            <div>
              <h3 style="font-size:17px">{{ viewingAd.title }}</h3>
              <p class="hint" style="margin-top:4px">{{ viewingAd.body }}</p>
            </div>
            <span class="badge" :class="adBadgeClass(viewingAd.status)">{{ adStatusLabel(viewingAd.status) }}</span>
          </div>

          <div class="acct-grid">
            <div class="acct-item"><span class="acct-label">Schedule</span><div class="acct-val">{{ when(viewingAd.start) }} → {{ when(viewingAd.end) }}</div></div>
            <div class="acct-item"><span class="acct-label">Price</span><div class="acct-val">{{ money(viewingAd.charge || 0) }} ({{ viewingAd.hours || 0 }}h)</div></div>
            <div class="acct-item"><span class="acct-label">Product</span><div class="acct-val">{{ viewingAd.productSnapshot?.name || 'None linked' }}</div></div>
            <div class="acct-item"><span class="acct-label">Payment</span><div class="acct-val">{{ viewingAd.paidAt ? 'Paid (' + (viewingAd.paymentMethod || 'ClickPesa') + ')' : 'Unpaid' }}</div></div>
          </div>

          <div v-if="viewingAd.ctas?.length" class="actions">
            <template v-for="(c, idx) in viewingAd.ctas" :key="idx">
              <a v-if="c.url && isValidUrl(c.url)" class="btn btn-g btn-sm" :href="c.url" target="_blank" rel="noopener noreferrer">{{ c.label }} ↗</a>
              <span v-else class="badge b-draft">{{ c.label }}</span>
            </template>
          </div>
        </div>
        <div class="m-foot">
          <button type="button" class="btn btn-g" @click="editFromView(viewingAd.id)">Edit</button>
          <button v-if="!viewingAd.paidAt" type="button" class="btn btn-p" @click="payFromView(viewingAd)">Review &amp; pay</button>
          <button type="button" class="btn btn-d" @click="deleteAd(viewingAd, true)">Delete</button>
        </div>
      </div>
    </div>

    <!-- CONFIRM DIALOG -->
    <div v-if="confirmState" class="cf-bd" @click.self="resolveConfirm(false)">
      <div class="cf" role="alertdialog" aria-modal="true">
        <h4>{{ confirmState.title }}</h4>
        <p>{{ confirmState.msg }}</p>
        <div class="cf-a">
          <button type="button" class="btn btn-g" @click="resolveConfirm(false)">Cancel</button>
          <button type="button" class="btn btn-d" @click="resolveConfirm(true)">{{ confirmState.ok }}</button>
        </div>
      </div>
    </div>

    <!-- TOAST -->
    <div class="toast" :class="{ show: toastVisible }" role="status">
      <span>{{ toastText }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { apiDelete, apiGet, apiPost, apiPut } from '../../api/client'
import { useThemeStore } from '../../stores/theme'

const RATE = 2000
const HOUR = 36e5

const route = useRoute()
const router = useRouter()
const themeStore = useThemeStore()

const partnerTheme = computed(() => themeStore.mode === 'dark' ? 'dark' : 'light')
const togglePartnerTheme = () => themeStore.toggle()

const bootLoading = ref(true)
const authenticated = ref(false)
const user = ref(null)
const partner = ref(null)
const walletBalance = ref(0)
const ads = ref([])
const products = ref([])
const analytics = ref(null)

const viewMode = ref('workspace') // 'login' | 'onboard' | 'workspace'
const currentNav = ref('dashboard')
const sideOpen = ref(false)

const loaderOpen = ref(false)
const loaderDone = ref(false)
const loaderText = ref('Setting up your partner workspace…')

const toastVisible = ref(false)
const toastText = ref('')
let toastTimer = null
let paymentPollTimer = null

const confirmState = ref(null)
let confirmResolver = null

const isOnboardMode = computed(() => bootLoading.value || viewMode.value !== 'workspace')
const activeMainView = computed(() => (viewMode.value === 'workspace' ? currentNav.value : 'onboard'))
const topTitle = computed(() => {
  if (viewMode.value === 'login') return 'Partner Sign In'
  if (viewMode.value === 'onboard') return 'Partner'
  const map = { dashboard: 'Dashboard', ads: 'Campaigns & Ads', products: 'Products', account: 'Account & Status' }
  return map[currentNav.value] || 'Partner'
})

const partnerDisplayName = computed(() => partner.value?.name || user.value?.name || 'Partner')
const partnerInitial = computed(() => String(partnerDisplayName.value || 'P').trim().charAt(0).toUpperCase() || 'P')

const liveCount = computed(() => ads.value.filter(a => a.status === 'live').length)
const scheduledCount = computed(() => ads.value.filter(a => a.status === 'scheduled').length)
const draftCount = computed(() => ads.value.filter(a => a.status === 'draft').length)
const unpaidCount = computed(() => ads.value.filter(a => a.status === 'unpaid').length)
const totalPaidSpend = computed(() => ads.value.reduce((s, a) => s + (a.paidAt ? Number(a.charge || 0) : 0), 0))
const adsWithoutProductCount = computed(() => ads.value.filter(a => !a.productId).length)

// Formatting helpers (preserved from hotbando-partner-premium.html)
const nf = new Intl.NumberFormat('en-US')
const fmt = (n) => nf.format(Math.round(n || 0))
const compact = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n || 0))
const money = (n) => new Intl.NumberFormat('en-TZ', { style: 'currency', currency: 'TZS', maximumFractionDigits: 0 }).format(n || 0)
const moneyC = (n) => n >= 1e6 ? 'TSh ' + compact(n) : money(n)
const pctS = (x, d = 1) => (Number(x || 0) * 100).toFixed(d) + '%'
const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

function isValidUrl(url) {
  if (!url) return true
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function toLocal(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function hoursBetween(a, b) {
  const x = +new Date(a)
  const y = +new Date(b)
  if (!x || !y || y <= x) return 0
  return Math.ceil((y - x) / HOUR)
}

function daysLeftText(endIso) {
  if (!endIso) return '—'
  const ms = new Date(endIso) - Date.now()
  if (ms <= 0) return 'Ended'
  const d = Math.floor(ms / 864e5)
  const h = Math.floor((ms % 864e5) / HOUR)
  if (d >= 1) return `${d}d ${h}h left`
  return h >= 1 ? `${h}h left` : '< 1h left'
}

function statusInfo(status) {
  const map = {
    pending: { cls: 'b-unpaid', label: 'Pending approval' },
    approved: { cls: 'b-live', label: 'Approved' },
    rejected: { cls: 'b-rejected', label: 'Rejected' },
    info: { cls: 'b-scheduled', label: 'More information required' }
  }
  return map[status] || map.pending
}

function adBadgeClass(status) {
  const map = { live: 'b-live', scheduled: 'b-scheduled', draft: 'b-draft', unpaid: 'b-unpaid', ended: 'b-ended' }
  return map[status] || 'b-draft'
}

function adStatusLabel(status) {
  const map = { live: 'Live', scheduled: 'Scheduled', draft: 'Draft', unpaid: 'Unpaid', ended: 'Ended' }
  return map[status] || 'Draft'
}

function showToast(msg) {
  toastText.value = msg
  toastVisible.value = true
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastVisible.value = false }, 2800)
}

function askConfirm(title, msg, ok = 'Confirm') {
  return new Promise((resolve) => {
    confirmResolver = resolve
    confirmState.value = { title, msg, ok }
  })
}

function resolveConfirm(v) {
  const res = confirmResolver
  confirmResolver = null
  confirmState.value = null
  if (res) res(v)
}

// Navigation
function setNav(nav) {
  currentNav.value = nav
  sideOpen.value = false
  if (nav === 'dashboard') void loadAnalytics()
}

function switchAuthView(target) {
  viewMode.value = target
  regServerError.value = ''
  loginError.value = ''
}

// Login Form (Partner Sign In)
const loginForm = reactive({ identifier: '', password: '' })
const loginBusy = ref(false)
const loginError = ref('')

async function submitPartnerLogin() {
  loginError.value = ''
  loginBusy.value = true
  try {
    await apiPost('/partner-workspace/login', {
      identifier: loginForm.identifier.trim(),
      password: loginForm.password
    })
    await loadWorkspaceState({ preferWorkspace: true })
    showToast('Welcome back')
  } catch (e) {
    loginError.value = e.response?.data?.message || 'Sign in failed. Check your credentials.'
  } finally {
    loginBusy.value = false
  }
}

// Onboarding / Application Form
const regStep = ref(1)
const regBusy = ref(false)
const regServerError = ref('')
const regForm = reactive({
  name: '',
  type: 'advertiser',
  category: 'retail',
  contact: '',
  phone: '',
  email: '',
  password: '',
  city: '',
  website: '',
  note: ''
})
const regErr = reactive({
  name: false,
  contact: false,
  phone: false,
  email: false,
  password: false,
  website: false
})

function prefillFromUserOrPartner() {
  if (partner.value) {
    regForm.name = partner.value.name || ''
    regForm.type = partner.value.type || 'advertiser'
    regForm.category = partner.value.category || 'retail'
    regForm.contact = partner.value.contact || ''
    regForm.phone = partner.value.phone || ''
    regForm.email = partner.value.email || ''
    regForm.city = partner.value.city || ''
    regForm.website = partner.value.website || ''
    regForm.note = partner.value.note || ''
  } else if (user.value) {
    regForm.contact = regForm.contact || user.value.name || ''
    regForm.phone = regForm.phone || user.value.phone_number || ''
    regForm.email = regForm.email || user.value.email || ''
    regForm.city = regForm.city || user.value.location || ''
  }
}

function validateRegStep(n) {
  if (n === 1) {
    regErr.name = !regForm.name.trim()
    return !regErr.name
  }
  if (n === 2) {
    regErr.contact = !regForm.contact.trim()
    regErr.phone = regForm.phone.trim().length < 7
    regErr.email = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regForm.email.trim())
    regErr.password = !authenticated.value && regForm.password.length < 6
    return !regErr.contact && !regErr.phone && !regErr.email && !regErr.password
  }
  if (n === 3) {
    const url = regForm.website.trim()
    regErr.website = !!url && !isValidUrl(url)
    return !regErr.website
  }
  return true
}

function handleRegPrimary() {
  if (!validateRegStep(regStep.value)) return
  if (regStep.value < 3) {
    regStep.value++
  } else {
    void submitPartnership()
  }
}

async function submitPartnership() {
  if (!validateRegStep(3)) return
  regServerError.value = ''
  regBusy.value = true
  try {
    const res = await apiPost('/partner-workspace/register-or-apply', { ...regForm })
    loaderDone.value = false
    loaderText.value = 'Setting up your partner workspace…'
    loaderOpen.value = true
    await loadWorkspaceState({ preferWorkspace: true })
    setTimeout(() => {
      loaderText.value = 'Workspace ready'
      loaderDone.value = true
      setTimeout(() => {
        loaderOpen.value = false
        loaderDone.value = false
        viewMode.value = 'workspace'
        setNav('dashboard')
        showToast(res.message || 'Welcome aboard')
      }, 600)
    }, 600)
  } catch (e) {
    regServerError.value = e.response?.data?.message || 'Failed to submit application.'
  } finally {
    regBusy.value = false
  }
}

function openEditApplication() {
  prefillFromUserOrPartner()
  regStep.value = 1
  viewMode.value = 'onboard'
}

// Dashboard Analytics & Chart
const dashRange = ref(localStorage.getItem('hb_dash_range_v1') || '7d')
const dashMetric = ref('v')
const dashSort = ref('rev')
const RANGES = [['today', 'Today'], ['7d', '7D'], ['30d', '30D'], ['all', '90D']]
const METRICS = {
  v: { label: 'Views', type: 'n' },
  c: { label: 'Clicks', type: 'n' },
  p: { label: 'Purchases', type: 'n' },
  rev: { label: 'Revenue', type: 'm' }
}
const IC = {
  v: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
  c: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 2.5l8 4.5-3.5 1-1 3.5z"/></svg>',
  p: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 5h10l-1 8H4L3 5z"/><path d="M6 5V4a2 2 0 014 0v1"/></svg>',
  rev: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="8" r="6"/><path d="M8 4.5v7M10 6.2c-.4-.5-1.1-.8-2-.8-1.1 0-2 .5-2 1.4 0 2 4 1 4 3 0 .9-.9 1.4-2 1.4-.9 0-1.6-.3-2-.9"/></svg>'
}

const dashCur = computed(() => analytics.value?.cur || [])
const dashPrev = computed(() => analytics.value?.prev || null)
const dashTotals = computed(() => analytics.value?.totals || { v: 0, c: 0, p: 0, rev: 0, spend: 0 })
const dashPrevTotals = computed(() => analytics.value?.prevTotals || null)
const dashCtr = computed(() => dashTotals.value.v ? dashTotals.value.c / dashTotals.value.v : 0)
const dashCvr = computed(() => dashTotals.value.c ? dashTotals.value.p / dashTotals.value.c : 0)
const dashRoas = computed(() => dashTotals.value.spend ? dashTotals.value.rev / dashTotals.value.spend : 0)

const sortedCampaignRows = computed(() => {
  const list = [...(analytics.value?.campaigns || [])]
  return list.sort((a, b) => Number(b[dashSort.value] || 0) - Number(a[dashSort.value] || 0))
})

function deltaInfo(c, p) {
  if (p === null || p === undefined) return { cls: 'neutral', text: 'All' }
  if (!p && !c) return { cls: 'neutral', text: '—' }
  if (!p) return { cls: 'up', text: 'New' }
  const d = ((c - p) / p) * 100
  return { cls: d >= 0 ? 'up' : 'down', text: `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(d >= 10 ? 0 : 1)}%` }
}

function sparkSvg(vals) {
  const w = 64, h = 22, n = vals.length
  const mx = Math.max(...vals, 1), mn = Math.min(...vals, 0)
  if (n < 2) return `<svg viewBox="0 0 ${w} ${h}"><path d="M0 ${h - 2}H${w}" stroke="var(--line-2)" stroke-width="1.5" fill="none"/></svg>`
  const pts = vals.map((v, i) => [i / (n - 1) * (w - 2) + 1, h - 3 - (v - mn) / ((mx - mn) || 1) * (h - 6)])
  return `<svg viewBox="0 0 ${w} ${h}"><path d="${pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('')}" fill="none" stroke="var(--orange)" stroke-width="1.6" stroke-linecap="round"/></svg>`
}

function funnelWidth(x) {
  const fv = dashTotals.value.v
  return fv ? Math.max((x / fv) * 100, x ? 2 : 0) : 0
}

function formatBucketLabel(t) {
  const d = new Date(t)
  return analytics.value?.bucketType === 'hour'
    ? String(d.getHours()).padStart(2, '0') + ':00'
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const chartWrapEl = ref(null)
const chartMeta = { W: 640, H: 210, PL: 46, PR: 12, PT: 14, PB: 26, iw: 640 - 46 - 12, ih: 210 - 14 - 26 }
const chartHover = reactive({ visible: false, px: 0, py: 0, tipLeft: 60, dateLabel: '', valueLabel: '' })

const chartGeom = computed(() => {
  const cur = dashCur.value
  const prevB = dashPrev.value
  const M = dashMetric.value
  const { W, H, PL, PT, iw, ih } = chartMeta
  const n = cur.length || 1
  const vals = cur.length ? cur.map(b => Number(b[M] || 0)) : [0]
  const pv = prevB ? prevB.map(b => Number(b[M] || 0)) : null
  const max = Math.max(4, ...vals, ...(pv || [0])) * 1.15
  const yAt = (v) => PT + ih * (1 - v / max)
  const xs = vals.map((_, i) => n === 1 ? PL + iw / 2 : PL + i * iw / (n - 1))
  const ys = vals.map(v => yAt(v))

  const gridLines = []
  for (let k = 0; k <= 4; k++) {
    const val = (max / 4) * k
    gridLines.push({ val, y: yAt(val) })
  }

  const xLabels = []
  if (cur.length) {
    const idxs = n <= 7 ? vals.map((_, i) => i) : [0, 1, 2, 3, 4].map(j => Math.round(j * (n - 1) / 4))
    for (const i of idxs) {
      xLabels.push({
        idx: i,
        x: xs[i],
        anchor: i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle',
        text: formatBucketLabel(cur[i].t)
      })
    }
  }

  const pathOf = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${yAt(v).toFixed(1)}`).join(' ')
  const curPath = cur.length ? pathOf(vals) : ''
  const areaPath = cur.length > 1 ? `${curPath} L${xs[n - 1]},${PT + ih} L${xs[0]},${PT + ih} Z` : ''
  const prevPath = pv && pv.length === vals.length ? pathOf(pv) : ''

  return { gridLines, xLabels, curPath, areaPath, prevPath, xs, ys, vals }
})

function onChartPointerMove(ev) {
  const wrap = chartWrapEl.value
  const cur = dashCur.value
  if (!wrap || !cur.length) return
  const rect = wrap.getBoundingClientRect()
  const { W, PL, PR } = chartMeta
  const x = (ev.clientX - rect.left) / rect.width * W
  const n = cur.length
  let i = n === 1 ? 0 : Math.round((x - PL) / (W - PL - PR) * (n - 1))
  i = Math.max(0, Math.min(n - 1, i))
  const v = Number(cur[i][dashMetric.value] || 0)
  const px = chartGeom.value.xs[i]
  const py = chartGeom.value.ys[i]
  chartHover.px = px
  chartHover.py = py
  chartHover.dateLabel = formatBucketLabel(cur[i].t)
  chartHover.valueLabel = METRICS[dashMetric.value].type === 'm' ? moneyC(v) : fmt(v)
  chartHover.tipLeft = Math.max(60, Math.min(rect.width - 60, px / W * rect.width))
  chartHover.visible = true
}

function changeDashRange(r) {
  dashRange.value = r
  try { localStorage.setItem('hb_dash_range_v1', r) } catch {}
  void loadAnalytics()
}

// Ads List & Ad Creator Modal
const adFilter = ref('all')
const filteredAds = computed(() => (adFilter.value === 'all' ? ads.value : ads.value.filter(a => a.status === adFilter.value)))

const modalAdOpen = ref(false)
const adStep = ref(1)
const adProdMode = ref('none')
const prodPickSearch = ref('')
const adDurationPreset = ref(24)
const adSaving = ref(false)
const adUploadPct = ref(0)
const viewingAd = ref(null)

const adForm = reactive({
  id: '',
  title: '',
  body: '',
  status: 'draft',
  productId: null,
  start: '',
  end: '',
  ctas: [{ label: 'Learn more', url: '' }],
  mediaFile: null,
  mediaName: '',
  previewUrl: '',
  previewIsImage: false,
  clearMedia: false
})
const adErr = reactive({ title: false, body: false })
const newInlineProd = reactive({ name: '', category: '', price: '', stock: '', desc: '' })

const filteredPickProducts = computed(() => {
  const q = prodPickSearch.value.trim().toLowerCase()
  return products.value.filter(p => !q || `${p.name} ${p.sku || ''} ${p.category || ''}`.toLowerCase().includes(q))
})

const adScheduleHours = computed(() => hoursBetween(adForm.start, adForm.end))

const previewLinkedProduct = computed(() => {
  if (adProdMode.value === 'link' && adForm.productId) {
    return products.value.find(p => p.id === adForm.productId) || null
  }
  if (adProdMode.value === 'new' && newInlineProd.name.trim()) {
    return { name: newInlineProd.name.trim(), price: Number(newInlineProd.price) || 0 }
  }
  return null
})

const previewCtas = computed(() => adForm.ctas.filter(c => c.label.trim()))

function applyDurationPreset(hours) {
  adDurationPreset.value = hours
  const start = new Date()
  start.setMinutes(0, 0, 0)
  if (start < new Date()) start.setHours(start.getHours() + 1)
  adForm.start = toLocal(start)
  adForm.end = toLocal(new Date(start.getTime() + hours * HOUR))
}

function setAdProdMode(mode) {
  adProdMode.value = mode
  if (mode === 'none') adForm.productId = null
}

function openAd(id = null) {
  adForm.id = ''
  adForm.title = ''
  adForm.body = ''
  adForm.status = 'draft'
  adForm.productId = null
  adForm.ctas = [{ label: 'Learn more', url: '' }]
  adForm.mediaFile = null
  adForm.mediaName = ''
  adForm.previewUrl = ''
  adForm.previewIsImage = false
  adForm.clearMedia = false
  adErr.title = false
  adErr.body = false
  adUploadPct.value = 0
  newInlineProd.name = ''
  newInlineProd.category = ''
  newInlineProd.price = ''
  newInlineProd.stock = ''
  newInlineProd.desc = ''
  setAdProdMode('none')
  applyDurationPreset(24)

  if (id) {
    const ad = ads.value.find(a => a.id === id)
    if (!ad) return
    adForm.id = ad.id
    adForm.title = ad.title || ''
    adForm.body = ad.body || ''
    adForm.status = ad.status || 'draft'
    adForm.ctas = ad.ctas?.length ? ad.ctas.map(c => ({ ...c })) : [{ label: 'Learn more', url: '' }]
    if (ad.start) adForm.start = toLocal(new Date(ad.start))
    if (ad.end) adForm.end = toLocal(new Date(ad.end))
    adDurationPreset.value = ad.hours || 0
    if (ad.video_url || ad.image_url) {
      adForm.previewUrl = ad.video_url || ad.image_url
      adForm.previewIsImage = !!ad.image_url && !ad.video_url
      adForm.mediaName = 'Attached media'
    }
    if (ad.productId) {
      setAdProdMode('link')
      adForm.productId = ad.productId
    }
  }
  adStep.value = 1
  modalAdOpen.value = true
}

function onAdMediaSelect(evt) {
  const f = evt.target?.files?.[0]
  if (!f) return
  if (adForm.previewUrl && adForm.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(adForm.previewUrl)
  }
  adForm.mediaFile = f
  adForm.mediaName = f.name
  adForm.previewUrl = URL.createObjectURL(f)
  adForm.previewIsImage = f.type.startsWith('image/')
  adForm.clearMedia = false
}

function clearAdMedia() {
  if (adForm.previewUrl && adForm.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(adForm.previewUrl)
  }
  adForm.mediaFile = null
  adForm.mediaName = ''
  adForm.previewUrl = ''
  adForm.previewIsImage = false
  adForm.clearMedia = true
}

async function saveAd(intent) {
  adErr.title = !adForm.title.trim()
  adErr.body = !adForm.body.trim()
  if (adErr.title || adErr.body) {
    adStep.value = 1
    return
  }

  for (const c of adForm.ctas) {
    if (c.url.trim() && !isValidUrl(c.url.trim())) {
      adStep.value = 1
      showToast('CTA URL must start with http:// or https://')
      return
    }
  }

  if (adScheduleHours.value <= 0) {
    adStep.value = 3
    return
  }

  adSaving.value = true
  adUploadPct.value = 0
  try {
    let productId = adForm.productId
    if (adProdMode.value === 'new') {
      if (!newInlineProd.name.trim()) {
        adStep.value = 2
        adSaving.value = false
        showToast('Enter a product name')
        return
      }
      const pRes = await apiPost('/partner-workspace/products', {
        name: newInlineProd.name.trim(),
        category: newInlineProd.category || 'other',
        price: Number(newInlineProd.price) || 0,
        stock: Number(newInlineProd.stock) || 0,
        desc: newInlineProd.desc.trim(),
        status: 'active'
      })
      if (pRes?.product) {
        products.value.unshift(pRes.product)
        productId = pRes.product.id
      }
    } else if (adProdMode.value === 'link' && !productId) {
      adStep.value = 2
      adSaving.value = false
      showToast('Select a product to link')
      return
    }

    const fd = new FormData()
    fd.append('title', adForm.title.trim())
    fd.append('body', adForm.body.trim())
    fd.append('ctas', JSON.stringify(adForm.ctas.filter(c => c.label.trim() || c.url.trim())))
    if (productId) fd.append('productId', String(productId))
    fd.append('start', new Date(adForm.start).toISOString())
    fd.append('end', new Date(adForm.end).toISOString())
    fd.append('intent', intent)
    if (adForm.clearMedia) fd.append('clearMedia', '1')
    if (adForm.mediaFile) fd.append('media', adForm.mediaFile)

    const config = {
      timeout: 120000,
      onUploadProgress: (ev) => {
        if (ev.total) adUploadPct.value = Math.round((ev.loaded / ev.total) * 100)
      }
    }

    const res = adForm.id
      ? await apiPut(`/partner-workspace/ads/${adForm.id}`, fd, config)
      : await apiPost('/partner-workspace/ads', fd, config)

    modalAdOpen.value = false
    await loadWorkspaceState({ preferWorkspace: true, silent: true })
    if (intent === 'unpaid' && res?.ad) {
      openPay(res.ad)
    } else {
      showToast('Draft saved')
    }
  } catch (e) {
    showToast(e.response?.data?.message || 'Failed to save advert')
  } finally {
    adSaving.value = false
  }
}

function openAdView(id) {
  viewingAd.value = ads.value.find(a => a.id === id) || null
}

function editFromView(id) {
  viewingAd.value = null
  openAd(id)
}

function payFromView(ad) {
  viewingAd.value = null
  openPay(ad)
}

async function deleteAd(ad, fromView = false) {
  if (!(await askConfirm('Delete advert?', `Remove "${ad.title}" from your campaigns?`, 'Delete'))) return
  try {
    await apiDelete(`/partner-workspace/ads/${ad.id}`)
    if (fromView) viewingAd.value = null
    ads.value = ads.value.filter(a => a.id !== ad.id)
    showToast('Advert deleted')
    if (currentNav.value === 'dashboard') void loadAnalytics()
  } catch (e) {
    showToast(e.response?.data?.message || 'Failed to delete advert')
  }
}

// Product Modal & CRUD
const defaultProdThumb = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Crect fill='%23efefef' width='48' height='48'/%3E%3Ctext x='24' y='29' font-size='18' text-anchor='middle' fill='%23888'%3E%2B%3C/text%3E%3C/svg%3E"
const modalProdOpen = ref(false)
const prodSaving = ref(false)
const prodForm = reactive({
  id: '',
  name: '',
  price: '',
  stock: '',
  category: '',
  status: 'active',
  sku: '',
  link: '',
  desc: '',
  imageFile: null,
  imageName: '',
  previewUrl: '',
  clearImage: false
})
const prodErr = reactive({ name: false, price: false })

function openProdModal(id = null) {
  prodForm.id = ''
  prodForm.name = ''
  prodForm.price = ''
  prodForm.stock = ''
  prodForm.category = ''
  prodForm.status = 'active'
  prodForm.sku = ''
  prodForm.link = ''
  prodForm.desc = ''
  prodForm.imageFile = null
  prodForm.imageName = ''
  prodForm.previewUrl = ''
  prodForm.clearImage = false
  prodErr.name = false
  prodErr.price = false

  if (id) {
    const p = products.value.find(x => x.id === id)
    if (!p) return
    prodForm.id = p.id
    prodForm.name = p.name || ''
    prodForm.price = p.price ?? ''
    prodForm.stock = p.stock ?? ''
    prodForm.category = p.category || ''
    prodForm.status = p.status || 'active'
    prodForm.sku = p.sku || ''
    prodForm.link = p.link || ''
    prodForm.desc = p.desc || ''
    if (p.image) {
      prodForm.previewUrl = p.image
      prodForm.imageName = 'Current image'
    }
  }
  modalProdOpen.value = true
}

function onProdImageSelect(evt) {
  const f = evt.target?.files?.[0]
  if (!f) return
  if (prodForm.previewUrl && prodForm.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(prodForm.previewUrl)
  }
  prodForm.imageFile = f
  prodForm.imageName = f.name
  prodForm.previewUrl = URL.createObjectURL(f)
  prodForm.clearImage = false
}

function clearProdImage() {
  if (prodForm.previewUrl && prodForm.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(prodForm.previewUrl)
  }
  prodForm.imageFile = null
  prodForm.imageName = ''
  prodForm.previewUrl = ''
  prodForm.clearImage = true
}

async function saveProduct() {
  prodErr.name = !prodForm.name.trim()
  prodErr.price = prodForm.price === '' || Number(prodForm.price) < 0
  if (prodErr.name || prodErr.price) return
  if (prodForm.link.trim() && !isValidUrl(prodForm.link.trim())) {
    showToast('Product link must start with http:// or https://')
    return
  }

  prodSaving.value = true
  try {
    const fd = new FormData()
    fd.append('name', prodForm.name.trim())
    fd.append('price', String(Number(prodForm.price) || 0))
    fd.append('stock', String(Number(prodForm.stock) || 0))
    fd.append('category', prodForm.category || 'other')
    fd.append('status', prodForm.status || 'active')
    fd.append('sku', prodForm.sku.trim())
    fd.append('link', prodForm.link.trim())
    fd.append('desc', prodForm.desc.trim())
    if (prodForm.clearImage) fd.append('clearImage', '1')
    if (prodForm.imageFile) fd.append('image', prodForm.imageFile)

    if (prodForm.id) {
      await apiPut(`/partner-workspace/products/${prodForm.id}`, fd, { timeout: 60000 })
    } else {
      await apiPost('/partner-workspace/products', fd, { timeout: 60000 })
    }
    modalProdOpen.value = false
    await loadWorkspaceState({ preferWorkspace: true, silent: true })
    showToast('Product saved')
  } catch (e) {
    showToast(e.response?.data?.message || 'Failed to save product')
  } finally {
    prodSaving.value = false
  }
}

async function deleteProduct(p) {
  if (!(await askConfirm('Delete product?', `Remove "${p.name}"?`, 'Delete'))) return
  try {
    await apiDelete(`/partner-workspace/products/${p.id}`)
    products.value = products.value.filter(x => x.id !== p.id)
    showToast('Product deleted')
  } catch (e) {
    showToast(e.response?.data?.message || 'Failed to delete product')
  }
}

// Payment Modal (ClickPesa + Wallet)
const modalPayOpen = ref(false)
const pendingPayAd = ref(null)
const payMethod = ref('mpesa')
const payPhone = ref('')
const payErrPhone = ref(false)
const payErrorMsg = ref('')
const payBusy = ref(false)

function openPay(ad) {
  pendingPayAd.value = ad
  payErrorMsg.value = ''
  payErrPhone.value = false
  payPhone.value = partner.value?.phone || user.value?.phone_number || ''
  payMethod.value = 'mpesa'
  modalPayOpen.value = true
}

function stopPaymentPoll() {
  if (paymentPollTimer) {
    clearInterval(paymentPollTimer)
    paymentPollTimer = null
  }
}

async function confirmPayment() {
  payErrorMsg.value = ''
  if (payMethod.value !== 'wallet') {
    const clean = payPhone.value.trim().replace(/[\s\-()]/g, '')
    payErrPhone.value = clean.length < 9
    if (payErrPhone.value) return
  }

  const ad = pendingPayAd.value
  if (!ad) return
  payBusy.value = true
  try {
    const res = await apiPost(`/partner-workspace/ads/${ad.id}/pay`, {
      method: payMethod.value,
      phone: payPhone.value.trim()
    })
    if (res.paid) {
      modalPayOpen.value = false
      loaderDone.value = false
      loaderText.value = 'Payment confirmed!'
      loaderOpen.value = true
      await loadWorkspaceState({ preferWorkspace: true, silent: true })
      loaderDone.value = true
      setTimeout(() => {
        loaderOpen.value = false
        loaderDone.value = false
        showToast(res.message || 'Advert published')
      }, 650)
      return
    }

    // Mobile Money USSD Push initiated — poll real ClickPesa status
    const orderRef = res.orderReference
    modalPayOpen.value = false
    loaderDone.value = false
    loaderText.value = 'Check your phone and enter PIN to confirm payment…'
    loaderOpen.value = true

    let attempts = 0
    stopPaymentPoll()
    paymentPollTimer = setInterval(async () => {
      attempts++
      try {
        const st = await apiGet(`/partner-workspace/payments/${encodeURIComponent(orderRef)}/status`)
        if (st.paid) {
          stopPaymentPoll()
          loaderText.value = 'Payment confirmed'
          loaderDone.value = true
          await loadWorkspaceState({ preferWorkspace: true, silent: true })
          setTimeout(() => {
            loaderOpen.value = false
            loaderDone.value = false
            showToast(st.message || 'Payment confirmed')
          }, 650)
        } else if (st.status === 'FAILED' || st.status === 'CANCELLED' || st.status === 'CANCELED') {
          stopPaymentPoll()
          loaderOpen.value = false
          loaderDone.value = false
          showToast(st.message || 'Payment was not completed')
        } else if (attempts >= 24) {
          stopPaymentPoll()
          loaderOpen.value = false
          loaderDone.value = false
          await loadWorkspaceState({ preferWorkspace: true, silent: true })
          showToast('Payment still pending — refresh once confirmed on your phone')
        }
      } catch {
        if (attempts >= 24) {
          stopPaymentPoll()
          loaderOpen.value = false
          loaderDone.value = false
        }
      }
    }, 3000)
  } catch (e) {
    payErrorMsg.value = e.response?.data?.message || 'Payment initiation failed.'
  } finally {
    payBusy.value = false
  }
}

async function handleSignOut() {
  if (!(await askConfirm('Sign out?', 'Sign out of your HotBando Partner session on this browser?', 'Sign out'))) return
  try { await apiPost('/logout', {}) } catch {}
  try { await apiPost('/hotspot/logout', {}) } catch {}
  authenticated.value = false
  user.value = null
  partner.value = null
  ads.value = []
  products.value = []
  viewMode.value = 'login'
}

// State Loading
async function loadAnalytics() {
  try {
    const res = await apiGet(`/partner-workspace/analytics?range=${encodeURIComponent(dashRange.value)}`)
    if (res?.success) analytics.value = res
  } catch {}
}

async function loadWorkspaceState({ preferWorkspace = false, silent = false } = {}) {
  if (!silent) bootLoading.value = true
  try {
    const res = await apiGet('/partner-workspace/state')
    authenticated.value = !!res.authenticated
    user.value = res.user || null
    partner.value = res.partner || null
    walletBalance.value = Number(res.walletBalance || 0)
    ads.value = Array.isArray(res.ads) ? res.ads : []
    products.value = Array.isArray(res.products) ? res.products : []
    prefillFromUserOrPartner()

    if (!authenticated.value) {
      viewMode.value = route.name === 'partner-signup' || route.query.onboard === '1' ? 'onboard' : 'login'
    } else if (route.query.onboard === '1' && !preferWorkspace && !partner.value) {
      viewMode.value = 'onboard'
    } else if (!partner.value && user.value?.role === 'customer') {
      viewMode.value = 'onboard'
    } else if (!partner.value && route.name === 'partner-signup') {
      viewMode.value = 'onboard'
    } else {
      if (!partner.value && user.value) {
        // Pre-existing sponsor/bank/admin without partner_profiles still sees onboarding or workspace if ads exist
        viewMode.value = ads.value.length || products.value.length || preferWorkspace ? 'workspace' : 'onboard'
      } else {
        viewMode.value = 'workspace'
      }
      if (viewMode.value === 'workspace') {
        void loadAnalytics()
      }
    }
  } catch (e) {
    showToast('Could not load partner workspace')
  } finally {
    if (!silent) bootLoading.value = false
  }
}

function handleEscKey(e) {
  if (e.key === 'Escape') {
    modalAdOpen.value = false
    modalProdOpen.value = false
    modalPayOpen.value = false
    viewingAd.value = null
    sideOpen.value = false
    if (confirmState.value) resolveConfirm(false)
  }
}

watch(() => route.fullPath, () => {
  if (route.name === 'partner-login' && !authenticated.value) viewMode.value = 'login'
  else if ((route.name === 'partner-signup' || route.query.onboard === '1') && !partner.value) viewMode.value = 'onboard'
})

onMounted(() => {
  document.addEventListener('keydown', handleEscKey)
  void loadWorkspaceState()
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleEscKey)
  stopPaymentPoll()
  clearTimeout(toastTimer)
})
</script>

<style scoped>
/* ══════════════════════════════════════════════════════════════
   HOTBANDO PARTNER — DESIGN SYSTEM TOKENS (matched to reference)
   ══════════════════════════════════════════════════════════════ */
.hb-partner-root,
.hb-partner-root[data-partner-theme="light"] {
  --orange: #FF6A00;
  --orange-h: #E65C00;
  --orange-p: #CC5200;
  --orange-soft: rgba(255, 106, 0, 0.09);
  --orange-border: rgba(255, 106, 0, 0.24);
  --orange-ring: rgba(255, 106, 0, 0.22);

  --canvas: #F6F6F4;
  --surface: #FFFFFF;
  --surface-2: #FBFBFA;
  --surface-3: #F1F1EE;

  --ink: #0C0C0E;
  --ink-2: #2E2E33;
  --muted: #66666E;
  --muted-2: #8E8E98;

  --line: #E7E7E2;
  --line-2: #D5D5CE;

  --sidebar: #0A0A0B;
  --sidebar-border: rgba(255, 255, 255, 0.07);
  --sidebar-text: rgba(255, 255, 255, 0.66);
  --sidebar-text-h: #FFFFFF;
  --sidebar-active: rgba(255, 106, 0, 0.14);

  --glass: rgba(255, 255, 255, 0.82);

  --ok: #137333;
  --ok-soft: #E6F4EA;
  --ok-border: rgba(19, 115, 51, 0.2);

  --warn: #B06000;
  --warn-soft: #FEF7E0;
  --warn-border: rgba(176, 96, 0, 0.2);

  --info: #1967D2;
  --info-soft: #E8F0FE;
  --info-border: rgba(25, 103, 210, 0.2);

  --danger: #C5221F;
  --danger-soft: #FCE8E6;
  --danger-border: rgba(197, 34, 31, 0.2);

  --shadow-xs: 0 1px 2px rgba(12, 12, 14, 0.04);
  --shadow-sm: 0 2px 8px rgba(12, 12, 14, 0.05), 0 1px 2px rgba(12, 12, 14, 0.03);
  --shadow-lg: 0 24px 64px rgba(12, 12, 14, 0.18), 0 4px 16px rgba(12, 12, 14, 0.06);

  --r-sm: 6px;
  --r: 8px;
  --r-md: 10px;
  --r-lg: 12px;
  --r-xl: 16px;

  --font: "Inter", "Poppins", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --header-h: 56px;
  --side-w: 240px;
  --ease: cubic-bezier(0.2, 0.8, 0.2, 1);

  font-family: var(--font);
  font-size: 14px;
  line-height: 1.45;
  color: var(--ink);
  background: var(--canvas);
  min-height: 100dvh;
  -webkit-font-smoothing: antialiased;
}

.hb-partner-root[data-partner-theme="dark"] {
  --canvas: #09090B;
  --surface: #121215;
  --surface-2: #17171B;
  --surface-3: #1E1E24;

  --ink: #F4F4F6;
  --ink-2: #D4D4DA;
  --muted: #9898A3;
  --muted-2: #6E6E78;

  --line: #23232A;
  --line-2: #32323C;

  --sidebar: #060607;
  --glass: rgba(18, 18, 21, 0.84);

  --ok: #5BB974;
  --ok-soft: rgba(91, 185, 116, 0.12);
  --ok-border: rgba(91, 185, 116, 0.25);

  --warn: #F29900;
  --warn-soft: rgba(242, 153, 0, 0.12);
  --warn-border: rgba(242, 153, 0, 0.25);

  --info: #669DF6;
  --info-soft: rgba(102, 157, 246, 0.12);
  --info-border: rgba(102, 157, 246, 0.25);

  --danger: #F28B82;
  --danger-soft: rgba(242, 139, 130, 0.12);
  --danger-border: rgba(242, 139, 130, 0.25);

  --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.4);
  --shadow-sm: 0 4px 12px rgba(0, 0, 0, 0.35);
  --shadow-lg: 0 24px 64px rgba(0, 0, 0, 0.65), 0 4px 16px rgba(0, 0, 0, 0.4);
}

.hb-partner-root *, .hb-partner-root *::before, .hb-partner-root *::after { box-sizing: border-box; }
.hb-partner-root button, .hb-partner-root input, .hb-partner-root select, .hb-partner-root textarea { font: inherit; color: inherit; }
.hb-partner-root button { cursor: pointer; border: none; background: none; }
.hb-partner-root a { color: var(--orange); text-decoration: none; }

@keyframes fadeUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
@keyframes popIn { from { opacity: 0; transform: scale(0.97) translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
@keyframes growX { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes spinArch { 0% { stroke-dashoffset: 120; transform: rotate(0deg); } 50% { stroke-dashoffset: 40; } 100% { stroke-dashoffset: 120; transform: rotate(360deg); } }
@keyframes okRing { to { stroke-dashoffset: 0; } }
@keyframes okCheck { to { stroke-dashoffset: 0; } }

.shell { display: grid; grid-template-columns: 1fr; min-height: 100dvh; }
@media (min-width: 900px) {
  .shell.has-side { grid-template-columns: var(--side-w) 1fr; }
}

.sidebar {
  display: none;
  flex-direction: column;
  background: var(--sidebar);
  color: var(--sidebar-text);
  padding: 16px 12px;
  gap: 4px;
  border-right: 1px solid var(--sidebar-border);
  z-index: 40;
}
.shell.has-side .sidebar { display: flex; }
@media (min-width: 900px) {
  .shell.has-side .sidebar { position: sticky; top: 0; height: 100dvh; align-self: start; }
}
@media (max-width: 899px) {
  .shell.has-side .sidebar {
    display: none;
    position: fixed;
    inset: 0 auto 0 0;
    width: min(var(--side-w), 84vw);
    box-shadow: var(--shadow-lg);
  }
  .shell.has-side.side-open .sidebar { display: flex; animation: fadeIn 0.16s ease; }
  .side-scrim {
    display: none; position: fixed; inset: 0; z-index: 35;
    background: rgba(0, 0, 0, 0.55); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
  }
  .shell.side-open .side-scrim { display: block; animation: fadeIn 0.16s ease; }
}

.side-brand {
  display: flex; align-items: center; gap: 10px;
  padding: 4px 10px 16px;
  border-bottom: 1px solid var(--sidebar-border);
  margin-bottom: 8px;
}
.side-mark {
  width: 28px; height: 28px; border-radius: 7px;
  background: var(--orange); color: #fff;
  display: grid; place-items: center;
  font-size: 10px; font-weight: 800; letter-spacing: 0.02em;
}
.side-brand strong { color: #fff; font-size: 14px; font-weight: 700; letter-spacing: -0.02em; }
.side-brand strong span { color: var(--orange); }

.nav-group-label {
  font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase;
  color: rgba(255, 255, 255, 0.32);
  padding: 10px 10px 4px;
}
.nav-btn {
  position: relative;
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 9px 10px; border-radius: var(--r);
  font-size: 13px; font-weight: 500; color: var(--sidebar-text);
  text-align: left; transition: background 0.14s, color 0.14s;
}
.nav-btn:hover { background: rgba(255, 255, 255, 0.06); color: var(--sidebar-text-h); }
.nav-btn.active { background: var(--sidebar-active); color: #FFFFFF; font-weight: 600; }
.nav-btn.active svg { color: var(--orange); opacity: 1; }
.nav-btn.active::before {
  content: ""; position: absolute; left: -12px; top: 8px; bottom: 8px;
  width: 3px; border-radius: 0 3px 3px 0; background: var(--orange);
}
.nav-btn svg { width: 16px; height: 16px; flex-shrink: 0; opacity: 0.85; }
.nav-count {
  margin-left: auto; font-size: 11px; font-weight: 600;
  padding: 1px 6px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.72);
  font-variant-numeric: tabular-nums;
}

.side-foot {
  margin-top: auto; padding-top: 12px;
  border-top: 1px solid var(--sidebar-border);
  display: grid; gap: 4px;
}
.side-user {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: var(--r-md);
  background: rgba(255, 255, 255, 0.04); border: 1px solid var(--sidebar-border);
  margin-bottom: 6px;
}
.su-av {
  width: 30px; height: 30px; border-radius: 50%; flex: none;
  display: grid; place-items: center; font-size: 12px; font-weight: 700;
  color: #fff; background: var(--orange);
}
.side-user strong {
  display: block; color: #fff; font-size: 12.5px; font-weight: 600;
  max-width: 145px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.side-user span { font-size: 11px; color: rgba(255, 255, 255, 0.45); display: flex; align-items: center; gap: 5px; }

.col { display: flex; flex-direction: column; min-width: 0; min-height: 100dvh; }
.topbar {
  height: var(--header-h);
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 0 16px;
  background: var(--glass);
  backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line);
  position: sticky; top: 0; z-index: 20;
}
@media (min-width: 640px) { .topbar { padding: 0 28px; } }
.onboard-mode .topbar { justify-content: center; background: transparent; border-bottom: none; }
.onboard-mode .page-title { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }

.top-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.page-title { font-size: 15px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.top-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.chip {
  max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 11.5px; font-weight: 600; padding: 4px 10px; border-radius: 999px;
  background: var(--orange-soft); color: var(--orange); border: 1px solid var(--orange-border);
}
.icon-btn { width: 34px; height: 34px; border-radius: var(--r); display: grid; place-items: center; color: var(--muted); transition: background 0.14s, color 0.14s; }
.icon-btn:hover { background: var(--surface-3); color: var(--ink); }
.icon-btn svg { width: 17px; height: 17px; }
.menu-btn-right { display: grid; }
@media (min-width: 900px) { .menu-btn-right { display: none; } }

.main {
  flex: 1; width: 100%; margin: 0 auto;
  padding: 20px 16px calc(36px + env(safe-area-inset-bottom, 0px));
  max-width: 1240px;
}
@media (min-width: 640px) { .main { padding: 24px 28px 48px; } }
.main[data-view="account"] { max-width: 780px; }

.screen.active { display: block; animation: fadeUp 0.2s var(--ease); }
.onboard-wrap { max-width: 480px; margin: 16px auto 0; }
@media (min-width: 640px) { .onboard-wrap { margin-top: 40px; } }

.card, .panel { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow-xs); }
.card { padding: 24px; }
.panel { padding: 20px; min-width: 0; }
.card-h h1, .card-h h2 { font-size: 18px; font-weight: 700; letter-spacing: -0.025em; }
.card-h p { margin-top: 4px; font-size: 13px; color: var(--muted); }
.panel-h { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.panel-h h2 { font-size: 14px; font-weight: 700; letter-spacing: -0.015em; }
.panel-h p { font-size: 12px; color: var(--muted); margin-top: 2px; }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 36px; padding: 0 14px; border-radius: var(--r);
  font-size: 13px; font-weight: 600; letter-spacing: -0.01em;
  transition: background 0.14s, border-color 0.14s, transform 0.1s, opacity 0.14s;
  white-space: nowrap; user-select: none;
}
.btn:active:not(:disabled) { transform: scale(0.985); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-p { background: var(--orange); color: #fff; }
.btn-p:hover:not(:disabled) { background: var(--orange-h); }
.btn-g { background: var(--surface); border: 1px solid var(--line-2); color: var(--ink-2); }
.btn-g:hover:not(:disabled) { background: var(--surface-3); border-color: var(--muted-2); }
.btn-d { background: var(--danger-soft); color: var(--danger); border: 1px solid var(--danger-border); }
.btn-sm { height: 30px; padding: 0 10px; font-size: 12px; border-radius: var(--r-sm); }
.btn-icon-sm { width: 30px; height: 30px; padding: 0; border-radius: var(--r-sm); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }

.form { display: grid; gap: 14px; }
.row { display: grid; gap: 12px; }
.row.c2 { grid-template-columns: 1fr 1fr; }
@media (max-width: 520px) { .row.c2 { grid-template-columns: 1fr; } }
.field label { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; color: var(--ink-2); margin-bottom: 5px; }
.field label .opt { font-weight: 400; color: var(--muted-2); font-size: 11px; }
.field input, .field select, .field textarea {
  width: 100%; height: 38px; padding: 0 12px;
  border: 1px solid var(--line-2); border-radius: var(--r);
  background: var(--surface); font-size: 13.5px;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.field textarea { height: auto; min-height: 72px; padding: 10px 12px; resize: vertical; line-height: 1.45; }
.field input:focus, .field select:focus, .field textarea:focus { border-color: var(--orange); box-shadow: 0 0 0 3px var(--orange-ring); outline: none; }
.field input.is-invalid { border-color: var(--danger); box-shadow: 0 0 0 3px var(--danger-soft); }
.field-err { font-size: 11.5px; color: var(--danger); margin-top: 4px; display: none; }
.field-err.show { display: block; }
.hint { font-size: 11.5px; color: var(--muted); margin-top: 4px; }

.badge { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
.b-live { background: var(--ok-soft); color: var(--ok); border-color: var(--ok-border); }
.b-live::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: pulseDot 2s infinite; }
.b-scheduled { background: var(--info-soft); color: var(--info); border-color: var(--info-border); }
.b-draft { background: var(--surface-3); color: var(--muted); border-color: var(--line-2); }
.b-unpaid { background: var(--warn-soft); color: var(--warn); border-color: var(--warn-border); }
.b-ended { background: var(--surface-3); color: var(--muted-2); border-color: var(--line); }
.b-rejected { background: var(--danger-soft); color: var(--danger); border-color: var(--danger-border); }

.seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 3px; background: var(--surface-3); border: 1px solid var(--line); border-radius: var(--r); }
.seg button { height: 30px; border-radius: var(--r-sm); font-size: 12px; font-weight: 600; color: var(--muted); }
.seg button.on { background: var(--surface); color: var(--ink); box-shadow: var(--shadow-xs); }

.empty { text-align: center; padding: 48px 20px; border: 1px dashed var(--line-2); border-radius: var(--r-lg); background: var(--surface); display: grid; justify-items: center; gap: 8px; }
.empty-ic { width: 40px; height: 40px; border-radius: 10px; background: var(--orange-soft); color: var(--orange); display: grid; place-items: center; margin-bottom: 4px; }
.empty strong { font-size: 14px; font-weight: 600; }
.empty span { font-size: 12.5px; color: var(--muted); max-width: 320px; }

.steps { display: flex; gap: 6px; margin: 16px 0 8px; }
.step-dot { flex: 1; height: 3px; border-radius: 2px; background: var(--line-2); transition: background 0.2s; }
.step-dot.on { background: var(--orange); }
.step-dot.done { background: rgba(255, 106, 0, 0.45); }
.step-label { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 14px; }

.notice-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 8px 12px; border-radius: var(--r); background: var(--warn-soft); border: 1px solid var(--warn-border); color: var(--warn); font-size: 12px; font-weight: 500; }

.dash { display: grid; gap: 16px; }
.dh { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; }
.dh h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.03em; }
.dh p { font-size: 13px; color: var(--muted); margin-top: 2px; display: flex; align-items: center; gap: 6px; }
.live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ok); animation: pulseDot 2s infinite; }
.dh-r { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rng { display: inline-flex; padding: 3px; gap: 2px; background: var(--surface-3); border: 1px solid var(--line); border-radius: var(--r); }
.rng button { height: 28px; min-width: 46px; padding: 0 10px; border-radius: var(--r-sm); font-size: 12px; font-weight: 600; color: var(--muted); }
.rng button.on { background: var(--surface); color: var(--ink); box-shadow: var(--shadow-xs); }

.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
@media (max-width: 820px) { .kpis { grid-template-columns: repeat(2, 1fr); gap: 10px; } }
.kpi { display: block; width: 100%; text-align: left; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 16px; box-shadow: var(--shadow-xs); }
.kpi.on { border-color: var(--orange); box-shadow: 0 0 0 3px var(--orange-soft); }
.kpi-h { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; font-weight: 600; }
.kpi-ic { width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center; background: var(--orange-soft); color: var(--orange); flex: none; }
.kpi-n { margin-top: 12px; font-size: clamp(20px, 2.2vw, 26px); font-weight: 700; letter-spacing: -0.035em; line-height: 1.05; font-variant-numeric: tabular-nums; }
.kpi-f { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
.spark svg { display: block; width: 64px; height: 22px; }
.dl { font-size: 11px; font-weight: 600; padding: 2px 6px; border-radius: 4px; font-variant-numeric: tabular-nums; }
.dl.up { background: var(--ok-soft); color: var(--ok); }
.dl.down { background: var(--danger-soft); color: var(--danger); }
.dl.neutral { background: var(--surface-3); color: var(--muted); }

.mks { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
@media (max-width: 820px) { .mks { grid-template-columns: repeat(2, 1fr); gap: 10px; } }
.mk { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 14px 16px; }
.mk-l { font-size: 11.5px; font-weight: 600; color: var(--muted); }
.mk-n { font-size: 19px; font-weight: 700; letter-spacing: -0.03em; margin-top: 4px; font-variant-numeric: tabular-nums; }
.mk-f { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 6px; font-size: 11px; color: var(--muted-2); }

.grid-main { display: grid; gap: 16px; }
@media (min-width: 1024px) { .grid-main { grid-template-columns: 1.65fr 1fr; } }
.legend { display: flex; gap: 14px; font-size: 11.5px; color: var(--muted); }
.legend i { display: inline-block; width: 12px; height: 2px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }

.chart { position: relative; }
.chart svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
.gl { stroke: var(--line); stroke-width: 1; }
.ax { fill: var(--muted-2); font-size: 10.5px; font-variant-numeric: tabular-nums; }
.ln { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.ln.cur { stroke: var(--orange); stroke-width: 2; }
.ln.prev { stroke: var(--line-2); stroke-width: 1.5; stroke-dasharray: 4 3; }
.vl { stroke: var(--line-2); stroke-width: 1; }
.dt { fill: var(--surface); stroke: var(--orange); stroke-width: 2.5; }
.tip { position: absolute; top: 6px; transform: translateX(-50%); pointer-events: none; min-width: 108px; background: #111113; color: #fff; border-radius: 8px; padding: 7px 10px; font-size: 10.5px; line-height: 1.3; box-shadow: var(--shadow-lg); transition: opacity 0.12s; z-index: 3; }
.tip b { display: block; font-size: 13px; margin: 1px 0; font-variant-numeric: tabular-nums; }
.tip span { color: rgba(255, 255, 255, 0.65); display: block; white-space: nowrap; }

.fn { display: grid; gap: 16px; }
.fn-t { display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 600; }
.fn-bar { height: 8px; margin-top: 6px; border-radius: 999px; background: var(--surface-3); overflow: hidden; }
.fn-bar i { display: block; height: 100%; border-radius: 999px; background: var(--orange); transform-origin: left; animation: growX 0.7s var(--ease); }
.fn-s { font-size: 11.5px; color: var(--muted); margin-top: 4px; }

.perf-head, .perf-row { display: grid; grid-template-columns: minmax(0, 2.2fr) repeat(3, minmax(56px, 1fr)); gap: 8px; align-items: center; width: 100%; text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--line); }
@media (min-width: 700px) { .perf-head, .perf-row { grid-template-columns: minmax(0, 2.2fr) repeat(6, minmax(60px, 1fr)); } }
@media (max-width: 699px) { .hide-sm { display: none !important; } }
.perf-head span, .perf-head button { font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted-2); text-align: right; }
.perf-head span { text-align: left; }
.perf-head button.on { color: var(--orange); }
.perf-row:hover { background: var(--surface-2); }
.pr-t { min-width: 0; display: grid; }
.pr-t strong { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-t small { font-size: 11px; color: var(--muted); }
.num { text-align: right; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }

.ins { display: grid; gap: 12px; }
.ins-i { display: flex; gap: 10px; font-size: 12.5px; line-height: 1.45; color: var(--ink-2); }
.ins-i i { flex: none; width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center; font-style: normal; font-size: 11px; font-weight: 800; background: var(--orange-soft); color: var(--orange); }

.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.toolbar h2 { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; }
.filter-pills { display: flex; gap: 6px; flex-wrap: wrap; }
.fp { height: 30px; padding: 0 11px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--muted); background: var(--surface); border: 1px solid var(--line); }
.fp.on { background: var(--ink); color: var(--surface); border-color: var(--ink); }

.stats-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 16px; }
@media (max-width: 720px) { .stats-strip { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 440px) { .stats-strip { grid-template-columns: repeat(2, 1fr); } }
.stat-mini { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md); padding: 12px 14px; }
.stat-mini .n { font-size: 20px; font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.stat-mini .n.ac { color: var(--orange); }
.stat-mini .l { font-size: 11px; color: var(--muted); font-weight: 600; margin-top: 2px; }

.ad-list-card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; }
.ad-row { display: grid; grid-template-columns: 76px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 16px; }
.ad-row + .ad-row { border-top: 1px solid var(--line); }
.ad-thumb { width: 76px; height: 58px; border-radius: var(--r); background: var(--surface-3); border: 1px solid var(--line); overflow: hidden; display: grid; place-items: center; position: relative; flex: none; }
.ad-thumb img, .ad-thumb video { width: 100%; height: 100%; object-fit: cover; display: block; }
.ad-thumb .ph { font-size: 10px; font-weight: 600; color: var(--muted-2); text-align: center; }
.ad-thumb .play { position: absolute; width: 22px; height: 22px; border-radius: 50%; background: rgba(0, 0, 0, 0.65); color: #fff; display: grid; place-items: center; font-size: 9px; }
.ad-main { min-width: 0; }
.ad-title { font-size: 14px; font-weight: 600; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ad-sub { margin-top: 2px; font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ad-meta { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 11.5px; color: var(--muted); }
.ad-meta b { color: var(--ink); font-weight: 600; margin-right: 3px; font-variant-numeric: tabular-nums; }
.ad-side { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
@media (max-width: 640px) {
  .ad-row { grid-template-columns: 64px minmax(0, 1fr); gap: 10px; padding: 12px; }
  .ad-thumb { width: 64px; height: 50px; }
  .ad-side { grid-column: 1 / -1; flex-direction: row; justify-content: space-between; align-items: center; width: 100%; }
}

.prod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.prod-card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.prod-top { display: flex; gap: 12px; align-items: flex-start; }
.prod-img { width: 56px; height: 56px; border-radius: var(--r); object-fit: cover; background: var(--surface-3); border: 1px solid var(--line); flex: none; display: grid; place-items: center; color: var(--muted-2); font-size: 18px; }
.prod-info { flex: 1; min-width: 0; }
.prod-info h3 { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.prod-price { font-size: 13px; font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; margin-top: 2px; }
.prod-meta { font-size: 11.5px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; }
.prod-desc { font-size: 12px; color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.prod-foot { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; gap: 8px; }

.acct { padding: 0; overflow: hidden; }
.acct-hero { display: flex; gap: 16px; align-items: center; padding: 20px 24px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.acct-av { width: 52px; height: 52px; border-radius: 12px; flex: none; display: grid; place-items: center; font-size: 20px; font-weight: 700; color: #fff; background: var(--orange); }
.acct-id { flex: 1; min-width: 200px; }
.acct-id h2 { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
.acct-id p { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
.acct-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.acct-chip { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--surface-3); border: 1px solid var(--line); color: var(--muted); }
.acct-stats { display: grid; grid-template-columns: repeat(3, 1fr); border-bottom: 1px solid var(--line); }
.acct-stat { padding: 14px 16px; text-align: center; }
.acct-stat + .acct-stat { border-left: 1px solid var(--line); }
.acct-stat .n { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.acct-stat .l { font-size: 11px; color: var(--muted); font-weight: 600; margin-top: 2px; }
.acct-sec { padding: 20px 24px; }
.acct-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
@media (max-width: 520px) { .acct-grid { grid-template-columns: 1fr; } }
.acct-item { padding: 12px; border-radius: var(--r); background: var(--surface-2); border: 1px solid var(--line); }
.acct-item.full { grid-column: 1 / -1; }
.acct-label { display: block; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted-2); margin-bottom: 4px; }
.acct-val { font-size: 13px; font-weight: 500; word-break: break-word; }

.bd { position: fixed; inset: 0; z-index: 60; background: rgba(10, 10, 12, 0.55); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); display: none; align-items: center; justify-content: center; padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom)); }
.bd.open { display: flex; animation: fadeIn 0.16s ease; }
.modal { width: min(100%, 520px); max-height: min(92dvh, 780px); background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-xl); box-shadow: var(--shadow-lg); display: flex; flex-direction: column; overflow: hidden; animation: popIn 0.2s var(--ease); }
.modal-wide { width: min(100%, 880px); }
.m-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 18px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
.m-bar h3 { font-size: 15px; font-weight: 700; letter-spacing: -0.015em; }
.m-body { padding: 18px; display: grid; gap: 14px; flex: 1 1 auto; overflow-y: auto; -webkit-overflow-scrolling: touch; min-height: 0; }
.m-foot { padding: 12px 18px calc(12px + env(safe-area-inset-bottom, 0px)); border-top: 1px solid var(--line); background: var(--surface); display: flex; gap: 8px; justify-content: flex-end; flex-shrink: 0; }
@media (max-width: 520px) { .m-foot .btn { flex: 1; } }

.ad-creator-grid { display: grid; gap: 20px; }
@media (min-width: 780px) { .ad-creator-grid { grid-template-columns: 1.25fr 0.95fr; align-items: start; } }
.ad-stepper { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px; }
.ad-step-dot { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 6px; border-radius: var(--r); border: 1px solid var(--line); background: var(--surface-2); color: var(--muted); font-size: 12px; font-weight: 600; }
.ad-step-dot span { width: 18px; height: 18px; border-radius: 999px; display: grid; place-items: center; background: var(--surface); border: 1px solid var(--line-2); font-size: 10.5px; }
.ad-step-dot.on { color: var(--orange); border-color: var(--orange-border); background: var(--orange-soft); }
.ad-step-dot.on span { background: var(--orange); color: #fff; border-color: var(--orange); }
.ad-step-dot.done span { background: var(--ok); color: #fff; border-color: var(--ok); }
.ad-step { display: grid; gap: 12px; }

.preview-shell { position: sticky; top: 0; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 14px; }
.preview-label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted-2); margin-bottom: 10px; display: flex; justify-content: space-between; }
.ad-preview-card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; box-shadow: var(--shadow-sm); }
.ap-header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
.ap-av { width: 28px; height: 28px; border-radius: 50%; background: var(--orange); color: #fff; display: grid; place-items: center; font-size: 11px; font-weight: 700; }
.ap-brand strong { display: block; font-size: 12.5px; font-weight: 600; line-height: 1.2; }
.ap-brand span { font-size: 10.5px; color: var(--muted); }
.ap-media { aspect-ratio: 16 / 10; background: #141416; display: grid; place-items: center; color: rgba(255,255,255,0.45); font-size: 12px; overflow: hidden; position: relative; }
.ap-media img, .ap-media video { width: 100%; height: 100%; object-fit: cover; display: block; }
.ap-body { padding: 12px; display: grid; gap: 8px; }
.ap-title { font-size: 14px; font-weight: 700; letter-spacing: -0.015em; }
.ap-msg { font-size: 12.5px; color: var(--muted); line-height: 1.4; }
.ap-prod { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: var(--r); background: var(--surface-2); border: 1px solid var(--line); font-size: 12px; }
.ap-prod span { font-weight: 700; color: var(--orange); font-variant-numeric: tabular-nums; }
.ap-ctas { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 2px; }
.ap-cta-btn { flex: 1; min-width: 110px; height: 32px; padding: 0 10px; border-radius: var(--r-sm); font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; background: var(--orange); color: #fff; }
.ap-cta-btn.secondary { background: var(--surface-3); color: var(--ink); border: 1px solid var(--line-2); }

.cta-list { display: grid; gap: 8px; }
.cta-item { display: grid; grid-template-columns: 1fr 1.4fr auto; gap: 8px; align-items: start; padding: 10px; border-radius: var(--r); background: var(--surface-2); border: 1px solid var(--line); }
@media (max-width: 560px) { .cta-item { grid-template-columns: 1fr; } }
.cta-item input { height: 34px; font-size: 12.5px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--line-2); background: var(--surface); width: 100%; }

.media { border: 1px dashed var(--line-2); border-radius: var(--r-md); background: var(--surface-2); padding: 10px 12px; display: grid; gap: 8px; }
.media-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
.media-thumb { width: 44px; height: 44px; border-radius: var(--r-sm); object-fit: cover; background: var(--surface-3); border: 1px solid var(--line); flex-shrink: 0; display: grid; place-items: center; font-size: 14px; color: var(--muted); }
.media-meta { flex: 1; min-width: 0; }
.media-meta strong { display: block; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.media-meta span { font-size: 11px; color: var(--muted); }
.file-btn { position: relative; overflow: hidden; }
.file-btn input[type="file"] { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; }

.dur-hint { display: flex; flex-wrap: wrap; gap: 6px; }
.dur-chip { height: 30px; padding: 0 12px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink-2); }
.dur-chip:hover, .dur-chip.on { border-color: var(--orange); background: var(--orange-soft); color: var(--orange); }

.price-box { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; background: #0C0C0E; color: #fff; border-radius: var(--r-md); }
.price-box .l { font-size: 10.5px; color: rgba(255,255,255,0.55); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.price-box .h { font-size: 12px; color: rgba(255,255,255,0.75); margin-top: 2px; }
.price-box .v { font-size: 20px; font-weight: 700; color: var(--orange); font-variant-numeric: tabular-nums; }

.pick-list { display: grid; gap: 6px; max-height: 200px; overflow-y: auto; }
.pick { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; text-align: left; padding: 9px 12px; border-radius: var(--r); border: 1px solid var(--line); background: var(--surface); }
.pick.on { border-color: var(--orange); background: var(--orange-soft); }
.pick .nm { font-size: 13px; font-weight: 600; }
.pick .dt { font-size: 11.5px; color: var(--muted); }
.pick-mark { width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--line-2); display: grid; place-items: center; font-size: 11px; color: transparent; flex: none; }
.pick.on .pick-mark { background: var(--orange); border-color: var(--orange); color: #fff; }

.pay-box { padding: 16px; border-radius: var(--r-md); background: var(--surface-2); border: 1px solid var(--line); display: grid; gap: 8px; }
.pay-amt { font-size: 24px; font-weight: 700; color: var(--orange); font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
.pay-methods { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.pm-btn { padding: 10px 8px; border-radius: var(--r); border: 1px solid var(--line-2); background: var(--surface); font-size: 12px; font-weight: 600; text-align: center; }
.pm-btn.on { border-color: var(--orange); background: var(--orange-soft); color: var(--orange); }

.loader { position: fixed; inset: 0; z-index: 100; background: var(--canvas); display: none; flex-direction: column; align-items: center; justify-content: center; gap: 16px; }
.loader.on { display: flex; }
.arch, .arch-success { width: 56px; height: 56px; }
.arch svg { width: 56px; height: 56px; transform: rotate(-90deg); }
.arch circle { fill: none; stroke-width: 3; stroke-linecap: round; }
.arch .track { stroke: var(--line-2); }
.arch .prog { stroke: var(--orange); stroke-dasharray: 126; stroke-dashoffset: 126; transform-origin: 50% 50%; animation: spinArch 1.1s var(--ease) infinite; }
.arch-success { display: none; }
.arch-success svg { width: 56px; height: 56px; }
.arch-success circle, .arch-success path { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.arch-success .ok-ring { stroke: var(--ok); stroke-dasharray: 126; stroke-dashoffset: 126; }
.arch-success .ok-check { stroke: var(--ok); stroke-dasharray: 34; stroke-dashoffset: 34; }
.loader.done .arch { display: none; }
.loader.done .arch-success { display: block; }
.loader.done .ok-ring { animation: okRing 0.4s ease-out forwards; }
.loader.done .ok-check { animation: okCheck 0.25s 0.3s ease-out forwards; }
.loader p { font-size: 13.5px; font-weight: 600; color: var(--muted); }

.toast { position: fixed; left: 50%; bottom: calc(20px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%) translateY(10px); display: flex; align-items: center; gap: 12px; background: #111113; color: #fff; border-radius: 10px; padding: 10px 14px; font-size: 12.5px; font-weight: 600; box-shadow: var(--shadow-lg); opacity: 0; pointer-events: none; z-index: 150; transition: opacity 0.18s, transform 0.18s var(--ease); max-width: calc(100vw - 24px); }
.toast.show { opacity: 1; transform: translateX(-50%) translateY(0); pointer-events: auto; }

.cf-bd { position: fixed; inset: 0; z-index: 160; background: rgba(10, 10, 12, 0.55); backdrop-filter: blur(4px); display: grid; place-items: center; padding: 16px; }
.cf { width: min(360px, 100%); background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-xl); padding: 20px; box-shadow: var(--shadow-lg); animation: popIn 0.18s var(--ease); }
.cf h4 { font-size: 15px; font-weight: 700; }
.cf p { font-size: 13px; color: var(--muted); margin: 6px 0 18px; }
.cf-a { display: flex; gap: 8px; }
.cf-a .btn { flex: 1; }
</style>
