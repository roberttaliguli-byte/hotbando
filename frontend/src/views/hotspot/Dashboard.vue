<template>
  <div class="stage">
    <div id="appShell" class="app-shell">
      <canvas ref="confettiCanvas" id="confettiCanvas"></canvas>

      <!-- Mandatory App Install Gate right after Login / Signup -->
      <MandatoryInstallGate />

      <!-- Pending reward credits earned in the normal (off-WiFi) app — redeemable only on HotBando WiFi -->
      <div v-if="store.onWifi && store.isLoggedIn && pendingRewardMB > 0" class="mx-4 mt-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 flex items-center gap-3 text-xs text-white">
        <i class="fa-solid fa-gift text-emerald-400 text-base"></i>
        <span class="flex-1">{{ t(`Zawadi zako za Normal Mode: ${pendingRewardMB} MB ziko tayari kubadilishwa kuwa intaneti.`, `Normal Mode rewards: ${pendingRewardMB} MB ready to convert into internet.`) }}</span>
        <button
          type="button"
          :disabled="redeemingRewards"
          class="px-3 py-1.5 rounded-xl bg-emerald-500 text-[#062810] font-bold whitespace-nowrap"
          @click="redeemNormalRewards"
        >
          {{ redeemingRewards ? t('Inahamisha...', 'Converting...') : t('Badilisha kuwa MB', 'Convert to MB') }}
        </button>
      </div>

      <!-- Floating Toast -->
      <div class="toast glass-dark px-4 py-2.5 rounded-full flex items-center gap-2 text-xs font-semibold text-white whitespace-nowrap" :class="{ show: toastVisible }">
        <span class="w-2 h-2 rounded-full bg-[#F08A4B]"></span>
        <span>{{ toastText }}</span>
      </div>

      <!-- Loading Overlay on Initial Blocking Load -->
      <div v-if="loading && !hasLoaded" class="absolute inset-0 z-[110] bg-[#120905]/95 flex flex-col items-center justify-center p-6 text-center">
        <img src="/logo.png" alt="HotBando" class="h-14 w-14 rounded-2xl mb-4" />
        <div class="w-9 h-9 border-2 border-[#F08A4B]/30 border-t-[#F08A4B] rounded-full animate-spin mb-3"></div>
        <p class="text-sm font-semibold text-white/85">{{ t('Inapakia taarifa za akaunti yako...', 'Loading your account details...') }}</p>
      </div>

      <!-- Screen Spinner Overlay for Weka Vocha & Logout so user clearly sees action in progress -->
      <div
        v-if="voucherBusy || logoutBusy"
        data-testid="action-screen-spinner"
        class="absolute inset-0 z-[130] bg-[#0b0604]/85 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center"
      >
        <img src="/logo.png" alt="HotBando" class="h-14 w-14 rounded-2xl mb-4 border border-white/20" />
        <div class="w-12 h-12 border-4 border-[#FF7A30]/25 border-t-[#FF7A30] rounded-full animate-spin mb-4"></div>
        <p class="text-base font-extrabold text-white">
          {{ voucherBusy ? t('Inawasha vocha na kuunganisha WiFi...', 'Activating voucher and connecting WiFi...') : t('Inatoka kwenye akaunti yako...', 'Signing out of your account...') }}
        </p>
        <p class="text-xs text-white/70 mt-1.5">{{ t('Tafadhali subiri kidogo...', 'Please wait a moment...') }}</p>
      </div>

      <!-- Error Banner when initial load fails -->
      <div v-else-if="loadError && !hasLoaded" class="absolute inset-0 z-[110] bg-[#120905] flex items-center justify-center p-6 text-center">
        <div class="glass-card rounded-3xl p-6 max-w-sm w-full space-y-4">
          <div class="w-12 h-12 rounded-2xl bg-red-500/15 text-red-400 flex items-center justify-center mx-auto text-xl">
            <i class="fa-solid fa-wifi"></i>
          </div>
          <h3 class="text-base font-extrabold text-white">{{ t('Imeshindikana kupakia taarifa', 'Could not load account info') }}</h3>
          <p class="text-xs text-white/75 leading-relaxed">{{ loadError }}</p>
          <div class="flex gap-2.5">
            <button type="button" class="flex-1 py-2.5 rounded-xl bg-white/10 text-xs font-bold" @click="logout">{{ t('Ingia upya', 'Sign in again') }}</button>
            <button type="button" class="flex-1 py-2.5 rounded-xl glass-orange text-xs font-bold" @click="loadData()">{{ t('Jaribu tena', 'Try again') }}</button>
          </div>
        </div>
      </div>

      <!-- Floating Likes Heart Layer -->
      <div class="pointer-events-none fixed inset-0 z-[115] overflow-hidden">
        <div
          v-for="h in floatingHearts"
          :key="h.id"
          class="floating-heart"
          :style="{ left: `${h.x}px`, top: `${h.y}px`, color: h.color, '--dx': `${h.dx}px` }"
        >
          <i class="fa-solid fa-heart"></i>
        </div>
      </div>

      <!-- Slide-Down Search Overlay (matched to reference next_highbrid/index.html) -->
      <div id="searchOverlay" class="search-overlay hb-video-stage glass-dark rounded-b-[28px] px-5 pt-10 pb-5" :class="{ open: searchOpen }">
        <div class="flex items-center gap-3">
          <div class="flex-1 flex items-center gap-2.5 bg-white/10 border border-white/20 rounded-2xl px-3.5 py-2.5">
            <i class="fa-solid fa-magnifying-glass text-white/70 text-xs"></i>
            <input
              ref="searchInputEl"
              v-model="searchQuery"
              type="text"
              :placeholder="t('Tafuta matangazo au wadhamini...', 'Search ads or sponsors...')"
              class="bg-transparent w-full text-sm text-white placeholder-white/55 outline-none"
              @keyup.esc="closeSearch"
            />
            <button
              v-if="searchQuery"
              type="button"
              aria-label="Futa utafutaji"
              class="text-white/60 hover:text-white text-xs px-1"
              @click="searchQuery = ''"
            >
              <i class="fa-solid fa-circle-xmark"></i>
            </button>
          </div>
          <button type="button" class="tap-scale text-xs font-semibold text-orange-300 px-2 py-2" @click="closeSearch">
            {{ t('Ghairi', 'Cancel') }}
          </button>
        </div>
        <div v-if="searchSuggestions.length" class="flex flex-wrap items-center gap-2 mt-3">
          <button
            type="button"
            class="px-3 py-1 rounded-full text-[11px] font-bold transition"
            :class="!searchQuery ? 'bg-[#FF7A30] text-white' : 'bg-white/10 text-white/80 hover:bg-white/15'"
            @click="applySearchChip('')"
          >
            {{ t('Zote', 'All') }} ({{ feedAds.length }})
          </button>
          <button
            v-for="tag in searchSuggestions"
            :key="tag"
            type="button"
            class="px-3 py-1 rounded-full text-[11px] font-bold transition"
            :class="searchQuery.toLowerCase() === tag.toLowerCase() ? 'bg-[#FF7A30] text-white' : 'bg-white/10 text-white/80 hover:bg-white/15'"
            @click="applySearchChip(tag)"
          >
            #{{ tag }}
          </button>
        </div>
        <p v-if="searchQuery" class="text-[11px] text-orange-200/85 mt-2.5 font-semibold">
          {{ t(`Matangazo ${filteredFeedAds.length} yamepatikana`, `${filteredFeedAds.length} ads found`) }}
        </p>
      </div>

      <!-- =================== TAB 1: HOME (REAL SOCIAL RECOMMENDED ADS FEED) =================== -->
      <div id="tab-home" class="tab-page hb-video-stage" :class="{ active: activeTab === 'home' }">
        <div class="absolute top-4 left-0 right-0 z-30 px-4 flex items-center justify-between gap-2">
          <button
            v-if="store.onWifi && store.isLoggedIn"
            id="balancePill"
            type="button"
            class="tap-scale glass-orange cta-shimmer signal-ring rounded-full px-3 py-1.5 flex items-center gap-1.5"
            :class="{ bump: pillBumped }"
            @click="switchTab('setting')"
          >
            <i class="fa-solid fa-wifi text-xs text-white relative z-10"></i>
            <span id="balanceText" class="relative z-10 text-[12px] font-bold tracking-tight text-white">{{ balancePillLabel }}</span>
          </button>
          <span
            v-else
            data-testid="social-online-pill"
            class="glass-orb rounded-full px-3 py-1.5 inline-flex items-center gap-1.5 text-[11px] font-bold text-white"
          >
            <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
            <span>{{ store.onWifi ? 'WiFi' : 'Online' }}</span>
          </span>

          <h1 class="text-[17px] font-extrabold tracking-tight text-white text-shadow-md truncate">
            {{ store.onWifi ? 'Hot Bando Wifi' : 'HotBando' }}
          </h1>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              :aria-label="feedMuted ? 'Washa sauti' : 'Zima sauti'"
              data-testid="feed-mute-btn"
              class="tap-scale glass-orb w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0"
              @click="toggleFeedMute"
            >
              <i class="fa-solid text-xs relative z-10" :class="feedMuted ? 'fa-volume-xmark' : 'fa-volume-high'"></i>
            </button>
            <button
              type="button"
              aria-label="Tafuta"
              data-testid="feed-search-btn"
              class="tap-scale glass-orb w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0"
              @click="openSearch"
            >
              <i class="fa-solid fa-magnifying-glass text-xs relative z-10"></i>
            </button>
          </div>
        </div>

        <!-- Following | For You Switcher (restored from next_highbrid/index.html) -->
        <div class="absolute top-[64px] left-0 right-0 z-30 flex items-center justify-center">
          <div class="relative flex items-center gap-6">
            <button
              id="subTabFollowing"
              type="button"
              class="tap-scale text-[14px] text-shadow-sm transition pb-1.5"
              :class="activeSubTab === 'following' ? 'font-bold text-white' : 'font-semibold text-white/75'"
              @click="switchSubTab('following')"
            >
              Following
            </button>
            <button
              id="subTabForYou"
              type="button"
              class="tap-scale text-[14px] text-shadow-sm transition pb-1.5"
              :class="activeSubTab === 'foryou' ? 'font-bold text-white' : 'font-semibold text-white/75'"
              @click="switchSubTab('foryou')"
            >
              For You
            </button>
            <div
              class="absolute bottom-0 h-[3px] rounded-full bg-white shadow transition-all duration-300"
              :style="activeSubTab === 'following' ? 'width:46px;left:10px' : 'width:42px;left:96px'"
            ></div>
          </div>
        </div>

        <!-- Cooldown Screen: only in WiFi ad-rewards mode when 500MB wave limit is reached -->
        <div
          v-if="adRewardsEnabled && recommendationWindow.cooldownActive && cooldownSecondsLeft > 0"
          data-testid="ad-cooldown-card"
          class="h-full flex items-center justify-center p-5 hb-panel-bg overflow-y-auto"
        >
          <div class="glass-card rounded-3xl p-5 max-w-sm w-full text-center space-y-3.5 my-auto">
            <div class="w-14 h-14 rounded-2xl glass-orange mx-auto flex items-center justify-center text-2xl text-white">
              <i class="fa-solid fa-hourglass-half"></i>
            </div>
            <h2 class="text-lg font-extrabold text-white">{{ t('Subiri Dakika 20', 'Wait 20 Minutes') }}</h2>
            <p class="text-xs text-white/80 leading-relaxed">
              {{ t('Umekamilisha awamu yako ya matangazo (umepata', 'You completed your ad wave (earned') }} <b>{{ recommendationWindow.earnedMB }} MB</b>{{ t('). Matangazo mapya yatapendekezwa baada ya:', '). New ads will be ready in:') }}
            </p>
            <div class="text-3xl font-black font-mono text-orange-300 tracking-wider">
              {{ formatCooldown(cooldownSecondsLeft) }}
            </div>

            <!-- Active Earned Free Data card while waiting 20 mins -->
            <div
              v-if="Number(freeMB) > 0 || remainingSeconds > 0"
              data-testid="cooldown-earned-data-box"
              class="rounded-2xl bg-emerald-500/15 border border-emerald-400/35 p-3.5 text-left space-y-2.5"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-[11px] font-extrabold text-emerald-200 flex items-center gap-1.5">
                    <i class="fa-solid fa-wifi"></i>
                    <span>{{ t('Free Data yako iko tayari kutumika!', 'Your Free Data is ready to use!') }}</span>
                  </p>
                  <p class="text-[11px] text-white/80 mt-0.5">
                    {{ t('Una salio la', 'You have') }} <b>{{ freeMB }} MB</b>{{ paidMB && paidMB !== '0.00' ? ` + ${paidMB} MB` : '' }}. {{ t('Endelea kutumia intaneti ukiwa unasubiri matangazo mapya.', 'Keep browsing while waiting for new ads.') }}
                  </p>
                </div>
                <span class="shrink-0 px-2.5 py-1 rounded-full bg-emerald-500/25 text-emerald-200 text-[11px] font-extrabold">
                  {{ balancePillLabel }}
                </span>
              </div>

              <button
                v-if="!connected"
                type="button"
                data-testid="cooldown-connect-free-btn"
                :disabled="connBusy"
                class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-lg tap-scale disabled:opacity-60"
                @click="toggleConnection"
              >
                <i class="fa-solid" :class="connBusy ? 'fa-circle-notch fa-spin' : 'fa-bolt'"></i>
                <span>{{ connBusy ? t('Inaunganisha intaneti...', 'Connecting...') : t('Tumia Free Data Yako Sasa', 'Use Free Data Now') }}</span>
              </button>
              <div
                v-else
                data-testid="cooldown-connected-badge"
                class="w-full py-2 px-3 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1.5"
              >
                <i class="fa-solid fa-circle-check text-emerald-300"></i>
                <span>{{ t('Intaneti iko hewani — Endelea kuitumia ukisubiri', 'Internet is live — Keep browsing while waiting') }}</span>
              </div>
              <p v-if="connMsg" class="text-[11px]" :class="connError ? 'text-red-300' : 'text-emerald-200'">
                {{ connMsg }}
              </p>
            </div>

            <div v-if="store.onWifi" class="grid grid-cols-2 gap-2 pt-1">
              <button type="button" class="py-2.5 rounded-xl bg-white/10 text-xs font-bold tap-scale" @click="switchTab('packages')">
                {{ t('Nunua Kifurushi', 'Buy Package') }}
              </button>
              <button type="button" class="py-2.5 rounded-xl bg-white/10 text-xs font-bold tap-scale" @click="openAdsGallery">
                {{ t('Tazama Matangazo', 'See Available Ads') }}
              </button>
            </div>
            <button type="button" class="w-full py-2.5 rounded-xl glass-orange text-xs font-bold tap-scale" @click="loadSocialFeed()">
              {{ t('Kagua Matangazo Mapya', 'Check New Ads') }}
            </button>
          </div>
        </div>

        <!-- Honest Empty State when DB has no live approved ads -->
        <div
          v-else-if="!feedLoading && !filteredFeedAds.length"
          class="h-full flex items-center justify-center p-6 hb-panel-bg"
        >
          <div class="glass-card rounded-3xl p-6 max-w-sm w-full text-center space-y-3">
            <i class="fa-solid fa-bullhorn text-3xl text-orange-300"></i>
            <h3 class="text-base font-extrabold text-white">{{ t('Hakuna Matangazo kwa Sasa', 'No Ads Available Right Now') }}</h3>
            <p class="text-xs text-white/75 leading-relaxed">
              {{ store.onWifi
                ? t('Wadhamini bado hawajaweka tangazo jipya linaloendana na utafutaji wako. Unaweza kununua kifurushi au kutembelea Soko.', 'No matching sponsor ads right now. You can buy a package or visit the Market.')
                : t('Hakuna machapisho mapya kwa sasa. Jaribu kuvuta tena baada ya muda mfupi.', 'No matching posts right now. Try refreshing shortly.') }}
            </p>
            <div v-if="store.onWifi" class="flex gap-2 justify-center">
              <button type="button" class="tap-scale glass-orange px-4 py-2.5 rounded-xl text-xs font-bold" @click="openAdsGallery">
                see available ads
              </button>
              <button type="button" class="tap-scale bg-white/10 px-4 py-2.5 rounded-xl text-xs font-bold" @click="switchTab('packages')">
                {{ t('Fungua Vifurushi', 'Open Packages') }}
              </button>
            </div>
          </div>
        </div>

        <!-- Vertical Snap Scroll with Flexible Video Screen -->
        <div v-else ref="feedScrollerEl" class="feed-scroller smooth-scroll" @scroll.passive="onFeedScroll">
          <section
            v-for="(ad, adIdx) in filteredFeedAds"
            :key="ad.id"
            class="feed-item flex flex-col"
            :style="{ background: feedCardBg(adIdx) }"
          >
            <!-- Flexible Video / Poster Stage (autoplays muted like TikTok, tap to play/pause, double-tap to like) -->
            <div class="feed-media-stage" @click="handleFeedMediaTap(ad, $event)">
              <video
                v-if="ad.is_video && ad.video_url"
                :ref="el => setFeedVideoRef(ad.id, el)"
                :src="resolveMediaUrl(ad.video_url)"
                class="feed-media-el"
                :autoplay="adIdx === activeFeedIndex"
                :muted="feedMuted"
                loop
                playsinline
                webkit-playsinline
                :preload="adIdx === activeFeedIndex ? 'auto' : (adIdx === activeFeedIndex + 1 ? 'auto' : 'none')"
                @loadstart="onFeedVideoLoadStart(ad)"
                @loadedmetadata="onFeedVideoMetadata(ad, $event)"
                @loadeddata="onFeedVideoReady(ad)"
                @canplay="onFeedVideoCanPlay(ad, adIdx)"
                @playing="onFeedVideoPlaying(ad)"
                @waiting="onFeedVideoWaiting(ad)"
                @play="onFeedVideoPlay(ad)"
                @pause="onFeedVideoPause(ad)"
                @timeupdate="onFeedVideoProgress(ad)"
                @ended="onFeedVideoEnded(ad)"
                @error="onFeedVideoError(ad)"
              ></video>
              <img
                v-else-if="ad.image_url"
                :src="resolveMediaUrl(ad.image_url)"
                :alt="ad.title"
                class="feed-media-el"
                @load="startFeedAdWatch(ad)"
              />
              <div v-else class="flex flex-col items-center justify-center opacity-25 pointer-events-none">
                <i class="fa-solid fa-play text-[90px] text-white/60"></i>
              </div>

              <!-- Subtle loading spinner while active video buffers -->
              <div
                v-if="ad.is_video && ad.video_url && feedLoadingIds[ad.id] && !feedErrorIds[ad.id]"
                class="pointer-events-none absolute inset-0 flex items-center justify-center z-20"
              >
                <div class="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm border border-white/20 flex items-center justify-center">
                  <i class="fa-solid fa-circle-notch fa-spin text-orange-400 text-xl"></i>
                </div>
              </div>

              <!-- Retry button if video fails to load -->
              <div
                v-else-if="ad.is_video && ad.video_url && feedErrorIds[ad.id]"
                class="absolute inset-0 flex items-center justify-center z-25"
              >
                <button
                  type="button"
                  data-testid="feed-video-retry"
                  class="px-4 py-2.5 rounded-full bg-black/75 border border-white/25 text-white text-xs font-bold flex items-center gap-2 tap-scale"
                  @click.stop="retryFeedVideo(ad)"
                >
                  <i class="fa-solid fa-rotate-right text-orange-400"></i>
                  <span>{{ t('Video haikupakia · Gusa kujaribu tena', 'Video failed to load · Tap to retry') }}</span>
                </button>
              </div>

              <!-- Subtle paused indicator on active paused video -->
              <div
                v-else-if="ad.is_video && ad.video_url && feedPausedIds[ad.id] && playRippleAdId !== ad.id"
                class="pointer-events-none absolute inset-0 flex items-center justify-center z-20"
              >
                <div class="w-16 h-16 rounded-full bg-black/50 backdrop-blur-sm border border-white/25 flex items-center justify-center">
                  <i class="fa-solid fa-play text-white text-2xl ml-1"></i>
                </div>
              </div>

              <!-- Tap Play/Pause Ripple Indicator (matched to reference UI) -->
              <div v-if="playRippleAdId === ad.id" class="play-ripple">
                <div class="w-16 h-16 rounded-full glass-dark flex items-center justify-center">
                  <i class="fa-solid text-white text-2xl" :class="playRipplePaused ? 'fa-pause' : 'fa-play ml-0.5'"></i>
                </div>
              </div>

              <!-- Clear Video Time Tracker Ratio Pill (only in WiFi ad-rewards mode) -->
              <div
                v-if="adRewardsEnabled"
                data-testid="feed-watch-ratio"
                class="pointer-events-none absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold tabular-nums backdrop-blur-md border transition-colors duration-200"
                :class="isFeedAdWatched(ad)
                  ? 'bg-emerald-600/85 border-emerald-300/60 text-white shadow-lg shadow-emerald-900/40'
                  : 'bg-black/65 border-white/20 text-white/95'"
              >
                <i class="fa-solid text-[10px]" :class="isFeedAdWatched(ad) ? 'fa-circle-check text-emerald-100' : 'fa-clock text-orange-300'"></i>
                <span>{{ feedWatchedClamped(ad) }}s / {{ feedRequiredSeconds(ad) }}s · {{ feedWatchRatioPct(ad) }}%</span>
              </div>
              <!-- Subtle bottom playback progress bar (works both in normal TikTok feed and reward mode) -->
              <div v-if="adRewardsEnabled || (ad.is_video && ad.video_url)" class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/15 z-20 overflow-hidden">
                <div
                  data-testid="feed-watch-progress-bar"
                  class="h-full transition-all duration-200 ease-out"
                  :class="adRewardsEnabled && isFeedAdWatched(ad) ? 'bg-emerald-400' : 'bg-gradient-to-r from-[#FF7A30] to-amber-300'"
                  :style="{ width: (adRewardsEnabled ? feedWatchRatioPct(ad) : feedVideoProgressPct(ad)) + '%' }"
                ></div>
              </div>
            </div>

            <div class="pointer-events-none absolute inset-x-0 top-0 h-28" style="background: linear-gradient(180deg, rgba(28,11,4,0.68) 0%, rgba(0,0,0,0) 100%);"></div>

            <!-- Bottom Dock: Dedicated space below video so title, collapsible Read-more description, and CTA buttons never overlap video controls or nav -->
            <div class="relative z-20 shrink-0 px-4 pr-20 pt-2.5 pb-[92px] md:pb-6 bg-gradient-to-t from-[#190903] via-[#240e06]/90 to-transparent text-shadow-sm space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <div class="inline-flex items-center gap-2 glass-dark px-2.5 py-1 rounded-full border border-white/15">
                  <div class="flex items-end gap-[2px] h-3">
                    <div class="eq-bar" style="animation-delay:0s;"></div>
                    <div class="eq-bar" style="animation-delay:0.2s;"></div>
                    <div class="eq-bar" style="animation-delay:0.4s;"></div>
                  </div>
                  <span class="text-[11px] font-bold text-orange-200">@{{ ad.sponsor_name }}</span>
                </div>
                <span v-if="adRewardsEnabled" class="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-white/15 text-white">
                  +{{ ad.reward_mb }} MB
                </span>
              </div>

              <h3 class="text-[15px] font-extrabold text-white leading-tight">{{ ad.title }}</h3>
              <p v-if="ad.description" class="text-[12px] text-white/85 leading-snug">
                <span>{{ isAdDescExpanded(ad.id) || !isDescLong(ad.description) ? ad.description : truncatedDesc(ad.description) }}</span>
                <button
                  v-if="isDescLong(ad.description)"
                  type="button"
                  data-testid="feed-desc-toggle"
                  class="ml-1.5 font-extrabold text-orange-300 hover:text-orange-200 underline"
                  @click="toggleAdDesc(ad.id)"
                >
                  {{ isAdDescExpanded(ad.id) ? 'Show less' : '.... Read more' }}
                </button>
              </p>

              <!-- Reward CTAs appear ONLY on HotBando WiFi when balance/lifetime ran out (otherwise normal social media view) -->
              <div v-if="adRewardsEnabled" class="flex flex-wrap items-center gap-2 pt-1">
                <div
                  v-if="!isFeedAdWatched(ad)"
                  class="inline-flex items-center gap-1.5 bg-black/55 border border-white/15 text-white/90 text-[11px] font-semibold px-3 py-1.5 rounded-full tabular-nums"
                >
                  <i class="fa-solid fa-clock text-orange-300 text-[10px]"></i>
                  <span>
                    {{
                      feedWatchStarted[ad.id]
                        ? `${t('Tazama tangazo', 'Watching ad')} · ${feedWatchedClamped(ad)}s/${feedRequiredSeconds(ad)}s (${feedWatchRatioPct(ad)}%)`
                        : `${t('Gusa play kupata zawadi', 'Tap play to earn')} · 0s/${feedRequiredSeconds(ad)}s (0%)`
                    }}
                  </span>
                </div>

                <!-- GREEN CTA BUTTON: Appears & shakes AFTER ad finishes (phone/whatsapp/social/website) -->
                <button
                  v-if="isFeedAdWatched(ad) && ad.cta_tier === 'standard_green'"
                  type="button"
                  data-testid="standard-green-cta-btn"
                  :disabled="ctaBusyId === ad.id || feedClaimBusyId === ad.id"
                  class="tap-scale border text-white font-extrabold text-xs px-4 py-2.5 rounded-full flex items-center gap-2 shadow-lg transition-all duration-150 disabled:opacity-75"
                  :class="feedClaimedIds[ad.id]
                    ? 'bg-emerald-700 border-emerald-300/60'
                    : 'hb-btn-shake bg-emerald-600 hover:bg-emerald-500 border-emerald-300/70 ring-4 ring-emerald-400/50'"
                  @click="handleGreenClaimAndAction(ad)"
                >
                  <i :class="(ctaBusyId === ad.id || feedClaimBusyId === ad.id) ? 'fa-solid fa-circle-notch fa-spin' : (feedClaimedIds[ad.id] ? 'fa-solid fa-circle-check' : ctaIconClass(ad.cta_type))"></i>
                  <span>
                    {{
                      (ctaBusyId === ad.id || feedClaimBusyId === ad.id)
                        ? t('Inapokea zawadi...', 'Claiming reward...')
                        : feedClaimedIds[ad.id]
                          ? `${ad.cta_label || t('Tembelea Sasa', 'Visit Now')} · ✓`
                          : `${ad.cta_label || t('Tembelea Sasa', 'Visit Now')} · +${ad.cta_reward_mb || ad.reward_mb} MB`
                    }}
                  </span>
                  <span class="bg-black/25 px-2 py-0.5 rounded-full text-[10px] text-emerald-100">
                    {{ feedClaimedIds[ad.id] ? t('Imepokelewa', 'Claimed') : `+${ad.cta_reward_mb || ad.reward_mb} MB` }}
                  </span>
                </button>

                <!-- GREEN MB WATCH REWARD BUTTON: Appears & shakes AFTER ad finishes when ad isn't standard_green -->
                <button
                  v-else-if="isFeedAdWatched(ad)"
                  type="button"
                  data-testid="feed-green-claim-btn"
                  class="tap-scale border text-white font-extrabold text-xs px-4 py-2.5 rounded-full flex items-center gap-1.5 shadow-lg transition-all duration-150 disabled:opacity-75"
                  :class="feedClaimedIds[ad.id]
                    ? 'bg-emerald-700 border-emerald-300/60'
                    : 'hb-btn-shake bg-emerald-600 hover:bg-emerald-500 border-emerald-300/70 ring-4 ring-emerald-400/50'"
                  :disabled="feedClaimBusyId === ad.id || feedClaimedIds[ad.id]"
                  @click="claimFeedWatchReward(ad)"
                >
                  <i class="fa-solid" :class="feedClaimBusyId === ad.id ? 'fa-circle-notch fa-spin' : 'fa-circle-check'"></i>
                  <span>
                    {{
                      feedClaimBusyId === ad.id
                        ? t('Inapokea...', 'Claiming...')
                        : feedClaimedIds[ad.id]
                          ? t(`+${ad.reward_mb} MB Imepokelewa ✓`, `+${ad.reward_mb} MB Claimed ✓`)
                          : t(`Bonyeza Upate +${ad.reward_mb} MB`, `Tap to Claim +${ad.reward_mb} MB`)
                    }}
                  </span>
                </button>

                <!-- ORANGE GOLDEN BUTTON: Buy / Order / Apply / Install App -> Golden MB + Internet Time -->
                <button
                  v-if="ad.cta_tier === 'golden_orange'"
                  type="button"
                  data-testid="golden-orange-cta-btn"
                  :disabled="ctaBusyId === ad.id"
                  class="tap-scale cta-shimmer bg-gradient-to-r from-[#FF7A30] via-[#ea6a24] to-[#d97706] border border-amber-300/60 text-white font-extrabold text-xs px-4 py-2.5 rounded-full flex items-center gap-2 shadow-lg"
                  @click="handleAdCta(ad)"
                >
                  <i :class="ctaIconClass(ad.cta_type)"></i>
                  <span>{{ ad.cta_label || 'Nunua / Agiza' }}</span>
                  <span class="bg-black/25 px-2 py-0.5 rounded-full text-[10px] text-amber-200">
                    Golden +{{ ad.golden_reward_mb }}MB + {{ ad.golden_reward_minutes }}m
                  </span>
                </button>
              </div>
              <div v-else-if="ad.cta_target" class="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="normal-social-cta-btn"
                  class="tap-scale bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-xs px-4 py-2 rounded-full flex items-center gap-2"
                  @click="openExternalTarget(ad.cta_type, ad.cta_target)"
                >
                  <i :class="ctaIconClass(ad.cta_type)"></i>
                  <span>{{ ad.cta_label || t('Tembelea', 'Visit') }}</span>
                </button>
              </div>
            </div>

            <!-- Right-Side Real DB Likes, Comments & Share Stack (pushed higher so it never crowds bottom content) -->
            <div data-testid="feed-right-actions" class="absolute right-3.5 bottom-[228px] md:bottom-[195px] z-20 flex flex-col items-center gap-4">
              <button type="button" data-testid="feed-like-btn" class="tap-scale flex flex-col items-center gap-1" @click="toggleAdLike(ad, $event)">
                <div class="w-11 h-11 rounded-full glass-orb flex items-center justify-center">
                  <i class="fa-solid fa-heart text-lg transition-all duration-200" :class="ad.liked_by_me ? 'text-[#FF5A36] scale-110' : 'text-white'"></i>
                </div>
                <span class="text-[11px] font-bold text-white text-shadow-sm">{{ formatShort(ad.likes_count) }}</span>
              </button>

              <button type="button" data-testid="feed-comment-btn" class="tap-scale flex flex-col items-center gap-1" @click="openAdComments(ad)">
                <div class="w-11 h-11 rounded-full glass-orb flex items-center justify-center">
                  <i class="fa-solid fa-comment-dots text-lg text-white"></i>
                </div>
                <span class="text-[11px] font-bold text-white text-shadow-sm">{{ formatShort(ad.comments_count) }}</span>
              </button>

              <button type="button" data-testid="feed-share-btn" class="tap-scale flex flex-col items-center gap-1" @click="shareAd(ad)">
                <div class="w-11 h-11 rounded-full glass-orb flex items-center justify-center">
                  <i class="fa-solid fa-share text-lg text-white"></i>
                </div>
                <span class="text-[11px] font-bold text-white text-shadow-sm">{{ Number(ad.shares_count || 0) > 0 ? formatShort(ad.shares_count) : t('Shiriki', 'Share') }}</span>
              </button>
            </div>
          </section>
        </div>
      </div>

      <!-- =================== TAB 2: PACKAGES & ORANGE TUMIA VOCHA (Available ONLY on HotBando WiFi) =================== -->
      <div v-if="store.onWifi" id="tab-packages" class="tab-page page-bg" :class="{ active: activeTab === 'packages' }">
        <div class="h-full flex flex-col page-orbs hb-panel-bg">
          <div class="px-4 pt-8 pb-2 flex items-center justify-between">
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-widest text-orange-300/90">Hot Bando Bundles</p>
              <h2 class="text-xl font-extrabold tracking-tight text-white">{{ t('Vifurushi', 'Packages') }}</h2>
            </div>
            <div class="glass-orange rounded-full px-3 py-1.5 text-xs font-bold flex items-center gap-1.5">
              <i class="fa-solid fa-bolt text-[11px]"></i>
              <span>{{ balancePillLabel }}</span>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto smooth-scroll no-scrollbar px-4 pb-28 space-y-3">
            <div v-if="featuredPackage" class="glass-orange rounded-2xl p-4 relative overflow-hidden">
              <div class="relative z-10">
                <span class="inline-block text-[9px] font-bold uppercase tracking-wider bg-white/25 px-2 py-0.5 rounded-full mb-1.5">Inapendwa Zaidi</span>
                <h3 class="text-lg font-extrabold">{{ featuredPackage.name }}</h3>
                <p class="text-[11px] text-white/85 mt-0.5">{{ featuredPackage.duration_hours }}h • {{ featuredPackage.description || 'Internet ya kasi ya juu' }}</p>
                <div class="mt-3 flex items-center justify-between">
                  <span class="text-xl font-black">TSh {{ formatPrice(featuredPackage.price) }}</span>
                  <button
                    type="button"
                    class="tap-scale bg-white text-[#C9521B] font-extrabold text-[11px] px-4 py-2 rounded-full shadow-lg"
                    @click="openBuyModal(featuredPackage)"
                  >
                    {{ t('Nunua Sasa', 'Buy Now') }}
                  </button>
                </div>
              </div>
              <div class="absolute -right-8 -bottom-8 w-36 h-36 rounded-full bg-white/15 blur-xl pointer-events-none"></div>
            </div>

            <div v-if="packagesLoading" class="text-center py-6 text-xs text-white/60">Inapakia vifurushi...</div>
            <div v-else-if="!packages.length" class="glass-card rounded-2xl p-4 text-center text-xs text-white/70">
              Hakuna kifurushi kilicho hai kwa sasa.
            </div>
            <div v-else class="space-y-2.5">
              <div
                v-for="pkg in packages"
                :key="pkg.id"
                class="glass-card rounded-2xl p-3 flex items-center justify-between gap-2"
                :class="{ 'border border-orange-300/40': featuredPackage && pkg.id === featuredPackage.id }"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-10 h-10 shrink-0 rounded-xl glass-orange flex items-center justify-center text-sm text-white">
                    <i class="fa-solid fa-wifi"></i>
                  </div>
                  <div class="min-w-0">
                    <h4 class="font-extrabold text-[13px] truncate">{{ pkg.name }}</h4>
                    <p class="text-[10px] text-white/65 truncate">{{ pkg.duration_hours }}h · {{ pkg.description || 'HotBando WiFi' }}</p>
                  </div>
                </div>
                <div class="text-right shrink-0">
                  <p class="text-xs font-black text-orange-300">{{ formatPrice(pkg.price) }} <span class="text-[9px] font-semibold text-orange-200/80">TZS</span></p>
                  <button
                    type="button"
                    class="tap-scale mt-1 bg-white/15 hover:bg-white/25 border border-white/25 px-3 py-1 rounded-full text-[10px] font-bold"
                    @click="openBuyModal(pkg)"
                  >
                    {{ t('Nunua', 'Buy') }}
                  </button>
                </div>
              </div>
            </div>

            <!-- TUMIA VOCHA Container at the BOTTOM LAST with Company Orange Background & Bottom Green Line -->
            <div
              data-testid="tumia-vocha-card"
              class="rounded-2xl p-4 space-y-2.5 shadow-xl border border-white/25"
              style="background: linear-gradient(135deg, #FF7A30 0%, #ea6a24 65%, #c9521b 100%);"
            >
              <div>
                <h4 class="text-sm font-extrabold text-white flex items-center gap-1.5">
                  <i class="fa-solid fa-ticket text-white"></i>
                  <span>TUMIA VOCHA</span>
                </h4>
                <p class="text-[11px] text-white/95">{{ t('Ingiza msimbo wa vocha hapa chini kupata kifurushi mara moja.', 'Enter your voucher code below to activate instantly.') }}</p>
              </div>
              <form class="flex gap-2" @submit.prevent="redeemVoucher">
                <input
                  v-model="voucherCode"
                  type="text"
                  data-testid="tumia-vocha-input"
                  placeholder="HB-XXXX-XXXX-XXXX"
                  class="flex-1 min-w-0 bg-white text-[#140a05] border border-white/80 border-b-4 border-b-[#22c55e] rounded-xl px-3 py-2.5 text-xs font-mono font-bold uppercase placeholder-gray-500 outline-none focus:border-b-[#16a34a]"
                  required
                />
                <button
                  type="submit"
                  data-testid="tumia-vocha-submit-btn"
                  class="tap-scale bg-[#140a05] hover:bg-black px-4 py-2.5 rounded-xl text-xs font-extrabold text-white shrink-0 shadow border-b-4 border-b-[#22c55e] flex items-center gap-1.5 disabled:opacity-65"
                  :disabled="voucherBusy"
                >
                  <i v-if="voucherBusy" class="fa-solid fa-circle-notch fa-spin text-xs"></i>
                  <span>{{ voucherBusy ? 'Subiri...' : t('Washa', 'Redeem') }}</span>
                </button>
              </form>
              <p v-if="voucherMsg" class="text-xs px-3 py-2 rounded-xl font-semibold" :class="voucherErr ? 'bg-red-950/75 text-red-200' : 'bg-emerald-950/75 text-emerald-200'">
                {{ voucherMsg }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- =================== TAB 3: SOKO (Browsable anytime; purchase requires Sign In / Sign Up) =================== -->
      <div id="tab-soko" class="tab-page page-bg" :class="{ active: activeTab === 'soko', 'hb-desktop-soko-default': !store.onWifi }">
        <div class="h-full flex flex-col page-orbs hb-panel-bg">
          <div class="px-4 pt-8 pb-2 flex items-center justify-between">
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-widest text-orange-300/90">Soko Halisi &amp; Zawadi</p>
              <h2 class="text-xl font-extrabold tracking-tight text-white">Soko</h2>
            </div>
            <button type="button" class="tap-scale relative cart-button glass-orb rounded-full w-9 h-9 flex items-center justify-center" @click="openCartDrawer">
              <i class="fa-solid fa-bag-shopping text-xs text-white relative z-10"></i>
              <span id="cartBadge" class="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E06B2E] border border-white/40 text-[10px] font-extrabold flex items-center justify-center shadow">
                {{ cartTotalCount }}
              </span>
            </button>
          </div>

          <div class="flex-1 overflow-y-auto smooth-scroll no-scrollbar px-4 pb-28 space-y-3">
            <div class="sticky top-0 z-20 -mx-4 px-4 py-2 hb-soko-sticky">
              <div class="flex gap-1.5">
                <label class="flex-1 min-w-0 flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.07] px-2.5 h-9 hb-soko-input-box">
                  <i class="fa-solid fa-magnifying-glass text-white/50 text-[10px]"></i>
                  <input
                    v-model="sokoSearch"
                    type="search"
                    :placeholder="t('Tafuta bidhaa...', 'Search commodities...')"
                    class="w-full min-w-0 bg-transparent outline-none text-[11px] text-white placeholder:text-white/45"
                  />
                </label>
                <select v-model="sokoCategory" class="max-w-[110px] rounded-lg border border-white/15 hb-soko-select px-2 text-[10px] text-white outline-none">
                  <option value="all">Zote</option>
                  <option v-for="cat in sokoCategories" :key="cat" :value="cat">{{ cat }}</option>
                </select>
              </div>
            </div>

            <div v-if="sokoLoading" class="text-center py-8 text-xs text-white/60">Inapakia bidhaa za Soko...</div>

            <div v-else-if="!filteredSoko.length" class="glass-card rounded-2xl p-6 text-center space-y-2">
              <i class="fa-solid fa-store text-2xl text-orange-300"></i>
              <p class="text-sm font-bold text-white">Hakuna bidhaa zilizochapishwa bado</p>
              <p class="text-xs text-white/65">Bidhaa zikiongezwa kwenye Soko na usimamizi zitaonekana hapa pamoja na zawadi za MB + muda wa intaneti.</p>
            </div>

            <div v-else class="grid grid-cols-2 gap-2.5">
              <div v-for="item in filteredSoko" :key="item.id" class="glass-card rounded-2xl p-3 flex flex-col justify-between">
                <div>
                  <div class="flex items-center justify-between mb-2">
                    <span class="w-10 h-10 rounded-xl glass-orange flex items-center justify-center text-white">
                      <i :class="item.icon_class || 'fa-solid fa-bag-shopping'"></i>
                    </span>
                    <span v-if="item.badge_label" class="text-[9px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-orange-200">{{ item.badge_label }}</span>
                  </div>
                  <h4 class="text-xs font-extrabold text-white leading-snug">{{ item.name }}</h4>
                  <p class="text-[10px] text-white/60 mt-0.5">{{ item.category }} · Stock {{ item.stock_qty }}</p>
                  <p v-if="item.bonus_mb || item.bonus_minutes" class="text-[10px] font-bold text-emerald-300 mt-1">
                    +{{ item.bonus_mb }}MB {{ item.bonus_minutes ? `+ ${item.bonus_minutes}m` : '' }}
                  </p>
                </div>
                <div class="mt-3 pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                  <span class="text-xs font-black text-orange-300">TSh {{ formatPrice(item.price) }}</span>
                  <button
                    type="button"
                    :disabled="item.stock_qty <= 0"
                    class="tap-scale bg-white/15 hover:bg-white/25 border border-white/20 px-2.5 py-1 rounded-full text-[10px] font-bold disabled:opacity-40"
                    @click="addToCart(item)"
                  >
                    {{ item.stock_qty > 0 ? '+ Nunua' : 'Imeisha' }}
                  </button>
                </div>
              </div>
            </div>

            <div v-if="sokoOrders.length" class="glass-card rounded-2xl p-3.5 space-y-2">
              <p class="text-xs font-extrabold text-white">Oda Zako za Hivi Karibuni</p>
              <div v-for="o in sokoOrders" :key="o.id" class="flex items-center justify-between text-[11px] py-1.5 border-t border-white/10">
                <div>
                  <p class="font-mono font-bold text-orange-300">{{ o.order_reference }}</p>
                  <p class="text-white/60">Bonus: +{{ o.bonus_mb_granted }}MB · {{ o.bonus_minutes_granted }}m</p>
                </div>
                <span class="font-bold text-white">TSh {{ formatPrice(o.total_amount) }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- =================== TAB 4: SETTING (NO ROUTER/MAC INFO SHOWN; LIFETIME & CONNECT ONLY ON WIFI) =================== -->
      <div id="tab-setting" class="tab-page page-bg" :class="{ active: activeTab === 'setting', 'hb-desktop-left-always': !store.onWifi }">
        <div class="h-full flex flex-col page-orbs hb-panel-bg">
          <div class="px-5 pt-8 pb-3 flex items-center justify-between">
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-widest text-orange-300/90">{{ t('Akaunti & Mtandao', 'Account & Network') }}</p>
              <h2 class="text-2xl font-extrabold tracking-tight text-white">{{ t('Akaunti', 'Setting') }}</h2>
            </div>
            <button
              type="button"
              class="tap-scale relative glass-orb px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5"
              @click="toggleNotificationsDrawer"
            >
              <i class="fa-solid fa-bell text-orange-300"></i>
              <span>{{ unreadCount }}</span>
            </button>
          </div>

          <div class="flex-1 overflow-y-auto smooth-scroll no-scrollbar px-5 pb-28 space-y-4">
            <div class="glass-orange rounded-3xl p-4 flex items-center gap-3.5">
              <div class="w-14 h-14 rounded-2xl bg-white/25 border border-white/40 flex items-center justify-center text-xl font-extrabold shadow shrink-0">
                {{ userInitials }}
              </div>
              <div class="flex-1 min-w-0">
                <h3 class="font-extrabold text-base leading-tight truncate">{{ user?.name || store.user?.name || t('Mgeni wa HotBando', 'HotBando Guest') }}</h3>
                <p class="text-xs text-white/85 truncate">
                  {{ user?.phone_number || store.user?.phone_number || t('Ingia au fungua akaunti yako', 'Sign in or create an account') }}
                </p>
                <div v-if="user?.id || store.isLoggedIn" class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                  <span class="bg-white/20 px-2 py-0.5 rounded-full">{{ balancePillLabel }}</span>
                </div>
                <div v-else class="mt-2 flex flex-wrap items-center gap-2">
                  <router-link
                    to="/hotspot/login"
                    data-testid="profile-login-btn"
                    class="px-3 py-1 rounded-full bg-white text-[#1a0a02] text-[11px] font-extrabold shadow"
                  >
                    {{ t('Ingia', 'Sign In') }}
                  </router-link>
                  <router-link
                    to="/hotspot/signup"
                    data-testid="profile-signup-btn"
                    class="px-3 py-1 rounded-full bg-black/25 border border-white/40 text-white text-[11px] font-extrabold"
                  >
                    {{ t('Jisajili', 'Sign Up') }}
                  </router-link>
                </div>
              </div>
              <button
                type="button"
                data-testid="settings-install-app-btn"
                class="tap-scale shrink-0 px-3 py-2 rounded-2xl text-[11px] font-extrabold text-white border border-white/40 shadow-lg flex items-center gap-1.5"
                style="background: linear-gradient(135deg, #FF7A30 0%, #ea6a24 100%);"
                @click="triggerSettingsInstallApp"
              >
                <i class="fa-solid fa-download text-[10px]"></i>
                <span>Install App</span>
              </button>
            </div>

            <!-- WiFi connect switch & Auth gate (available ONLY on HotBando WiFi) -->
            <div v-if="store.onWifi" data-testid="wifi-connect-card" class="glass-card rounded-3xl p-4 space-y-3">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-sm font-bold">Hot Bando Wifi</p>
                  <p id="connStatusText" class="text-xs font-medium" :class="connected ? 'text-emerald-300' : 'text-amber-300'">
                    {{ !store.isLoggedIn
                      ? t('○ Ingia au jisajili kwanza kuunganisha WiFi', '○ Sign in or register first to connect WiFi')
                      : (connected
                        ? t('● Imeunganishwa mtandaoni', '● Connected online')
                        : (connectionStatusKnown ? t('○ Haijaunganishwa • Gusa kuunganisha', '○ Disconnected • Tap to connect') : t('◌ Inakagua muunganisho...', '◌ Checking connection...'))) }}
                  </p>
                </div>
                <div
                  id="connSwitch"
                  data-testid="wifi-connect-switch"
                  class="switch-track shrink-0"
                  :class="{ on: connected && store.isLoggedIn, 'opacity-60 pointer-events-none': connBusy }"
                  @click="toggleConnection"
                >
                  <div class="switch-thumb"></div>
                </div>
              </div>

              <!-- Unauthenticated user connected to WiFi clicking Connect: must Log In or Register first -->
              <div
                v-if="!store.isLoggedIn"
                data-testid="wifi-auth-required-box"
                class="rounded-2xl bg-[#FF7A30]/12 border border-[#FF7A30]/35 p-3 space-y-2.5"
              >
                <p class="text-[11px] text-white/85 leading-relaxed">
                  {{ t('Ili kuunganishwa na intaneti au kupata zawadi za MB, lazima uingie (kama tayari una akaunti) au ujisajili kwanza.', 'To connect to internet or earn MB rewards, sign in (if already registered) or create an account first.') }}
                </p>
                <div class="grid grid-cols-2 gap-2">
                  <router-link
                    to="/hotspot/login"
                    data-testid="wifi-connect-login-btn"
                    class="py-2 rounded-xl glass-orange text-white text-xs font-extrabold text-center tap-scale"
                  >
                    {{ t('Ingia', 'Sign In') }}
                  </router-link>
                  <router-link
                    to="/hotspot/signup"
                    data-testid="wifi-connect-signup-btn"
                    class="py-2 rounded-xl bg-white/15 border border-white/25 text-white text-xs font-extrabold text-center tap-scale"
                  >
                    {{ t('Jisajili Kwanza', 'Register First') }}
                  </router-link>
                </div>
              </div>

              <div v-if="connMsg" class="text-xs px-3 py-2 rounded-xl" :class="connError ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'">
                {{ connMsg }}
              </div>
            </div>
            <div v-else data-testid="offwifi-mode-card" class="glass-card rounded-3xl p-4 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 text-xs font-extrabold text-emerald-400">
                  <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                  <span>{{ t('Mtandaoni · Social Media & Soko', 'Online · Social Media & Market') }}</span>
                </div>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-white/75">Social Mode</span>
              </div>
              <p class="text-xs text-white/75 leading-relaxed">
                {{ t('Tazama video na vinjari bidhaa za Soko popote. Ukiwa kwenye HotBando WiFi, gusa hapa chini kufungua vifurushi na zawadi za MB.', 'Watch videos and browse Market products anywhere. When on HotBando WiFi, tap below to unlock bundles and MB rewards.') }}
              </p>
              <button
                type="button"
                class="w-full py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white flex items-center justify-center gap-2 tap-scale"
                @click="store.retrySession()"
              >
                <i class="fa-solid fa-wifi text-[11px] text-[#FF7A30]"></i>
                <span>{{ t('Kagua HotBando WiFi', 'Check HotBando WiFi') }}</span>
              </button>
            </div>

            <!-- Balance Card with live countdown (shown ONLY when on HotBando WiFi AND authenticated) -->
            <div v-if="store.onWifi && store.isLoggedIn" data-testid="settings-lifetime-card" class="balance-card rounded-3xl p-5 text-white" style="background:linear-gradient(135deg,#FF7A30 0%,#ea6a24 60%,#c25a1e 100%);box-shadow:0 10px 28px rgba(255,122,48,.28);">
              <div class="flex items-center justify-between">
                <p class="text-white/85 text-xs font-medium">{{ t('Uhai wa Intaneti', 'Internet Lifetime') }}</p>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-black/20">
                  {{ hasActiveBalance ? t('Inatumika', 'Active') : t('Salio limekwisha', 'Empty') }}
                </span>
              </div>
              <p class="text-2xl sm:text-3xl font-bold mt-1" id="remainingTime">{{ remainingTime }}</p>
              <div class="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-white/20 text-sm">
                <div>
                  <p class="text-white/75 text-xs">{{ t('Free Data (Matangazo)', 'Free Data (Ads)') }}</p>
                  <p class="font-bold" id="freeMB">{{ freeMB }} MB</p>
                </div>
                <div class="text-center">
                  <p class="text-white/75 text-xs">{{ t('Paid Data (Kifurushi)', 'Paid Data') }}</p>
                  <p class="font-bold" id="paidMB">{{ paidMB === 'Unlimited' ? t('Bila Kikomo', 'Unlimited') : `${paidMB} MB` }}</p>
                </div>
                <div class="text-right">
                  <p class="text-white/75 text-xs">{{ t('Matangazo Yaliyobaki', 'Ads Left') }}</p>
                  <p class="font-bold" id="adsRemaining">{{ adsRemaining }}</p>
                </div>
              </div>
              <p class="mt-3 pt-2.5 border-t border-white/15 text-[11px] text-white/85 flex items-center justify-between gap-2">
                <span>{{ balanceNote }}</span>
                <button type="button" class="underline font-bold shrink-0" @click="loadData({ background: false })">{{ t('Sasisha', 'Refresh') }}</button>
              </p>
            </div>

            <div class="glass-card rounded-3xl p-4 space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <p class="text-sm font-bold">{{ t('Taarifa Muhimu', 'Notifications') }}</p>
                  <p class="text-xs text-white/60">{{ t(`${notifications.length} ujumbe wa hivi karibuni`, `${notifications.length} recent messages`) }}</p>
                </div>
                <button type="button" class="tap-scale px-3 py-1.5 rounded-full bg-white/15 border border-white/20 text-xs font-bold" @click="toggleNotificationsDrawer">
                  {{ t('Fungua', 'Open') }} ({{ unreadCount }})
                </button>
              </div>

              <div class="flex items-center justify-between pt-3 border-t border-white/10">
                <div>
                  <p class="text-sm font-bold">{{ t('Lugha', 'Language') }}</p>
                  <p class="text-xs text-white/60">Kiswahili / English</p>
                </div>
                <button type="button" data-testid="settings-lang-toggle" class="tap-scale px-3.5 py-1.5 rounded-full bg-white/15 border border-white/25 text-xs font-bold" @click="toggleLanguage">
                  {{ lang === 'sw' ? 'Kiswahili' : 'English' }}
                </button>
              </div>

              <div class="flex items-center justify-between pt-3 border-t border-white/10 hb-setting-row">
                <div>
                  <p class="text-sm font-bold">{{ t('Mwonekano', 'Appearance') }}</p>
                  <p class="text-xs text-white/60">{{ t('Giza / Mwanga Mweupe', 'Dark / Premium Light') }}</p>
                </div>
                <ThemeToggle />
              </div>

              <!-- Restored Available Ads row (only when on HotBando WiFi and authenticated, when earning rewards) -->
              <div v-if="store.onWifi && store.isLoggedIn && adRewardsEnabled" class="flex items-center justify-between pt-3 border-t border-white/10">
                <div>
                  <p class="text-sm font-bold">{{ t('Matangazo Yanayopatikana', 'Available Ads') }}</p>
                  <p class="text-xs text-white/60">{{ t('Tazama matangazo upate MB bure', 'Watch ads to earn free MB') }}</p>
                </div>
                <button type="button" data-testid="see-available-ads-btn" class="tap-scale text-xs font-bold text-orange-300 px-1 underline" @click="openAdsGallery">
                  see available ads
                </button>
              </div>

              <div class="pt-3 border-t border-white/10 space-y-3">
                <!-- Logged-in customer Partnership & Content Management section -->
                <div v-if="user?.id || store.isLoggedIn" class="space-y-2.5">
                  <div class="rounded-2xl bg-white/[0.04] border border-white/15 p-3.5 space-y-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <p class="text-xs font-extrabold text-white">{{ t('Ushirika na Maudhui (Partnership)', 'Partnership & Content') }}</p>
                        <p class="text-[11px] text-white/60">
                          {{ partnerSummary
                            ? t(`Biashara: ${partnerSummary.name}`, `Business: ${partnerSummary.name}`)
                            : t('Tangaza biashara yako na uuze bidhaa Soko', 'Promote your business & sell on Soko') }}
                        </p>
                      </div>
                      <span
                        v-if="partnerSummary"
                        class="text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0"
                        :class="partnerSummary.appStatus === 'approved'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          : partnerSummary.appStatus === 'rejected'
                            ? 'bg-red-500/20 text-red-300 border border-red-400/30'
                            : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'"
                      >
                        {{ partnerStatusLabel }}
                      </span>
                    </div>

                    <div class="grid grid-cols-1 gap-2">
                      <button
                        v-if="!partnerSummary"
                        type="button"
                        data-testid="settings-apply-partnership-btn"
                        class="w-full py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white text-xs font-extrabold tap-scale flex items-center justify-center gap-2"
                        @click="openApplyPartnership"
                      >
                        <i class="fa-solid fa-handshake text-[#FF7A30]"></i>
                        <span>Apply for Partnership</span>
                      </button>

                      <button
                        type="button"
                        data-testid="settings-content-management-btn"
                        class="w-full py-2.5 px-3 rounded-xl text-white text-xs font-extrabold tap-scale flex items-center justify-center gap-2 shadow-lg"
                        style="background: linear-gradient(135deg, #FF6A00 0%, #ea6a24 100%);"
                        @click="openContentManagement"
                      >
                        <i class="fa-solid fa-layer-group"></i>
                        <span>Content Management</span>
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="settings-logout-btn"
                    :disabled="logoutBusy"
                    class="w-full py-3 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-extrabold tap-scale flex items-center justify-center gap-2 disabled:opacity-65"
                    @click="requestLogout"
                  >
                    <i class="fa-solid" :class="logoutBusy ? 'fa-circle-notch fa-spin' : 'fa-power-off'"></i>
                    <span>{{ logoutBusy ? t('Inatoka...', 'Signing out...') : t('Toka kwenye Akaunti', 'Sign Out') }}</span>
                  </button>
                </div>

                <!-- Guest Auth Buttons + Partnership Links -->
                <div v-else class="space-y-2.5">
                  <div class="grid grid-cols-2 gap-2.5">
                    <router-link
                      to="/hotspot/login"
                      data-testid="settings-login-btn"
                      class="py-3 rounded-2xl glass-orange text-white text-xs font-extrabold tap-scale flex items-center justify-center gap-1.5"
                    >
                      <i class="fa-solid fa-right-to-bracket"></i>
                      <span>{{ t('Ingia', 'Sign In') }}</span>
                    </router-link>
                    <router-link
                      to="/hotspot/signup"
                      data-testid="settings-signup-btn"
                      class="py-3 rounded-2xl bg-white/10 border border-white/25 text-white text-xs font-extrabold tap-scale flex items-center justify-center gap-1.5"
                    >
                      <i class="fa-solid fa-user-plus"></i>
                      <span>{{ t('Jisajili', 'Sign Up') }}</span>
                    </router-link>
                  </div>
                  <div class="flex items-center justify-between gap-2 pt-1 text-[11px] text-white/65">
                    <router-link to="/partner/login" data-testid="settings-partner-login-link" class="hover:text-[#FF7A30] underline font-semibold">
                      Sign in for Partnership
                    </router-link>
                    <router-link to="/partner/signup" data-testid="settings-partner-signup-link" class="hover:text-[#FF7A30] underline font-semibold">
                      Sign up for Partnership
                    </router-link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- =================== FLOATING BOTTOM NAV =================== -->
      <div class="mobile-nav-wrap absolute bottom-4 left-3.5 right-3.5 z-40">
        <nav
          id="bottomNav"
          class="glass-orange-soft rounded-full px-1.5 py-1.5 grid items-stretch relative gap-1"
          :class="navTabs.length === 3 ? 'grid-cols-3' : 'grid-cols-4'"
        >
          <div id="navIndicator" :style="navIndicatorStyle"></div>
          <button
            v-for="tab in navTabs"
            :key="tab.key"
            type="button"
            :data-nav="tab.key"
            class="nav-btn relative z-10 tap-scale flex flex-col items-center justify-center gap-1 py-2 rounded-full min-h-[54px]"
            :class="activeTab === tab.key ? 'text-white' : 'text-white/75'"
            @click="switchTab(tab.key)"
          >
            <i :class="tab.icon" class="text-sm"></i>
            <span class="text-[10.5px] leading-none text-center w-full" :class="activeTab === tab.key ? 'font-bold' : 'font-semibold'">{{ tab.label }}</span>
          </button>
        </nav>
      </div>

      <!-- =================== BACKDROP =================== -->
      <div id="backdrop" class="sheet-backdrop" :class="{ open: anySheetOpen, 'comments-backdrop': activeSheet === 'comments' }" @click="closeAllSheets"></div>

      <!-- =================== REAL DB COMMENTS SHEET (exact UX match to next_highbrid/index.html) =================== -->
      <div id="commentsSheet" class="sheet-panel glass-dark rounded-t-[32px] p-5 max-h-[70%] flex flex-col" :class="{ open: activeSheet === 'comments' }">
        <div class="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3"></div>
        <div class="flex items-center justify-between mb-3">
          <h3 id="commentsTitle" class="text-sm font-extrabold">
            {{ t('Maoni', 'Comments') }} ({{ formatShort(activeCommentAd?.comments_count ?? activeAdComments.length) }})
          </h3>
          <button type="button" class="tap-scale text-white/60 hover:text-white text-sm font-bold px-2" @click="closeAllSheets">✕</button>
        </div>

        <div ref="commentsListEl" class="flex-1 overflow-y-auto no-scrollbar space-y-3 mb-3 pr-1">
          <div v-if="commentsLoading" class="text-center py-6 text-xs text-white/60">{{ t('Inapakia maoni...', 'Loading comments...') }}</div>
          <div v-else-if="!groupedAdComments.length" class="text-center py-8 text-xs text-white/60">{{ t('Bado hakuna maoni. Kuwa wa kwanza kuchangia!', 'No comments yet. Be the first to comment!') }}</div>

          <div v-for="c in groupedAdComments" :key="c.id" class="flex items-start gap-2.5">
            <div class="w-8 h-8 rounded-full glass-orange flex items-center justify-center text-[10px] font-bold shrink-0 text-white">
              {{ String(c.author || 'U').trim().charAt(0).toUpperCase() || 'U' }}
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-[11px] font-bold text-white/75 truncate">
                @{{ c.author }}
                <span class="font-normal text-[10px] text-white/40 ml-1.5">{{ formatCommentTime(c.created_at) }}</span>
              </p>
              <p class="text-xs text-white/95 leading-relaxed break-words mt-0.5">{{ c.text }}</p>
              <div class="flex items-center gap-4 mt-1.5 text-[10px] text-white/50">
                <button type="button" class="font-semibold hover:text-white" @click="openInlineReply(c)">{{ t('Jibu', 'Reply') }}</button>
                <button
                  v-if="c.replies.length"
                  type="button"
                  class="font-semibold text-orange-200/90"
                  @click="toggleCommentReplies(c.id)"
                >
                  {{ isRepliesExpanded(c.id) ? t('Ficha', 'Hide') : t('Ona', 'View') }} {{ c.replies.length }} {{ c.replies.length === 1 ? t('jibu', 'reply') : t('majibu', 'replies') }}
                </button>
              </div>

              <!-- Inline Reply Input matching next_highbrid/index.html -->
              <div v-if="replyingToCommentId === c.id" class="flex items-center gap-2 mt-2">
                <input
                  ref="replyInputEl"
                  v-model="inlineReplyText"
                  type="text"
                  maxlength="240"
                  :placeholder="t(`Mjibu @${c.author}...`, `Reply to @${c.author}...`)"
                  class="flex-1 min-w-0 bg-white/[0.07] border border-white/10 rounded-full px-3 py-2 text-[11px] text-white placeholder-white/45 outline-none"
                  @keyup.enter="submitInlineReply(c)"
                />
                <button
                  type="button"
                  :disabled="commentBusy"
                  class="text-[11px] font-bold text-orange-300 px-1 disabled:opacity-50"
                  @click="submitInlineReply(c)"
                >
                  {{ commentBusy ? '...' : t('Tuma', 'Send') }}
                </button>
              </div>

              <!-- Expandable Replies Thread -->
              <div v-if="c.replies.length && isRepliesExpanded(c.id)" class="mt-2 ml-1 pl-3 border-l border-white/10 space-y-2.5">
                <div v-for="rep in c.replies" :key="rep.id" class="flex items-start gap-2.5 reply-comment">
                  <div class="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-[10px] font-bold shrink-0 text-white">
                    {{ String(rep.author || 'U').trim().charAt(0).toUpperCase() || 'U' }}
                  </div>
                  <div class="flex-1 min-w-0">
                    <p class="text-[11px] font-bold text-white/75 truncate">
                      @{{ rep.author }}
                      <span class="font-normal text-[10px] text-white/40 ml-1.5">{{ formatCommentTime(rep.created_at) }}</span>
                    </p>
                    <p class="text-xs text-white/95 leading-relaxed break-words mt-0.5">{{ rep.text }}</p>
                    <div class="flex items-center gap-4 mt-1.5 text-[10px] text-white/50">
                      <button type="button" class="font-semibold hover:text-white" @click="openInlineReply(c, rep.author)">{{ t('Jibu', 'Reply') }}</button>
                    </div>
                  </div>
                  <button
                    type="button"
                    :aria-label="commentLikesMap[rep.id] ? 'Unlike comment' : 'Like comment'"
                    class="tap-scale flex flex-col items-center gap-0.5 px-1 text-[10px]"
                    :class="commentLikesMap[rep.id] ? 'text-[#FF6B73]' : 'text-white/45'"
                    @click="toggleCommentLocalLike(rep)"
                  >
                    <i class="fa-heart text-[13px]" :class="commentLikesMap[rep.id] ? 'fa-solid' : 'fa-regular'"></i>
                    <span>{{ commentLikesMap[rep.id] ? 1 : '' }}</span>
                  </button>
                </div>
              </div>
            </div>
            <button
              type="button"
              :aria-label="commentLikesMap[c.id] ? 'Unlike comment' : 'Like comment'"
              class="tap-scale flex flex-col items-center gap-0.5 px-1 text-[10px]"
              :class="commentLikesMap[c.id] ? 'text-[#FF6B73]' : 'text-white/45'"
              @click="toggleCommentLocalLike(c)"
            >
              <i class="fa-heart text-[13px]" :class="commentLikesMap[c.id] ? 'fa-solid' : 'fa-regular'"></i>
              <span>{{ commentLikesMap[c.id] ? 1 : '' }}</span>
            </button>
          </div>
        </div>

        <div v-if="!store.isLoggedIn" class="mb-2 flex items-center justify-between gap-2 rounded-xl bg-[#FF7A30]/12 border border-[#FF7A30]/30 px-3 py-2 text-[11px]">
          <span class="text-white/80">{{ t('Ingia au jisajili uweze kuandika maoni:', 'Sign in or register to comment:') }}</span>
          <div class="flex items-center gap-1.5 shrink-0">
            <router-link to="/hotspot/login" class="px-2.5 py-1 rounded-lg glass-orange text-white font-bold">{{ t('Ingia', 'Sign In') }}</router-link>
            <router-link to="/hotspot/signup" class="px-2.5 py-1 rounded-lg bg-white/15 border border-white/20 text-white font-bold">{{ t('Jisajili', 'Sign Up') }}</router-link>
          </div>
        </div>

        <div class="flex items-center gap-2 pt-2 border-t border-white/10">
          <div class="w-8 h-8 rounded-full glass-orange flex items-center justify-center text-[10px] font-bold shrink-0 text-white">
            {{ userInitials.charAt(0) }}
          </div>
          <input
            ref="commentInputEl"
            v-model="newCommentText"
            type="text"
            :placeholder="t('Andika maoni yako...', 'Add a vibe comment...')"
            class="flex-1 min-w-0 bg-white/10 border border-white/15 rounded-full px-3.5 py-2.5 text-xs text-white placeholder-white/50 outline-none"
            @keyup.enter="postAdComment"
          />
          <button type="button" data-testid="comment-submit-btn" :disabled="commentBusy" class="tap-scale glass-orange px-3.5 py-2.5 rounded-full text-xs font-extrabold disabled:opacity-50" @click="postAdComment">
            {{ commentBusy ? '...' : t('Tuma', 'Post') }}
          </button>
        </div>
      </div>

      <!-- =================== RESTORED ADS GALLERY / PLAYER SHEET (#adsGallerySheet matching UI_UX-DESIGN/next_highbrid/index.html) =================== -->
      <div id="adsGallerySheet" class="sheet-panel bg-[#0a0a0f] flex flex-col" :class="{ open: activeSheet === 'ads' }" style="height:100%;max-height:100%;border-radius:0;">
        <div class="ads-gallery-header px-4 pt-10 pb-3 flex items-center justify-between border-b border-white/10 bg-[#0a0a0f]/95 backdrop-blur sticky top-0 z-20">
          <button type="button" class="tap-scale w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center" @click="galleryView === 'grid' ? closeAllSheets() : backToGalleryGrid()">
            <i class="fa-solid fa-chevron-left"></i>
          </button>
          <div class="text-center flex-1">
            <p class="text-[10px] uppercase tracking-widest text-orange-300/90 font-semibold">Ads</p>
            <h2 class="text-lg font-extrabold text-white">Pata MB bure</h2>
          </div>
          <button type="button" class="tap-scale w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center" @click="closeAllSheets">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto smooth-scroll no-scrollbar pb-8" id="adsGalleryBody">
          <!-- SPONSOR PROFILE VIEW (exact match to next_highbrid/index.html #adsProfileView) -->
          <div v-if="galleryView === 'profile' && gallerySponsorProfile">
            <div class="p-4">
              <div class="flex items-center gap-4">
                <div class="w-20 h-20 rounded-full bg-gradient-to-br from-[#FF7A30] to-[#8b5cf6] flex items-center justify-center text-2xl font-extrabold text-white border-2 border-white/10 shrink-0">
                  {{ gallerySponsorProfile.avatar }}
                </div>
                <div class="flex-1 min-w-0">
                  <h3 class="text-white font-extrabold text-lg truncate">@{{ gallerySponsorProfile.name }}</h3>
                  <p class="text-xs text-white/60 mt-1">Official HotBando sponsor offers</p>
                  <div class="flex gap-4 mt-3 text-xs text-white/70">
                    <span><b class="text-white">{{ gallerySponsorAds.length }}</b> posts</span>
                    <span><b class="text-white">{{ gallerySponsorProfile.views }}</b> total views</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="px-1">
              <p class="px-3 pb-2 text-xs font-semibold text-white/60">Videos &amp; Banners</p>
              <div class="grid grid-cols-3 gap-1">
                <button
                  v-for="ad in gallerySponsorAds"
                  :key="ad.id"
                  type="button"
                  class="ads-tile relative aspect-square overflow-hidden bg-[#111118] group"
                  @click="playGalleryAd(ad)"
                >
                  <video v-if="ad.is_video && ad.video_url" :src="resolveMediaUrl(ad.video_url)" muted preload="none" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"></video>
                  <img v-else-if="ad.image_url" :src="resolveMediaUrl(ad.image_url)" :alt="ad.title" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition" />
                  <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10"></div>
                  <div class="absolute top-1.5 left-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/55 text-white">{{ ad.is_video ? 'Video' : 'Banner' }}</div>
                  <div class="absolute bottom-1.5 left-1.5 right-1.5 flex items-end justify-between gap-1">
                    <span class="text-[9px] text-white/90 truncate">{{ formatDurationLabel(ad.duration) }}</span>
                    <span class="text-[9px] text-white font-semibold"><i class="fa-solid fa-play mr-0.5"></i>{{ ad.reward_mb || 15 }} MB</span>
                  </div>
                </button>
              </div>
            </div>
            <div class="p-4">
              <button type="button" class="text-sm text-orange-300 font-semibold" @click="backToGalleryGrid">
                <i class="fa-solid fa-arrow-left mr-2"></i>Back to ads
              </button>
            </div>
          </div>

          <!-- COMPACT GALLERY PLAYER VIEW (exact match to next_highbrid/index.html #adsPlayerView) -->
          <div v-else-if="galleryView === 'player' && galleryAd">
            <div class="ads-compact-player mx-4 mt-4 rounded-2xl overflow-hidden bg-black aspect-[9/14] max-h-[58vh] flex items-center justify-center relative">
              <video
                v-if="galleryAd.is_video && galleryAd.video_url"
                ref="galleryVideoEl"
                :src="resolveMediaUrl(galleryAd.video_url)"
                class="w-full h-full object-contain"
                autoplay
                :muted="feedMuted"
                playsinline
                webkit-playsinline
                preload="auto"
                controls
                @loadedmetadata="onGalleryVideoMetadata"
                @timeupdate="onGalleryVideoProgress"
                @ended="onGalleryMediaEnded"
              ></video>
              <img
                v-else-if="galleryAd.image_url"
                :src="resolveMediaUrl(galleryAd.image_url)"
                :alt="galleryAd.title"
                class="w-full h-full object-contain"
              />
              <div v-else class="p-6 text-center text-white/75 text-sm">
                <i class="fa-solid fa-bullhorn text-3xl text-orange-300 mb-3 block"></i>
                <p>{{ galleryAd.title }}</p>
              </div>

              <div
                data-testid="gallery-watch-ratio"
                class="pointer-events-none absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold tabular-nums backdrop-blur-md border"
                :class="galleryReadyToClaim ? 'bg-emerald-600/85 border-emerald-300/60 text-white' : 'bg-black/70 border-white/20 text-white/95'"
              >
                <i class="fa-solid text-[10px]" :class="galleryReadyToClaim ? 'fa-circle-check text-emerald-100' : 'fa-clock text-orange-300'"></i>
                <span>{{ galleryWatchedClamped }}s / {{ galleryTargetSeconds }}s · {{ galleryProgressPct }}%</span>
              </div>

              <div class="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/85 to-transparent">
                <button type="button" class="flex items-center gap-2 mb-2" @click="openGallerySponsorProfile(galleryAd)">
                  <div class="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center text-sm font-bold border border-white/20 text-white">
                    {{ sponsorInitial(galleryAd) }}
                  </div>
                  <span class="text-white font-bold text-sm">@{{ sponsorDisplayName(galleryAd) }}</span>
                </button>
                <p class="text-white font-semibold text-sm">{{ galleryAd.title }}</p>
                <p v-if="galleryAd.description" class="text-white/70 text-xs mt-1">{{ galleryAd.description }}</p>
              </div>
            </div>

            <div class="mx-4 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-4 space-y-3">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="text-sm font-semibold text-white">Earn free data</p>
                  <p class="text-xs text-white/60 tabular-nums">
                    {{ galleryAd.is_video ? 'Video' : 'Banner' }} · {{ galleryWatchedClamped }}s / {{ galleryTargetSeconds }}s ({{ galleryProgressPct }}%)
                  </p>
                </div>
                <span class="bg-[#FF7A30]/10 text-[#FF7A30] text-xs font-bold px-2.5 py-1.5 rounded-full flex-shrink-0">
                  <i class="fa-solid fa-database mr-1"></i> {{ galleryAd.reward_mb || 15 }} MB
                </span>
              </div>

              <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div class="h-full bg-emerald-500 transition-all duration-300" :style="{ width: galleryProgressPct + '%' }"></div>
              </div>

              <!-- Green button appears & shakes ONLY after the ad finishes watching (rewatch shows Watched already without earning) -->
              <div
                v-if="galleryAd.watched_already || galleryWindow.cooldownActive"
                data-testid="gallery-watched-already-note"
                class="rounded-xl bg-white/10 border border-white/15 px-3 py-3 text-center space-y-1"
              >
                <p class="text-xs font-extrabold text-orange-300">Watched already (0 MB)</p>
                <p class="text-[11px] text-white/75 leading-relaxed">
                  {{ galleryWindow.preparingMessage || 'We are preparing some new ads for you on the way, wait for a few minutes.' }}
                </p>
              </div>
              <div v-else-if="!galleryReadyToClaim" class="text-center text-xs text-white/75 py-2 tabular-nums">
                {{ t('Tazama tangazo', 'Keep watching') }} · {{ galleryWatchedClamped }}s / {{ galleryTargetSeconds }}s ({{ galleryProgressPct }}%)
              </div>
              <button
                v-else
                type="button"
                data-testid="gallery-green-claim-btn"
                class="w-full text-white font-extrabold py-3.5 rounded-xl tap-scale disabled:opacity-70 transition-all duration-150"
                :class="galleryClaimed ? 'bg-emerald-700 border border-emerald-300/60' : 'hb-btn-shake bg-emerald-600 hover:bg-emerald-500 border border-emerald-300/70 ring-4 ring-emerald-400/50'"
                :disabled="galleryCompleting || galleryClaimed"
                @click="claimGalleryReward"
              >
                <i class="fa-solid mr-2" :class="galleryCompleting ? 'fa-circle-notch fa-spin' : 'fa-circle-check'"></i>
                {{
                  galleryCompleting
                    ? t('Inapokea zawadi...', 'Claiming reward...')
                    : galleryClaimed
                      ? t(`+${galleryAd.reward_mb || 15} MB Imepokelewa ✓`, `+${galleryAd.reward_mb || 15} MB Claimed ✓`)
                      : t(`Bonyeza Hapa Kupata +${galleryAd.reward_mb || 15} MB`, `Tap Here to Claim +${galleryAd.reward_mb || 15} MB`)
                }}
              </button>

              <p v-if="galleryMsg" class="text-sm p-3 rounded-xl" :class="galleryErr ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'">
                {{ galleryMsg }}
              </p>
            </div>

            <p v-if="galleryMoreAds.length" class="px-4 pt-5 pb-2 text-sm font-semibold text-white">More from this account</p>
            <div v-if="galleryMoreAds.length" class="grid grid-cols-3 gap-1 px-1">
              <button
                v-for="mAd in galleryMoreAds"
                :key="mAd.id"
                type="button"
                class="ads-tile relative aspect-square overflow-hidden bg-[#111118] group"
                @click="playGalleryAd(mAd)"
              >
                <video v-if="mAd.is_video && mAd.video_url" :src="resolveMediaUrl(mAd.video_url)" muted preload="metadata" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"></video>
                <img v-else-if="mAd.image_url" :src="resolveMediaUrl(mAd.image_url)" :alt="mAd.title" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition" />
                <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10"></div>
                <div class="absolute top-1.5 left-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/55 text-white">{{ mAd.is_video ? 'Video' : 'Banner' }}</div>
                <div class="absolute bottom-1.5 left-1.5 right-1.5 flex items-end justify-between gap-1">
                  <span class="text-[9px] text-white/90 truncate">{{ formatDurationLabel(mAd.duration) }}</span>
                  <span class="text-[9px] text-white font-semibold"><i class="fa-solid fa-play mr-0.5"></i>{{ mAd.reward_mb || 15 }} MB</span>
                </div>
              </button>
            </div>

            <div class="p-4">
              <button type="button" class="text-sm text-orange-300 font-semibold" @click="backToGalleryGrid">
                <i class="fa-solid fa-arrow-left mr-2"></i>Back to all ads
              </button>
            </div>
          </div>

          <!-- ADS HOME GRID / LIST VIEW (exact match to next_highbrid/index.html #adsHomeView) -->
          <div v-else>
            <div class="mx-3 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-xl p-2.5 flex items-center justify-between">
              <div>
                <p class="text-xs font-semibold text-white">Ads Watched Today</p>
                <p class="text-[10px] text-white/50">Wave cap &lt;500MB · Zilizobaki: {{ galleryUnwatchedCount }}</p>
              </div>
              <p class="text-lg font-bold text-purple-400">{{ galleryAdsWatched }}</p>
            </div>

            <div
              v-if="galleryAllWatched || galleryWindow.cooldownActive || galleryWindow.preparingMessage"
              data-testid="ads-preparing-banner"
              class="mx-3 mt-2.5 rounded-xl bg-[#FF7A30]/15 border border-[#FF7A30]/35 px-3 py-2.5 text-xs text-orange-100 flex items-start gap-2.5"
            >
              <i class="fa-solid fa-hourglass-half text-orange-300 mt-0.5 shrink-0"></i>
              <div class="min-w-0 flex-1">
                <p class="font-bold text-orange-200">
                  {{ galleryWindow.preparingMessage || 'We are preparing some new ads for you on the way, wait for a few minutes.' }}
                </p>
                <p v-if="galleryWindow.cooldownSeconds > 0" class="text-[10px] text-orange-200/80 mt-0.5">
                  Unaweza kuendelea kutazama matangazo yaliyo alama ya <b>Watched already</b> bila malipo ya MB hadi awamu mpya itakapofika.
                </p>
              </div>
            </div>

            <div class="px-3 pt-2.5 flex items-center gap-1.5">
              <div class="flex-1 min-w-0 flex items-center gap-1.5 bg-white/5 border border-white/10 rounded-lg px-2 py-1.5">
                <i class="fa-solid fa-magnifying-glass text-white/40 text-[10px]"></i>
                <input v-model="gallerySearch" type="text" placeholder="Search ads..." class="bg-transparent outline-none w-full min-w-0 text-[10px] text-white placeholder-white/40" />
              </div>
              <select v-model="galleryCategory" class="bg-white/5 border border-white/10 rounded-lg px-1.5 py-1.5 text-[10px] text-white outline-none max-w-[82px]">
                <option value="all">All</option>
                <option value="video">Video</option>
                <option value="image">Banner</option>
              </select>
              <button
                type="button"
                data-testid="ads-view-toggle-btn"
                class="tap-scale shrink-0 w-7 h-7 rounded-lg bg-white/5 border border-white/10 text-white/80 flex items-center justify-center text-[10px]"
                title="Switch view"
                @click="galleryListMode = !galleryListMode"
              >
                <i class="fa-solid" :class="galleryListMode ? 'fa-table-cells' : 'fa-list'"></i>
              </button>
            </div>

            <p class="px-3 pt-3 pb-1.5 text-xs font-semibold text-white">
              Available Ads ({{ filteredGalleryAds.length.toLocaleString() }})
            </p>

            <div v-if="galleryLoading" class="p-6 text-center text-xs text-white/60">Inapakia matangazo...</div>
            <div v-else-if="!filteredGalleryAds.length" class="col-span-full text-xs text-orange-200/85 py-8 px-4 text-center space-y-2">
              <i class="fa-solid fa-hourglass-half text-2xl text-orange-300 block mx-auto"></i>
              <p class="font-bold">{{ galleryWindow.preparingMessage || 'We are preparing some new ads for you on the way, wait for a few minutes.' }}</p>
            </div>

            <!-- GRID VIEW (exact 3-col / 4-col desktop square cards) -->
            <div v-else-if="!galleryListMode" data-testid="ads-grid-view" class="ads-grid grid grid-cols-3 gap-1 px-1">
              <button
                v-for="ad in visibleGalleryAds"
                :key="ad.id"
                type="button"
                class="ads-tile relative aspect-square overflow-hidden bg-[#111118] group text-left"
                @click="playGalleryAd(ad)"
              >
                <video v-if="ad.is_video && ad.video_url" :src="resolveMediaUrl(ad.video_url)" muted preload="none" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"></video>
                <img v-else-if="ad.image_url" :src="resolveMediaUrl(ad.image_url)" :alt="ad.title" class="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition" />
                <div v-else class="w-full h-full bg-gradient-to-br from-[#F08A4B]/30 via-[#1a0d07] to-purple-900/40 flex items-center justify-center">
                  <i class="fa-solid fa-play text-xl text-white/80"></i>
                </div>
                <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10"></div>
                <div class="absolute top-1.5 left-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/55 text-white">
                  {{ ad.is_video ? 'Video' : 'Banner' }}
                </div>
                <div v-if="ad.watched_already" class="absolute top-1.5 right-1.5 text-[8px] font-extrabold px-1.5 py-0.5 rounded bg-white/25 text-white backdrop-blur-sm">
                  Watched already
                </div>
                <div class="absolute bottom-1.5 left-1.5 right-1.5 flex items-end justify-between gap-1">
                  <span class="text-[9px] text-white/90 truncate">{{ sponsorDisplayName(ad) }}</span>
                  <span class="text-[9px] text-white font-semibold shrink-0">
                    <i class="fa-solid fa-play mr-0.5"></i>{{ ad.watched_already ? '0 MB' : `${ad.reward_mb || 15} MB` }}
                  </span>
                </div>
              </button>
            </div>

            <!-- LIST VIEW (exact card layout matching renderAdsList in next_highbrid/index.html) -->
            <div v-else data-testid="ads-list-view" class="px-3 space-y-2">
              <div
                v-for="ad in visibleGalleryAds"
                :key="ad.id"
                class="bg-[#111118] border border-[#1e1e2a] rounded-xl p-2 flex gap-2 cursor-pointer"
                @click="playGalleryAd(ad)"
              >
                <div class="relative w-20 h-14 rounded-lg overflow-hidden flex-shrink-0 bg-[#0d0d14]">
                  <video v-if="ad.is_video && ad.video_url" :src="resolveMediaUrl(ad.video_url)" muted preload="none" class="w-full h-full object-cover"></video>
                  <img v-else-if="ad.image_url" :src="resolveMediaUrl(ad.image_url)" :alt="ad.title" class="w-full h-full object-cover" />
                  <div v-else class="w-full h-full flex items-center justify-center"><i class="fa-solid fa-play text-xs text-white/60"></i></div>
                  <span class="absolute bottom-1 right-1 bg-black/70 text-white text-[9px] px-1 rounded">{{ formatDurationLabel(ad.duration) }}</span>
                </div>
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" class="text-[10px] text-orange-300 font-semibold hover:underline" @click.stop="openGallerySponsorProfile(ad)">
                      @{{ sponsorDisplayName(ad) }}
                    </button>
                    <span class="bg-[#FF7A30]/10 text-[#FF7A30] text-[9px] font-semibold px-1 py-0.5 rounded">{{ ad.is_video ? 'Video' : 'Banner' }}</span>
                    <span v-if="ad.watched_already" class="bg-white/15 text-white/90 text-[9px] font-bold px-1.5 py-0.5 rounded">Watched already</span>
                  </div>
                  <p class="text-xs font-semibold text-white truncate mt-0.5">{{ ad.title }}</p>
                  <p v-if="ad.description" class="text-[10px] text-white/50 mt-0.5 truncate">{{ ad.description }}</p>
                  <p class="text-[10px] text-white/60 mt-0.5">
                    <span v-if="ad.watched_already" class="text-white/55">Watched already · Rewatch without MB</span>
                    <span v-else>Earn <span class="text-orange-300 font-semibold">{{ ad.reward_mb || 15 }} MB</span> free</span>
                  </p>
                </div>
              </div>
            </div>

            <div v-if="visibleGalleryAds.length < filteredGalleryAds.length" class="px-3 pt-3 pb-5 text-center">
              <button type="button" class="tap-scale px-4 py-2 rounded-lg border border-white/15 bg-white/[0.05] text-[11px] font-semibold text-white/80" @click="galleryVisibleCount += 48">
                Load more · {{ Math.min(filteredGalleryAds.length - visibleGalleryAds.length, 48) }} more
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- =================== REAL CLICKPESA BUY SHEET =================== -->
      <div id="buySheet" class="sheet-panel glass-dark rounded-t-[32px] p-6" :class="{ open: activeSheet === 'buy' }">
        <div class="w-10 h-1 rounded-full bg-white/25 mx-auto mb-4"></div>
        <div class="flex items-start justify-between mb-3">
          <div>
            <h3 class="text-lg font-extrabold">{{ buyTarget?.name }} — TSh {{ formatPrice(buyTarget?.price) }}</h3>
            <p class="text-xs text-white/70 mt-0.5">{{ t('Malipo ya haraka kupitia M-Pesa, Mixx/Tigo Pesa, Airtel Money, au HaloPesa.', 'Fast mobile payment via M-Pesa, Mixx/Tigo Pesa, Airtel Money, or HaloPesa.') }}</p>
          </div>
          <button type="button" class="text-white/60 px-2" @click="closeAllSheets">✕</button>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-xs text-white/75 mb-1.5 font-medium">{{ t('Namba ya simu ya kulipia', 'Mobile money number') }}</label>
            <input
              v-model="buyPhone"
              type="tel"
              inputmode="numeric"
              placeholder="07XXXXXXXX"
              class="w-full bg-white/10 border border-white/20 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#F08A4B]"
              @input="buyQuote = null"
            />
          </div>

          <div v-if="buyQuote" class="bg-white/5 border border-white/10 rounded-2xl p-3 text-xs space-y-1">
            <div class="flex justify-between"><span class="text-white/65">{{ t('Kifurushi', 'Package') }}</span><span class="font-bold">TSh {{ formatPrice(buyQuote.amount) }}</span></div>
            <div class="flex justify-between"><span class="text-white/65">{{ t('Ada', 'Fee') }}</span><span class="font-bold">TSh {{ formatPrice(buyQuote.fee) }}</span></div>
            <div class="flex justify-between pt-1 border-t border-white/10"><span class="text-white/80 font-bold">{{ t('Jumla', 'Total') }}</span><span class="font-black text-orange-300">TSh {{ formatPrice(buyQuote.total) }}</span></div>
          </div>

          <p v-if="buyMsg" class="text-xs px-3 py-2 rounded-xl" :class="buyErr ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'">
            {{ buyMsg }}
          </p>

          <button
            type="button"
            class="tap-scale w-full cta-shimmer glass-orange py-3.5 rounded-2xl font-extrabold text-sm"
            :disabled="buyBusy"
            @click="startPackagePurchase"
          >
            {{ buyBusy ? t('Inaendelea...', 'Processing...') : (buyQuote ? t('Tuma Push USSD Sasa', 'Send USSD Push Now') : t('Endelea', 'Continue')) }}
          </button>
        </div>
      </div>

      <!-- =================== SOKO REAL ORDER CART SHEET =================== -->
      <div id="cartSheet" class="sheet-panel glass-dark rounded-t-[32px] p-6 max-h-[78%] flex flex-col" :class="{ open: activeSheet === 'cart' }">
        <div class="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3"></div>
        <div class="flex items-center justify-between mb-3">
          <div>
            <h3 class="text-base font-extrabold">Kikapu Chako cha Soko</h3>
            <p class="text-[11px] text-white/55">Kila oda inakupa zawadi ya MB + muda wa intaneti</p>
          </div>
          <button type="button" class="tap-scale text-white/60 text-sm font-bold px-2" @click="closeAllSheets">✕</button>
        </div>
        <div class="flex-1 overflow-y-auto no-scrollbar space-y-2.5 mb-4">
          <div v-if="!cart.length" class="text-center py-6 text-xs text-white/60">Kikapu chako kiko wazi.</div>
          <div v-for="ci in cart" :key="ci.id" class="glass-card rounded-2xl p-3 flex items-center justify-between gap-2">
            <div>
              <p class="text-xs font-bold">{{ ci.name }}</p>
              <p class="text-[11px] text-orange-300 font-bold">TSh {{ formatPrice(ci.price * ci.qty) }}</p>
              <p v-if="ci.bonus_mb || ci.bonus_minutes" class="text-[10px] text-emerald-300">
                +{{ (ci.bonus_mb || 0) * ci.qty }}MB + {{ (ci.bonus_minutes || 0) * ci.qty }}m
              </p>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" class="w-6 h-6 rounded-full bg-white/15 text-xs font-bold" @click="changeCartQty(ci.id, -1)">-</button>
              <span class="text-xs font-bold">{{ ci.qty }}</span>
              <button type="button" class="w-6 h-6 rounded-full bg-white/15 text-xs font-bold" @click="changeCartQty(ci.id, 1)">+</button>
            </div>
          </div>
        </div>
        <div class="border-t border-white/10 pt-3 space-y-2">
          <div class="flex items-center justify-between text-sm">
            <span class="text-white/65">Jumla</span>
            <span class="font-bold">TSh {{ formatPrice(cartSubtotal) }}</span>
          </div>
          <div v-if="sokoOrderMsg" class="text-xs px-3 py-2 rounded-xl" :class="sokoOrderErr ? 'bg-red-500/15 text-red-300' : 'bg-emerald-500/15 text-emerald-300'">
            {{ sokoOrderMsg }}
          </div>
          <!-- Buying requires authentication: Sign In or Register First -->
          <div
            v-if="!store.isLoggedIn"
            data-testid="soko-auth-required-box"
            class="rounded-2xl bg-[#FF7A30]/12 border border-[#FF7A30]/35 p-3 space-y-2.5"
          >
            <p class="text-[11px] text-white/85 leading-relaxed">
              {{ t('Unaweza kuangalia bidhaa zote bure. Ili kuanza kununua, ingia au jisajili kwanza.', 'You can browse all products freely. To start buying, sign in or register first.') }}
            </p>
            <div class="grid grid-cols-2 gap-2">
              <router-link
                to="/hotspot/login"
                data-testid="soko-login-btn"
                class="py-2.5 rounded-xl glass-orange text-white text-xs font-extrabold text-center tap-scale"
              >
                {{ t('Ingia', 'Sign In') }}
              </router-link>
              <router-link
                to="/hotspot/signup"
                data-testid="soko-signup-btn"
                class="py-2.5 rounded-xl bg-white/15 border border-white/25 text-white text-xs font-extrabold text-center tap-scale"
              >
                {{ t('Jisajili Kwanza', 'Register First') }}
              </router-link>
            </div>
          </div>
          <div v-else class="flex gap-2 pt-1">
            <button type="button" class="tap-scale flex-1 bg-white/10 border border-white/15 py-3 rounded-2xl font-semibold text-sm" @click="cart = []">{{ t('Futa', 'Clear') }}</button>
            <button type="button" :disabled="sokoOrderBusy || !cart.length" class="tap-scale flex-[2] cta-shimmer glass-orange py-3 rounded-2xl font-extrabold text-sm disabled:opacity-50" @click="submitSokoOrder">
              {{ sokoOrderBusy ? t('Inahifadhi...', 'Saving...') : t('Kamilisha Oda & Pata MB', 'Complete Order & Earn MB') }}
            </button>
          </div>
        </div>
      </div>

      <!-- =================== NOTIFICATIONS SHEET =================== -->
      <div id="notifSheet" class="sheet-panel glass-dark rounded-t-[32px] p-5 max-h-[70%] flex flex-col" :class="{ open: activeSheet === 'notifications' }">
        <div class="w-10 h-1 rounded-full bg-white/25 mx-auto mb-3"></div>
        <div class="flex items-center justify-between mb-3">
          <h3 class="text-sm font-extrabold">{{ t('Taarifa Muhimu', 'Notifications') }}</h3>
          <button type="button" class="text-white/60 text-sm font-bold px-2" @click="closeAllSheets">✕</button>
        </div>
        <div class="flex-1 overflow-y-auto no-scrollbar space-y-2.5">
          <div v-if="!notifications.length" class="text-center py-6 text-xs text-white/60">{{ t('Hakuna taarifa mpya kwa sasa.', 'No new notifications.') }}</div>
          <div v-for="n in notifications" :key="n.id" class="glass-card rounded-2xl p-3 space-y-1">
            <div class="flex items-center justify-between">
              <p class="text-xs font-extrabold text-orange-300">{{ n.title }}</p>
              <span class="text-[10px] text-white/50">{{ n.is_read ? t('Imesomwa', 'Read') : t('Mpya', 'New') }}</span>
            </div>
            <p class="text-xs text-white/85 leading-relaxed">{{ n.message }}</p>
          </div>
        </div>
      </div>

      <!-- Sign Out Confirmation Popup Card -->
      <div
        v-if="showLogoutConfirm"
        data-testid="logout-confirm-modal"
        class="fixed inset-0 z-[150] bg-black/75 backdrop-blur-sm flex items-center justify-center p-5"
        @click.self="showLogoutConfirm = false"
      >
        <div class="w-full max-w-xs rounded-3xl p-5 bg-[#16100c] border border-white/20 shadow-2xl text-white space-y-4">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-300 flex items-center justify-center shrink-0">
              <i class="fa-solid fa-power-off"></i>
            </div>
            <div>
              <h3 class="text-sm font-extrabold">{{ t('Toka kwenye Akaunti?', 'Sign out of account?') }}</h3>
              <p class="text-[11px] text-white/65 leading-snug">{{ t('Utahitaji kuingia tena ili kutumia akaunti yako.', 'You will need to sign in again to access your account.') }}</p>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              data-testid="logout-cancel-btn"
              class="py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white tap-scale"
              @click="showLogoutConfirm = false"
            >
              {{ t('Ghairi', 'Cancel') }}
            </button>
            <button
              type="button"
              data-testid="logout-confirm-btn"
              class="py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-extrabold text-white tap-scale"
              @click="confirmLogout"
            >
              {{ t('Ndio, Toka', 'Sign Out') }}
            </button>
          </div>
        </div>
      </div>

      <!-- Real ClickPesa Checkout Modal -->
      <PesapalCheckoutModal
        :show="showCheckout"
        :checkoutUrl="checkoutUrl"
        :orderTrackingId="checkoutTracking"
        :amount="checkoutAmount"
        :providerFee="checkoutFee"
        :totalAmount="checkoutTotal"
        statusEndpointBase="/api/clickpesa/status"
        title="Kamilisha Malipo — HotBando"
        @completed="onCheckoutCompleted"
        @failed="onCheckoutFailed"
        @close="closeCheckout"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useHotspotStore } from '../../stores/hotspot'
import { apiGet, apiPost, hotspotGet, hotspotPost } from '../../api/client'
import PesapalCheckoutModal from '../../components/PesapalCheckoutModal.vue'
import MandatoryInstallGate from '../../components/MandatoryInstallGate.vue'
import ThemeToggle from '../../components/ThemeToggle.vue'
import { useHotspotI18n } from '../../utils/hotspotI18n'

const router = useRouter()
const store = useHotspotStore()
const { lang, toggleLanguage: toggleSharedLang, formatRemainingLifetime } = useHotspotI18n()

// Core dashboard state (synced strictly from backend)
const loading = ref(false)
const hasLoaded = ref(true)
const loadError = ref(null)
const user = ref(null)
const remainingSeconds = ref(0)
const paidActive = ref(false)
const hasActiveBalance = ref(false)
const freeMB = ref('0.00')
const paidMB = ref('0.00')
const adsRemaining = ref(0)
const remainingTime = computed(() =>
  formatRemainingLifetime(remainingSeconds.value, {
    paidActive: paidActive.value,
    freeMB: Number(freeMB.value || 0)
  })
)
const balanceSource = ref('account_balance')
const balanceSyncedAt = ref(null)
const balanceFreshness = ref('unverified')
const pillBumped = ref(false)

// Router connection state
const connected = ref(false)
const connectionStatusKnown = ref(false)
const connBusy = ref(false)
const connMsg = ref('')
const connError = ref(false)

function readCachedJson(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return []
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// Social Feed Recommended Ads state (real MySQL data only; instant hydration from cache)
const activeSubTab = ref('foryou')
const feedLoading = ref(false)
const feedAds = ref(readCachedJson('hb_app_cache_feed'))
const recommendationWindow = ref({ capMB: 500, earnedMB: 0, remainingMB: 500, cooldownActive: false, cooldownSeconds: 0 })
const cooldownSecondsLeft = ref(0)
const activeCommentAd = ref(null)
const activeAdComments = ref([])
const commentsLoading = ref(false)
const commentBusy = ref(false)
const newCommentText = ref('')
const replyTargetAuthor = ref('')
const replyingToCommentId = ref(null)
const inlineReplyText = ref('')
const expandedCommentReplies = ref({})
const commentLikesMap = ref({})
const commentInputEl = ref(null)
const replyInputEl = ref(null)
const commentsListEl = ref(null)
const floatingHearts = ref([])
const searchInputEl = ref(null)
const feedScrollerEl = ref(null)
const activeFeedIndex = ref(0)
const ctaBusyId = ref(null)
const feedClaimBusyId = ref(null)
const feedClaimedIds = ref({})
const feedWatchStarted = ref({})
const feedWatchStartedAt = ref({})
const feedWatchSeconds = ref({})
const feedMediaDurations = ref({})
const expandedDescAds = ref({})
const FEED_DESC_LIMIT = 85
const feedVideoEls = new Map()
const feedWatchIntervals = new Map()
const feedMuted = ref(false)
const feedUserMuted = ref(false)
const feedAudioGesturePending = ref(false)
const feedLoadingIds = ref({})
const feedErrorIds = ref({})
const feedPausedIds = ref({})
const feedUserPausedIds = ref({})
const feedVideoTimes = ref({})
const playRippleAdId = ref(null)
const playRipplePaused = ref(false)
let lastTapTime = 0
let lastTapAdId = null
let singleTapTimer = null
let rippleTimer = null

// Restored Ads Gallery / Player state (real DB endpoints)
const galleryView = ref('grid')
const galleryLoading = ref(false)
const galleryAds = ref([])
const galleryWindow = ref({ capMB: 500, earnedMB: 0, remainingMB: 500, cooldownActive: false, cooldownSeconds: 0, allWatched: false, preparingMessage: '' })
const galleryAdsWatched = ref(0)
const galleryAdsRemaining = ref(0)
const gallerySearch = ref('')
const galleryCategory = ref('all')
const galleryListMode = ref(false)
const galleryVisibleCount = ref(48)
const gallerySponsorProfile = ref(null)
const galleryAd = ref(null)
const galleryWatchedSeconds = ref(0)
const galleryRequiredSeconds = ref(15)
const galleryStartedAt = ref(0)
const galleryCompleting = ref(false)
const galleryClaimed = ref(false)
const galleryMsg = ref('')
const galleryErr = ref(false)
const galleryVideoEl = ref(null)
let galleryTimer = null

// Real Packages + ClickPesa Checkout state
const packages = ref([])
const packagesLoading = ref(false)
const voucherCode = ref('')
const voucherBusy = ref(false)
const logoutBusy = ref(false)
const showLogoutConfirm = ref(false)
const feedVideoRetries = ref({})
const voucherMsg = ref('')
const voucherErr = ref(false)
const buyTarget = ref(null)
const buyPhone = ref('')
const buyQuote = ref(null)
const buyBusy = ref(false)
const buyMsg = ref('')
const buyErr = ref(false)
const showCheckout = ref(false)
const checkoutUrl = ref('')
const checkoutTracking = ref('')
const checkoutAmount = ref(0)
const checkoutFee = ref(0)
const checkoutTotal = ref(0)

// Real DB Soko state (instant hydration from cache)
const sokoLoading = ref(false)
const sokoProducts = ref(readCachedJson('hb_app_cache_soko'))
const sokoOrders = ref([])
const sokoSearch = ref('')
const sokoCategory = ref('all')
const cart = ref([])
const sokoOrderBusy = ref(false)
const sokoOrderMsg = ref('')
const sokoOrderErr = ref(false)

// Chrome & notifications
const notifications = ref([])
const activeTab = ref('home')
const activeSheet = ref('')
const searchOpen = ref(false)
const searchQuery = ref('')
const toastVisible = ref(false)
const toastText = ref('')
const confettiCanvas = ref(null)

let loadPromise = null
let pollTimer = null
let liveUsageSyncTimer = null
let countdownTimer = null
let toastTimer = null
let bumpTimer = null
let feedScrollRaf = null
let deferredInitTimer = null
let lastDataFetchAt = 0
let lastFeedFetchAt = 0
let lastSokoFetchAt = 0
let lastNotifFetchAt = 0
let heartSeq = 0

const adRewardsEnabled = computed(() =>
  !!store.onWifi &&
  !!store.isLoggedIn &&
  !(paidActive.value && remainingSeconds.value > 0) &&
  !(connected.value && hasActiveBalance.value)
)

const navTabs = computed(() => {
  if (!store.onWifi) {
    return [
      { key: 'home', label: t('Nyumbani', 'Home'), icon: 'fa-solid fa-house' },
      { key: 'soko', label: t('Soko', 'Market'), icon: 'fa-solid fa-bag-shopping' },
      { key: 'setting', label: t('Akaunti', 'Setting'), icon: 'fa-solid fa-gear' }
    ]
  }
  return [
    { key: 'home', label: t('Nyumbani', 'Home'), icon: 'fa-solid fa-house' },
    { key: 'packages', label: t('Vifurushi', 'Packages'), icon: 'fa-solid fa-gift' },
    { key: 'soko', label: t('Soko', 'Market'), icon: 'fa-solid fa-bag-shopping' },
    { key: 'setting', label: t('Akaunti', 'Setting'), icon: 'fa-solid fa-gear' }
  ]
})

const unreadCount = computed(() => notifications.value.filter(n => !n.is_read).length)
const anySheetOpen = computed(() => ['comments', 'buy', 'cart', 'notifications'].includes(activeSheet.value))

const balancePillLabel = computed(() => {
  if (paidActive.value) {
    if (paidMB.value === 'Unlimited' && remainingSeconds.value > 0) {
      return remainingTime.value
    }
    const paidNum = Number(paidMB.value || 0)
    if (paidNum > 0 && remainingSeconds.value > 0) {
      return `${paidNum.toFixed(0)} MB`
    }
  }
  const free = Number(freeMB.value || 0)
  if (free > 0) return `${free.toFixed(0)} MB`
  return '0 MB'
})

const balanceNote = computed(() => {
  const locale = lang.value === 'en' ? 'en-TZ' : 'sw-TZ'
  const timeText = balanceSyncedAt.value
    ? new Date(balanceSyncedAt.value).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : ''
  if (balanceSource.value === 'radius_accounting' && balanceFreshness.value === 'recent') {
    return t(
      timeText ? `Salio limesasishwa na matumizi ya router saa ${timeText}` : 'Salio limesasishwa na router',
      timeText ? `Synced with router usage at ${timeText}` : 'Synced with live router usage'
    )
  }
  if (balanceSource.value === 'radius_accounting' && balanceFreshness.value === 'stale') {
    return t(
      timeText ? `Usasisho wa mwisho wa salio: saa ${timeText}` : 'Usasisho wa router unasubiriwa',
      timeText ? `Last balance sync at ${timeText}` : 'Waiting for router sync'
    )
  }
  return t(
    'Salio la akaunti — matumizi ya router bado hayajasawazishwa',
    'Account balance — router accounting not synced yet'
  )
})

const userInitials = computed(() => {
  const n = String(user.value?.name || store.user?.name || 'HB').trim()
  return n ? n.slice(0, 2).toUpperCase() : 'HB'
})

const navIndicatorStyle = computed(() => {
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 980
  if (isDesktop) {
    const desktopTabs = store.onWifi ? ['packages', 'soko', 'setting'] : ['soko', 'setting']
    const idx = Math.max(0, desktopTabs.indexOf(activeTab.value === 'home' ? desktopTabs[0] : activeTab.value))
    const pct = (100 / desktopTabs.length).toFixed(4)
    return {
      width: `calc(${pct}% - 6px)`,
      transform: `translateX(calc(${idx * 100}% + ${idx * 4}px))`
    }
  }
  const count = Math.max(1, navTabs.value.length)
  const idx = Math.max(0, navTabs.value.findIndex(tab => tab.key === activeTab.value))
  const pct = (100 / count).toFixed(4)
  return {
    width: `calc(${pct}% - 6px)`,
    transform: `translateX(calc(${idx * 100}% + ${idx * 4}px))`
  }
})

const searchSuggestions = computed(() => {
  const seen = new Set()
  const list = []
  for (const ad of feedAds.value) {
    const sponsor = String(ad.sponsor_name || '').trim()
    if (sponsor && !seen.has(sponsor.toLowerCase())) {
      seen.add(sponsor.toLowerCase())
      list.push(sponsor)
    }
    if (list.length >= 4) break
  }
  return list
})

const filteredFeedAds = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  const base = feedAds.value.filter(ad => !q || `${ad.title || ''} ${ad.description || ''} ${ad.sponsor_name || ''} ${ad.cta_label || ''}`.toLowerCase().includes(q))
  if (activeSubTab.value === 'following') {
    return [...base].sort((a, b) => Number(b.likes_count || 0) - Number(a.likes_count || 0))
  }
  return base
})

const filteredGalleryAds = computed(() => {
  const q = gallerySearch.value.trim().toLowerCase()
  return galleryAds.value.filter(ad => {
    const catOk = galleryCategory.value === 'all' || (galleryCategory.value === 'video' ? ad.is_video : !ad.is_video)
    const qOk = !q || `${ad.title || ''} ${ad.description || ''} ${ad.sponsor_name || ''} ${ad.company_name || ''}`.toLowerCase().includes(q)
    return catOk && qOk
  })
})

const visibleGalleryAds = computed(() => filteredGalleryAds.value.slice(0, galleryVisibleCount.value))
const galleryUnwatchedCount = computed(() => galleryAds.value.filter(ad => !ad.watched_already).length)
const galleryAllWatched = computed(() => galleryAds.value.length > 0 && galleryUnwatchedCount.value === 0)

const gallerySponsorAds = computed(() => {
  if (!gallerySponsorProfile.value) return []
  const target = gallerySponsorProfile.value.name
  return galleryAds.value.filter(ad => sponsorDisplayName(ad) === target)
})

const galleryMoreAds = computed(() => {
  if (!galleryAd.value) return []
  const target = sponsorDisplayName(galleryAd.value)
  const sameSponsor = galleryAds.value.filter(ad => ad.id !== galleryAd.value.id && sponsorDisplayName(ad) === target)
  const list = sameSponsor.length ? sameSponsor : galleryAds.value.filter(ad => ad.id !== galleryAd.value.id)
  return list.slice(0, 12)
})

const groupedAdComments = computed(() => {
  const list = Array.isArray(activeAdComments.value) ? activeAdComments.value : []
  if (!list.length) return []
  const byAuthor = new Map()
  const roots = []
  const repliesPending = []
  // Oldest first so parents register before child @mentions
  const chrono = [...list].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
  for (const item of chrono) {
    const node = { ...item, replies: [] }
    const m = String(item.text || '').match(/^@([^\s:]+)\s+(.+)$/)
    const mentioned = m ? m[1].toLowerCase() : ''
    if (mentioned && byAuthor.has(mentioned)) {
      repliesPending.push({ parent: byAuthor.get(mentioned), reply: node })
    } else {
      roots.push(node)
      const authorKey = String(item.author || '').trim().toLowerCase()
      if (authorKey) byAuthor.set(authorKey, node)
    }
  }
  for (const { parent, reply } of repliesPending) {
    parent.replies.push(reply)
  }
  // Most recent root comments on top
  return roots.reverse()
})

const galleryTargetSeconds = computed(() => {
  return Math.max(1, Math.ceil(Number(galleryRequiredSeconds.value || 15) * 0.8))
})
const galleryWatchedClamped = computed(() => {
  return Math.min(galleryTargetSeconds.value, Math.floor(Number(galleryWatchedSeconds.value || 0)))
})
const galleryReadyToClaim = computed(() => {
  if (!galleryAd.value) return false
  return galleryWatchedSeconds.value >= galleryTargetSeconds.value
})
const galleryProgressPct = computed(() => Math.min(100, Math.round((galleryWatchedSeconds.value / Math.max(1, galleryTargetSeconds.value)) * 100)))

const featuredPackage = computed(() => {
  if (!packages.value.length) return null
  return packages.value.find(p => Number(p.duration_hours) === 24) || packages.value[0]
})

const sokoCategories = computed(() => {
  return Array.from(new Set(sokoProducts.value.map(p => p.category).filter(Boolean)))
})

const filteredSoko = computed(() => {
  const q = sokoSearch.value.trim().toLowerCase()
  return sokoProducts.value.filter(it => {
    const catOk = sokoCategory.value === 'all' || it.category === sokoCategory.value
    const qOk = !q || `${it.name} ${it.category} ${it.description || ''}`.toLowerCase().includes(q)
    return catOk && qOk
  })
})

const cartTotalCount = computed(() => cart.value.reduce((acc, item) => acc + item.qty, 0))
const cartSubtotal = computed(() => cart.value.reduce((acc, item) => acc + item.price * item.qty, 0))

function t(sw, en) {
  return lang.value === 'sw' ? sw : en
}

function formatPrice(val) {
  return Number(val || 0).toLocaleString()
}

function formatShort(num) {
  const n = Number(num || 0)
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return String(n)
}

function formatCooldown(secs) {
  const s = Math.max(0, Number(secs || 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function sponsorDisplayName(ad) {
  return String(ad?.company_name || ad?.sponsor_name || 'hotbando').trim()
}

function sponsorInitial(ad) {
  return sponsorDisplayName(ad).slice(0, 1).toUpperCase() || 'H'
}

function formatDurationLabel(secs) {
  const s = Math.max(0, parseInt(secs || 0, 10))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

function openGallerySponsorProfile(ad) {
  const name = sponsorDisplayName(ad)
  const adsOfSponsor = galleryAds.value.filter(a => sponsorDisplayName(a) === name)
  const totalViews = adsOfSponsor.reduce((sum, a) => sum + Number(a.views_count || 0), 0)
  gallerySponsorProfile.value = {
    name,
    avatar: name.slice(0, 1).toUpperCase() || 'H',
    views: totalViews.toLocaleString()
  }
  galleryView.value = 'profile'
}

function ctaIconClass(type) {
  const map = {
    phone: 'fa-solid fa-phone',
    whatsapp: 'fa-brands fa-whatsapp',
    social: 'fa-solid fa-share-nodes',
    website: 'fa-solid fa-globe',
    buy: 'fa-solid fa-cart-shopping',
    order: 'fa-solid fa-box-open',
    apply: 'fa-solid fa-file-signature',
    install_app: 'fa-solid fa-mobile-screen-button'
  }
  return map[type] || 'fa-solid fa-bolt'
}

function showToast(msg) {
  toastText.value = msg
  toastVisible.value = true
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastVisible.value = false }, 2800)
}

function toggleLanguage() {
  const next = toggleSharedLang()
  showToast(next === 'sw' ? 'Lugha: Kiswahili' : 'Language: English')
}

function applyRewardSnapshot(res) {
  if (!res || typeof res !== 'object') return
  if (res.freeMB !== undefined && res.freeMB !== null) {
    freeMB.value = String(res.freeMB)
  } else if (typeof res.totalMB === 'number') {
    freeMB.value = Number(res.totalMB).toFixed(2)
  }
  if (typeof res.remainingSeconds === 'number') {
    remainingSeconds.value = Math.max(0, res.remainingSeconds)
    if (res.remainingSeconds > 0) paidActive.value = true
  }
  if (typeof res.adsRemaining === 'number') {
    adsRemaining.value = Math.max(0, res.adsRemaining)
  }
  if (typeof res.hasActiveBalance === 'boolean') {
    hasActiveBalance.value = res.hasActiveBalance
  } else {
    hasActiveBalance.value = paidActive.value || Number(freeMB.value || 0) > 0
  }
}

function bumpBalancePill() {
  pillBumped.value = true
  if (bumpTimer) clearTimeout(bumpTimer)
  bumpTimer = setTimeout(() => { pillBumped.value = false }, 550)
}

function openSearch() {
  searchOpen.value = true
  void nextTick(() => {
    try { searchInputEl.value?.focus() } catch {}
  })
}

function closeSearch() {
  searchOpen.value = false
  if (searchQuery.value) searchQuery.value = ''
}

function applySearchChip(tag) {
  searchQuery.value = tag
  if (!tag) showToast('Inaonyesha matangazo yote')
  else showToast(`Utafutaji: #${tag}`)
}

function switchSubTab(sub) {
  activeSubTab.value = sub
  const scroller = document.querySelector('#tab-home .feed-scroller')
  if (scroller && typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ top: 0, behavior: 'smooth' })
  }
  showToast(sub === 'following' ? 'Matangazo Yanayopendwa Zaidi' : 'Matangazo Kwa Ajili Yako')
}

function pauseFeedVideos(exceptAdId = null) {
  for (const [id, el] of feedVideoEls.entries()) {
    if (exceptAdId !== null && id === exceptAdId) continue
    try {
      if (el && !el.paused) el.pause()
    } catch {}
  }
}

function onFeedScroll() {
  if (feedScrollRaf) return
  feedScrollRaf = requestAnimationFrame(() => {
    feedScrollRaf = null
    const scroller = feedScrollerEl.value
    if (!scroller || !scroller.clientHeight) return
    const nextIdx = Math.max(0, Math.round(scroller.scrollTop / scroller.clientHeight))
    if (nextIdx !== activeFeedIndex.value) {
      activeFeedIndex.value = nextIdx
      void nextTick(() => playActiveFeedVideo())
    }
  })
}

function switchTab(tab) {
  const target = !store.onWifi && tab === 'packages' ? 'setting' : tab
  const prevTab = activeTab.value
  activeTab.value = target
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 980
  if (prevTab === 'home' && target !== 'home' && !isDesktop) {
    pauseFeedVideos()
  }
  const now = Date.now()
  if (target === 'packages' && store.onWifi && !packages.value.length) void loadPackages()
  if (target === 'soko' && (!sokoProducts.value.length || now - lastSokoFetchAt > 30000)) {
    const tasks = [loadSokoProducts()]
    if (store.onWifi && store.isLoggedIn) tasks.push(loadSokoOrders())
    void Promise.allSettled(tasks)
  }
  if (target === 'home') {
    if (!feedAds.value.length) void loadSocialFeed()
    else if (now - lastFeedFetchAt > 15000) void loadSocialFeed({ silent: true })
  }
  if (target === 'setting' && now - lastDataFetchAt > 10000) void loadData({ background: true })
}

function closeAllSheets() {
  activeSheet.value = ''
  replyTargetAuthor.value = ''
  replyingToCommentId.value = null
  inlineReplyText.value = ''
  if (galleryTimer) {
    clearInterval(galleryTimer)
    galleryTimer = null
  }
}

function resolveMediaUrl(url) {
  if (!url) return ''
  const clean = String(url).trim()
  if (/^https?:\/\//i.test(clean) || clean.startsWith('/')) return clean
  return `/uploads/${clean.replace(/^\/+/, '')}`
}

function feedCardBg(idx) {
  return '#000'
}

function setFeedVideoRef(adId, el) {
  if (el) {
    el.defaultMuted = false
    el.muted = feedMuted.value
    el.playsInline = true
    feedVideoEls.set(adId, el)
  } else {
    feedVideoEls.delete(adId)
  }
}

function feedEffectiveDuration(ad) {
  if (!ad) return 15
  const declared = Math.max(1, Number(ad.duration || 15))
  const measured = Number(feedMediaDurations.value[ad.id] || 0)
  return measured > 0 ? Math.min(declared, measured) : declared
}

function feedRequiredSeconds(ad) {
  return Math.max(1, Math.ceil(feedEffectiveDuration(ad) * 0.8))
}

function feedWatchedClamped(ad) {
  if (!ad) return 0
  return Math.min(feedRequiredSeconds(ad), Math.floor(Number(feedWatchSeconds.value[ad.id] || 0)))
}

function feedWatchRatioPct(ad) {
  if (!ad) return 0
  const req = feedRequiredSeconds(ad)
  return Math.min(100, Math.round((Number(feedWatchSeconds.value[ad.id] || 0) / Math.max(1, req)) * 100))
}

function feedVideoProgressPct(ad) {
  if (!ad) return 0
  const dur = Math.max(1, Number(feedEffectiveDuration(ad) || 15))
  const cur = Number(feedVideoTimes.value[ad.id] || 0)
  return Math.min(100, Math.round((cur / dur) * 100))
}

function playVideoPreferSound(el, ad) {
  if (!el) return
  el.defaultMuted = false
  el.muted = feedMuted.value
  try { el.volume = 1 } catch {}
  void el.play().catch(() => {
    // Browsers may block unmuted autoplay prior to first user interaction:
    // keep playback moving muted temporarily, then restore sound immediately on first gesture.
    if (!feedMuted.value) {
      feedAudioGesturePending.value = true
      el.muted = true
      void el.play().catch(() => {
        if (ad?.id) feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: true }
      })
    } else if (ad?.id) {
      feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: true }
    }
  })
}

function unlockFeedSoundOnGesture() {
  if (!feedAudioGesturePending.value || feedUserMuted.value) return
  feedAudioGesturePending.value = false
  feedMuted.value = false
  const activeAd = filteredFeedAds.value[activeFeedIndex.value]
  for (const [id, el] of feedVideoEls.entries()) {
    try {
      el.muted = false
      el.volume = 1
      if (activeAd && id === activeAd.id && el.paused && !feedUserPausedIds.value[id]) {
        void el.play().catch(() => {})
      }
    } catch {}
  }
}

function toggleFeedMute() {
  const nextMuted = !feedMuted.value
  feedMuted.value = nextMuted
  feedUserMuted.value = nextMuted
  feedAudioGesturePending.value = false
  for (const el of feedVideoEls.values()) {
    try {
      el.muted = feedMuted.value
      if (!feedMuted.value) el.volume = 1
    } catch {}
  }
}

function playActiveFeedVideo() {
  if (typeof window === 'undefined') return
  const isDesktop = window.innerWidth >= 980
  if (activeTab.value !== 'home' && !isDesktop) return
  const ad = filteredFeedAds.value[activeFeedIndex.value]
  if (!ad || !ad.is_video || !ad.video_url) return
  pauseFeedVideos(ad.id)
  const el = feedVideoEls.get(ad.id)
  if (!el) return
  if (el.error || el.networkState === 3) {
    retryFeedVideo(ad)
    return
  }
  if (el.readyState === 0) {
    feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: true }
    try { el.load() } catch {}
  }
  if (el.paused) {
    playVideoPreferSound(el, ad)
  } else {
    el.muted = feedMuted.value
  }
}

function onFeedVideoMetadata(ad, evt) {
  const dur = Number(evt?.target?.duration || 0)
  if (ad?.id && Number.isFinite(dur) && dur > 0) {
    feedMediaDurations.value = { ...feedMediaDurations.value, [ad.id]: Math.round(dur) }
  }
}

function isFeedAdWatched(ad) {
  if (!ad) return false
  if (feedClaimedIds.value[ad.id]) return true
  return Number(feedWatchSeconds.value[ad.id] || 0) >= feedRequiredSeconds(ad)
}

function isDescLong(text) {
  return String(text || '').trim().length > FEED_DESC_LIMIT
}

function isAdDescExpanded(adId) {
  return !!expandedDescAds.value[adId]
}

function toggleAdDesc(adId) {
  expandedDescAds.value = {
    ...expandedDescAds.value,
    [adId]: !expandedDescAds.value[adId]
  }
}

function truncatedDesc(text) {
  const clean = String(text || '').trim()
  if (clean.length <= FEED_DESC_LIMIT) return clean
  return clean.slice(0, FEED_DESC_LIMIT).trimEnd()
}

function ensureDeviceToken() {
  if (typeof window === 'undefined' || !window.localStorage) return ''
  let token = window.localStorage.getItem('hb_app_device_token')
  if (!token || !/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    const rand = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
    token = `hb_${rand}`.slice(0, 48)
    try { window.localStorage.setItem('hb_app_device_token', token) } catch (_) {}
  }
  return token
}

function readCachedFeed() {
  try {
    const raw = localStorage.getItem('hb_app_cache_feed')
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function loadSocialFeed({ silent = false } = {}) {
  if (!feedAds.value.length) {
    const cached = readCachedFeed()
    if (cached.length) feedAds.value = cached
  }
  if (!silent && !feedAds.value.length) feedLoading.value = true
  try {
    let res = null
    if (adRewardsEnabled.value) {
      try {
        res = await hotspotGet('/social-feed', { timeout: 6000 })
      } catch {
        res = null
      }
    }
    if (!res) {
      res = await apiGet('/app/feed')
    }
    const nextAds = Array.isArray(res?.recommendedAds)
      ? res.recommendedAds
      : (Array.isArray(res?.ads) ? res.ads : [])
    feedAds.value = nextAds
    if (activeFeedIndex.value >= nextAds.length) {
      activeFeedIndex.value = Math.max(0, nextAds.length - 1)
    }
    try { localStorage.setItem('hb_app_cache_feed', JSON.stringify(nextAds.slice(0, 60))) } catch (_) {}
    lastFeedFetchAt = Date.now()
    recommendationWindow.value = adRewardsEnabled.value
      ? (res?.recommendationWindow || { capMB: 500, earnedMB: 0, remainingMB: 500, cooldownActive: false, cooldownSeconds: 0 })
      : { capMB: 500, earnedMB: 0, remainingMB: 500, cooldownActive: false, cooldownSeconds: 0 }
    cooldownSecondsLeft.value = Number(recommendationWindow.value.cooldownSeconds || 0)
  } catch {
    if (!feedAds.value.length) feedAds.value = readCachedFeed()
  } finally {
    feedLoading.value = false
  }
}

async function startFeedAdWatch(ad) {
  if (!adRewardsEnabled.value) return
  if (feedWatchStarted.value[ad.id]) return
  feedWatchStarted.value = { ...feedWatchStarted.value, [ad.id]: true }
  feedWatchStartedAt.value = { ...feedWatchStartedAt.value, [ad.id]: Date.now() }
  feedWatchSeconds.value = { ...feedWatchSeconds.value, [ad.id]: 0 }
  try {
    await hotspotPost(`/social-feed/${ad.id}/start`, {})
  } catch {}
  if (!feedWatchIntervals.has(ad.id)) {
    const timer = setInterval(() => {
      const req = feedRequiredSeconds(ad)
      const startedAt = Number(feedWatchStartedAt.value[ad.id] || Date.now())
      const wallElapsed = Math.max(0, (Date.now() - startedAt) / 1000)
      const el = feedVideoEls.get(ad.id)
      const isPlayingVideo = !ad.is_video || (el && !el.paused && !el.ended)
      const cur = Number(feedWatchSeconds.value[ad.id] || 0)
      const next = isPlayingVideo
        ? Math.min(req, Math.max(cur, Math.min(el ? Number(el.currentTime || wallElapsed) : wallElapsed, wallElapsed + 0.35)))
        : cur
      if (next > cur) {
        feedWatchSeconds.value = { ...feedWatchSeconds.value, [ad.id]: next }
      }
      if (next >= req) {
        clearInterval(timer)
        feedWatchIntervals.delete(ad.id)
      }
    }, 500)
    feedWatchIntervals.set(ad.id, timer)
  }
}

function triggerPlayRipple(adId, paused) {
  playRippleAdId.value = adId
  playRipplePaused.value = paused
  if (rippleTimer) clearTimeout(rippleTimer)
  rippleTimer = setTimeout(() => { playRippleAdId.value = null }, 650)
}

function handleFeedMediaTap(ad, evt) {
  if (!ad) return
  const now = Date.now()
  if (lastTapAdId === ad.id && now - lastTapTime < 280) {
    lastTapTime = 0
    if (singleTapTimer) {
      clearTimeout(singleTapTimer)
      singleTapTimer = null
    }
    if (!ad.liked_by_me) {
      void toggleAdLike(ad, evt)
    } else {
      spawnFloatingHearts(evt, 5)
    }
    return
  }
  lastTapTime = now
  lastTapAdId = ad.id
  if (ad.is_video && ad.video_url) {
    singleTapTimer = setTimeout(() => {
      const el = feedVideoEls.get(ad.id)
      if (!el) return
      if (feedErrorIds.value[ad.id] || el.error || el.networkState === 3 || el.readyState === 0) {
        retryFeedVideo(ad)
        return
      }
      if (el.paused) {
        feedUserPausedIds.value = { ...feedUserPausedIds.value, [ad.id]: false }
        playVideoPreferSound(el, ad)
        triggerPlayRipple(ad.id, false)
      } else {
        feedUserPausedIds.value = { ...feedUserPausedIds.value, [ad.id]: true }
        el.pause()
        triggerPlayRipple(ad.id, true)
      }
    }, 240)
  }
}

function onFeedVideoLoadStart(ad) {
  if (!ad?.id) return
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: true }
}

function onFeedVideoWaiting(ad) {
  if (!ad?.id) return
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: true }
}

function onFeedVideoReady(ad) {
  if (!ad?.id) return
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: false }
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
}

function onFeedVideoPlaying(ad) {
  if (!ad?.id) return
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: false }
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
  feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: false }
}

function retryFeedVideo(ad) {
  if (!ad?.id) return
  const el = feedVideoEls.get(ad.id)
  if (!el) return
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: true }
  feedUserPausedIds.value = { ...feedUserPausedIds.value, [ad.id]: false }
  try { el.load() } catch {}
  playVideoPreferSound(el, ad)
}

function onFeedVideoCanPlay(ad, adIdx) {
  if (!ad?.id) return
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: false }
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
  if (adIdx !== activeFeedIndex.value) return
  if (feedUserPausedIds.value[ad.id]) return
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 980
  if (activeTab.value !== 'home' && !isDesktop) return
  const el = feedVideoEls.get(ad.id)
  if (!el || !el.paused) return
  playVideoPreferSound(el, ad)
}

function onFeedVideoError(ad) {
  if (!ad?.id) return
  const tries = Number(feedVideoRetries.value[ad.id] || 0)
  if (tries < 1 && ad.video_url) {
    feedVideoRetries.value = { ...feedVideoRetries.value, [ad.id]: tries + 1 }
    feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: true }
    setTimeout(() => {
      const el = feedVideoEls.get(ad.id)
      if (!el) return
      try { el.load() } catch {}
      if (filteredFeedAds.value[activeFeedIndex.value]?.id === ad.id && !feedUserPausedIds.value[ad.id]) {
        playVideoPreferSound(el, ad)
      }
    }, 320)
    return
  }
  feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: false }
  feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: true }
  feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: true }
  // Fast prune if the underlying video was deleted on admin dashboard, so other videos load right away
  void (async () => {
    await loadSocialFeed({ silent: true })
    if (!feedAds.value.some(item => String(item.id) === String(ad.id))) {
      const nextErrs = { ...feedErrorIds.value }
      delete nextErrs[ad.id]
      feedErrorIds.value = nextErrs
      await nextTick()
      playActiveFeedVideo()
    }
  })()
}

function onFeedVideoPlay(ad) {
  if (ad?.id) {
    feedLoadingIds.value = { ...feedLoadingIds.value, [ad.id]: false }
    feedErrorIds.value = { ...feedErrorIds.value, [ad.id]: false }
    feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: false }
    pauseFeedVideos(ad.id)
  }
  void startFeedAdWatch(ad)
}

function onFeedVideoPause(ad) {
  if (ad?.id) {
    feedPausedIds.value = { ...feedPausedIds.value, [ad.id]: true }
    triggerPlayRipple(ad.id, true)
  }
}

function onFeedVideoProgress(ad) {
  const el = feedVideoEls.get(ad.id)
  if (!el) return
  const tSec = Number(el.currentTime || 0)
  if (ad?.id) {
    feedVideoTimes.value = { ...feedVideoTimes.value, [ad.id]: tSec }
  }
  const startedAt = Number(feedWatchStartedAt.value[ad.id] || Date.now())
  const wallElapsed = Math.max(0, (Date.now() - startedAt) / 1000) + 0.35
  const verifiedSec = Math.min(tSec, wallElapsed)
  if (verifiedSec > (feedWatchSeconds.value[ad.id] || 0)) {
    feedWatchSeconds.value = { ...feedWatchSeconds.value, [ad.id]: verifiedSec }
  }
}

function onFeedVideoEnded(ad) {
  const startedAt = Number(feedWatchStartedAt.value[ad.id] || Date.now())
  const wallElapsed = Math.max(0, (Date.now() - startedAt) / 1000) + 0.5
  const req = feedRequiredSeconds(ad)
  const finalSec = Math.min(Math.max(feedWatchSeconds.value[ad.id] || 0, Number(ad.duration || 15)), Math.max(req, wallElapsed))
  feedWatchSeconds.value = { ...feedWatchSeconds.value, [ad.id]: finalSec }
}

async function claimFeedWatchReward(ad, { reloadInBackground = true } = {}) {
  if (!store.onWifi) return false
  if (!store.isLoggedIn) {
    showToast(t('Ingia au jisajili kwanza kupata zawadi za MB.', 'Sign in or register first to earn MB rewards.'))
    switchTab('setting')
    return false
  }
  if (!adRewardsEnabled.value) return false
  if (!feedWatchStarted.value[ad.id]) {
    await startFeedAdWatch(ad)
    return false
  }
  if (feedClaimedIds.value[ad.id]) return true
  if (feedClaimBusyId.value === ad.id) return false
  feedClaimBusyId.value = ad.id
  try {
    const r = await hotspotPost('/complete-ad', {
      ad_id: ad.id,
      watched_duration: Math.ceil(feedWatchSeconds.value[ad.id] || 0)
    }, { timeout: 8000 })
    if (r?.success) {
      feedClaimedIds.value = { ...feedClaimedIds.value, [ad.id]: true }
      feedClaimBusyId.value = null
      fireConfetti()
      applyRewardSnapshot(r)
      bumpBalancePill()
      showToast(r.message || `Umepata +${r.addedMB}MB!`)
      if (reloadInBackground) {
        void Promise.allSettled([loadData({ background: true }), loadSocialFeed({ silent: true }), refreshConnectionStatus({ background: true })])
      }
      return true
    }
    showToast(r?.message || 'Endelea kutazama tangazo kidogo.')
    return false
  } catch (e) {
    showToast(e.response?.data?.message || 'Imeshindikana kudai zawadi.')
    return false
  } finally {
    if (feedClaimBusyId.value === ad.id) feedClaimBusyId.value = null
  }
}

async function handleGreenClaimAndAction(ad) {
  if (!feedWatchStarted.value[ad.id]) {
    await startFeedAdWatch(ad)
    return
  }
  const claimedNow = !feedClaimedIds.value[ad.id] && isFeedAdWatched(ad)
    ? await claimFeedWatchReward(ad, { reloadInBackground: false })
    : true
  if (claimedNow) {
    await handleAdCta(ad)
  }
}

function openExternalTarget(ctaType, ctaTarget) {
  const raw = String(ctaTarget || '').trim()
  if (!raw) return
  if (ctaType === 'phone') {
    window.location.href = raw.startsWith('tel:') ? raw : `tel:${raw}`
    return
  }
  if (ctaType === 'whatsapp' && !/^https?:\/\//i.test(raw)) {
    const clean = raw.replace(/\D/g, '')
    window.open(`https://wa.me/${clean}`, '_blank', 'noopener,noreferrer')
    return
  }
  if (/^https?:\/\//i.test(raw)) {
    window.open(raw, '_blank', 'noopener,noreferrer')
  }
}

async function handleAdCta(ad) {
  if (!adRewardsEnabled.value) {
    openExternalTarget(ad.cta_type, ad.cta_target)
    return
  }
  if (ctaBusyId.value === ad.id) return
  ctaBusyId.value = ad.id
  try {
    const res = await hotspotPost(`/social-feed/${ad.id}/cta`, {}, { timeout: 8000 })
    if (res?.success) {
      ctaBusyId.value = null
      if (res.grantedMB > 0 || res.grantedMinutes > 0 || res.freeMB !== undefined) {
        fireConfetti()
        applyRewardSnapshot(res)
        bumpBalancePill()
      }
      showToast(res.message || 'Hatua imekamilika!')
      openExternalTarget(ad.cta_type, ad.cta_target)
      void Promise.allSettled([loadData({ background: true }), loadSocialFeed({ silent: true }), refreshConnectionStatus({ background: true })])
    } else {
      showToast(res?.message || 'Imeshindikana.')
    }
  } catch (e) {
    showToast(e.response?.data?.message || 'Hitilafu ya kurekodi hatua.')
  } finally {
    if (ctaBusyId.value === ad.id) ctaBusyId.value = null
  }
}

function triggerSettingsInstallApp() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hb-open-install-prompt'))
  }
}

// Restored Available Ads Gallery (#adsGallerySheet)
async function openAdsGallery() {
  pauseFeedVideos()
  activeSheet.value = 'ads'
  galleryView.value = 'grid'
  galleryLoading.value = true
  try {
    if (!store.onWifi || !store.isLoggedIn) {
      const res = await apiGet('/app/feed')
      galleryAds.value = Array.isArray(res?.ads) ? res.ads : []
      galleryWindow.value = { capMB: 500, earnedMB: 0, remainingMB: 500, cooldownActive: false, cooldownSeconds: 0, allWatched: false, preparingMessage: '' }
      galleryAdsWatched.value = 0
      galleryAdsRemaining.value = galleryAds.value.length
      return
    }
    const res = await hotspotGet('/ads-list')
    galleryAds.value = Array.isArray(res?.ads) ? res.ads : []
    const rw = res?.recommendationWindow || {}
    galleryWindow.value = {
      capMB: Number(rw.capMB || 500),
      earnedMB: Number(rw.earnedMB || 0),
      remainingMB: Number(rw.remainingMB ?? 500),
      cooldownActive: !!rw.cooldownActive,
      cooldownSeconds: Number(rw.cooldownSeconds || 0),
      allWatched: !!rw.allWatched,
      preparingMessage: res?.preparingMessage || rw.preparingMessage || ''
    }
    galleryAdsWatched.value = Number(res?.adsWatchedToday || 0)
    galleryAdsRemaining.value = Number(res?.adsRemaining || 0)
  } catch {
    galleryAds.value = feedAds.value.slice()
  } finally {
    galleryLoading.value = false
  }
}

function backToGalleryGrid() {
  if (galleryTimer) {
    clearInterval(galleryTimer)
    galleryTimer = null
  }
  galleryView.value = 'grid'
  galleryAd.value = null
  gallerySponsorProfile.value = null
  galleryMsg.value = ''
}

async function playGalleryAd(ad) {
  if (galleryTimer) {
    clearInterval(galleryTimer)
    galleryTimer = null
  }
  galleryMsg.value = ''
  galleryErr.value = false
  galleryClaimed.value = false
  galleryWatchedSeconds.value = 0
  galleryStartedAt.value = Date.now()
  galleryAd.value = ad
  galleryRequiredSeconds.value = Number(ad.duration || 15)
  galleryView.value = 'player'

  try {
    const r = store.onWifi ? await hotspotGet('/get-ad', { params: { ad_id: ad.id } }) : null
    const fetched = r?.ad || ad
    galleryAd.value = fetched
    galleryRequiredSeconds.value = Number(fetched.duration || 15)
    galleryStartedAt.value = Date.now()
    void nextTick(() => {
      if (galleryVideoEl.value) {
        playVideoPreferSound(galleryVideoEl.value, fetched)
      }
    })
    galleryTimer = setInterval(() => {
      if (galleryView.value !== 'player') return
      const el = galleryVideoEl.value
      const wallElapsed = Math.max(0, (Date.now() - galleryStartedAt.value) / 1000)
      if (!fetched.is_video || !el || (!el.paused && !el.ended)) {
        const cap = el && fetched.is_video ? Math.min(Number(el.currentTime || wallElapsed), wallElapsed + 0.35) : wallElapsed
        galleryWatchedSeconds.value = Math.min(galleryTargetSeconds.value, Math.max(galleryWatchedSeconds.value, cap))
      }
    }, 500)
  } catch (e) {
    galleryMsg.value = e.response?.data?.message || 'Imeshindikana kuanzisha tangazo.'
    galleryErr.value = true
  }
}

function onGalleryVideoMetadata() {
  const dur = Number(galleryVideoEl.value?.duration || 0)
  if (Number.isFinite(dur) && dur > 0 && galleryAd.value) {
    const declared = Number(galleryAd.value.duration || dur)
    galleryRequiredSeconds.value = Math.min(declared, Math.round(dur))
  }
  if (galleryVideoEl.value && galleryVideoEl.value.paused) {
    playVideoPreferSound(galleryVideoEl.value, galleryAd.value)
  }
}

function onGalleryVideoProgress() {
  if (!galleryVideoEl.value) return
  const tSec = Number(galleryVideoEl.value.currentTime || 0)
  const wallElapsed = Math.max(0, (Date.now() - galleryStartedAt.value) / 1000) + 0.35
  const verifiedSec = Math.min(tSec, wallElapsed)
  if (verifiedSec > galleryWatchedSeconds.value) galleryWatchedSeconds.value = verifiedSec
}

function onGalleryMediaEnded() {
  const wallElapsed = Math.max(0, (Date.now() - galleryStartedAt.value) / 1000) + 0.5
  galleryWatchedSeconds.value = Math.max(galleryWatchedSeconds.value, Math.min(galleryTargetSeconds.value, wallElapsed))
}

async function claimGalleryReward() {
  if (galleryCompleting.value || galleryClaimed.value || !galleryAd.value || !galleryReadyToClaim.value) return
  galleryCompleting.value = true
  galleryMsg.value = ''
  galleryErr.value = false
  try {
    if (!store.onWifi) {
      const res = await apiPost(`/app/feed/${galleryAd.value.id}/click`, { device_token: ensureDeviceToken() })
      galleryClaimed.value = true
      galleryCompleting.value = false
      feedClaimedIds.value = { ...feedClaimedIds.value, [galleryAd.value.id]: true }
      fireConfetti()
      await loadPendingRewards()
      galleryMsg.value = res?.message || `+${res?.credited_mb || galleryAd.value.reward_mb || 0} MB zimehifadhiwa!`
      setTimeout(() => { backToGalleryGrid() }, 900)
      return
    }
    const res = await hotspotPost('/complete-ad', {
      ad_id: galleryAd.value.id,
      watched_duration: Math.ceil(galleryWatchedSeconds.value)
    }, { timeout: 8000 })
    if (res?.success) {
      galleryClaimed.value = true
      galleryCompleting.value = false
      feedClaimedIds.value = { ...feedClaimedIds.value, [galleryAd.value.id]: true }
      fireConfetti()
      applyRewardSnapshot(res)
      bumpBalancePill()
      galleryMsg.value = res.message || `Umepata +${res.addedMB} MB bure!`
      void Promise.allSettled([loadData({ background: true }), loadSocialFeed({ silent: true }), refreshConnectionStatus({ background: true })])
      setTimeout(() => { backToGalleryGrid() }, 900)
    } else {
      galleryMsg.value = res?.message || 'Imeshindikana kuthibitisha tangazo.'
      galleryErr.value = true
    }
  } catch (e) {
    galleryMsg.value = e.response?.data?.message || 'Imeshindikana kudai MB bure.'
    galleryErr.value = true
  } finally {
    galleryCompleting.value = false
  }
}

function spawnFloatingHearts(evt, count = 4) {
  const cx = evt?.clientX || (typeof window !== 'undefined' ? window.innerWidth - 52 : 240)
  const cy = evt?.clientY || (typeof window !== 'undefined' ? window.innerHeight * 0.55 : 320)
  const colors = ['#FF5A36', '#FF7A30', '#FFB385', '#ff3b5c']
  const batch = []
  for (let i = 0; i < count; i++) {
    heartSeq += 1
    batch.push({
      id: heartSeq,
      x: cx + (Math.random() - 0.5) * 34,
      y: cy + (Math.random() - 0.5) * 18,
      dx: Math.round((Math.random() - 0.5) * 56),
      color: colors[i % colors.length]
    })
  }
  floatingHearts.value = [...floatingHearts.value, ...batch]
  setTimeout(() => {
    const ids = new Set(batch.map(b => b.id))
    floatingHearts.value = floatingHearts.value.filter(h => !ids.has(h.id))
  }, 900)
}

function formatCommentTime(iso) {
  if (!iso) return 'Hivi punde'
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (Number.isNaN(diffMin) || diffMin < 1) return 'Hivi punde'
  if (diffMin < 60) return `Dak ${diffMin}`
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return `Saa ${diffH}`
  return `Siku ${Math.floor(diffH / 24)}`
}

function isRepliesExpanded(commentId) {
  return !!expandedCommentReplies.value[commentId] || replyingToCommentId.value === commentId
}

function toggleCommentReplies(commentId) {
  expandedCommentReplies.value = {
    ...expandedCommentReplies.value,
    [commentId]: !expandedCommentReplies.value[commentId]
  }
}

function openInlineReply(c, mentionOverride = '') {
  if (!c?.id) return
  replyingToCommentId.value = c.id
  expandedCommentReplies.value = { ...expandedCommentReplies.value, [c.id]: true }
  const handle = mentionOverride || c.author
  inlineReplyText.value = ''
  replyTargetAuthor.value = handle || ''
  void nextTick(() => {
    try {
      const target = Array.isArray(replyInputEl.value) ? replyInputEl.value[0] : replyInputEl.value
      target?.focus()
    } catch {}
  })
}

async function submitInlineReply(parentComment) {
  const txt = inlineReplyText.value.trim()
  if (!txt || !activeCommentAd.value || commentBusy.value) return
  const prefix = `@${replyTargetAuthor.value || parentComment.author} `
  const payloadText = txt.startsWith('@') ? txt : `${prefix}${txt}`
  commentBusy.value = true
  try {
    const res = store.onWifi
      ? await hotspotPost(`/social-feed/${activeCommentAd.value.id}/comments`, { comment_text: payloadText })
      : await apiPost(`/app/feed/${activeCommentAd.value.id}/comments`, { comment_text: payloadText })
    if (res?.success && res.comment) {
      activeAdComments.value = [res.comment, ...activeAdComments.value]
      const nextCount = typeof res.commentsCount === 'number'
        ? res.commentsCount
        : Number(activeCommentAd.value.comments_count || 0) + 1
      activeCommentAd.value.comments_count = nextCount
      const targetInFeed = feedAds.value.find(item => item.id === activeCommentAd.value.id)
      if (targetInFeed) targetInFeed.comments_count = nextCount
      inlineReplyText.value = ''
      replyingToCommentId.value = null
      replyTargetAuthor.value = ''
      expandedCommentReplies.value = { ...expandedCommentReplies.value, [parentComment.id]: true }
      showToast(t('Jibu limetumwa!', 'Reply posted!'))
    }
  } catch (e) {
    if (e.response?.status === 401) {
      showToast(t('Ingia kwenye akaunti kwanza ujibu maoni.', 'Sign in first to post a reply.'))
    } else {
      showToast(t('Imeshindikana kutuma jibu.', 'Could not post reply.'))
    }
  } finally {
    commentBusy.value = false
  }
}

function toggleCommentLocalLike(c) {
  commentLikesMap.value = {
    ...commentLikesMap.value,
    [c.id]: !commentLikesMap.value[c.id]
  }
}

async function toggleAdLike(ad, evt) {
  const prevLiked = !!ad.liked_by_me
  const prevCount = Number(ad.likes_count || 0)
  ad.liked_by_me = !prevLiked
  ad.likes_count = Math.max(0, prevCount + (ad.liked_by_me ? 1 : -1))
  if (ad.liked_by_me) spawnFloatingHearts(evt, 5)
  try {
    const res = store.onWifi
      ? await hotspotPost(`/social-feed/${ad.id}/like`, {})
      : await apiPost(`/app/feed/${ad.id}/like`, {})
    if (res?.success) {
      ad.liked_by_me = res.liked
      ad.likes_count = Number(res.likesCount ?? res.likes_count ?? ad.likes_count)
    }
  } catch (e) {
    ad.liked_by_me = prevLiked
    ad.likes_count = prevCount
    if (e.response?.status === 401) {
      showToast(t('Ingia kwenye akaunti kwanza kupenda video.', 'Sign in first to like videos.'))
    } else {
      showToast('Imeshindikana kuhifadhi like.')
    }
  }
}

async function openAdComments(ad) {
  activeCommentAd.value = ad
  replyTargetAuthor.value = ''
  replyingToCommentId.value = null
  inlineReplyText.value = ''
  expandedCommentReplies.value = {}
  activeAdComments.value = Array.isArray(ad?.recent_comments) ? ad.recent_comments : []
  activeSheet.value = 'comments'
  commentsLoading.value = !activeAdComments.value.length
  try {
    const res = store.onWifi
      ? await hotspotGet(`/social-feed/${ad.id}/comments`)
      : await apiGet(`/app/feed/${ad.id}/comments`)
    if (Array.isArray(res?.comments)) activeAdComments.value = res.comments
  } catch {
    if (!activeAdComments.value.length) activeAdComments.value = []
  } finally {
    commentsLoading.value = false
    void nextTick(() => {
      try { commentInputEl.value?.focus() } catch {}
    })
  }
}

async function postAdComment() {
  const txt = newCommentText.value.trim()
  if (!txt || !activeCommentAd.value || commentBusy.value) return
  commentBusy.value = true
  try {
    const res = store.onWifi
      ? await hotspotPost(`/social-feed/${activeCommentAd.value.id}/comments`, { comment_text: txt })
      : await apiPost(`/app/feed/${activeCommentAd.value.id}/comments`, { comment_text: txt })
    if (res?.success && res.comment) {
      activeAdComments.value = [res.comment, ...activeAdComments.value]
      const nextCount = typeof res.commentsCount === 'number'
        ? res.commentsCount
        : Number(activeCommentAd.value.comments_count || 0) + 1
      activeCommentAd.value.comments_count = nextCount
      const targetInFeed = feedAds.value.find(item => item.id === activeCommentAd.value.id)
      if (targetInFeed) targetInFeed.comments_count = nextCount
      newCommentText.value = ''
      replyTargetAuthor.value = ''
      if (commentsListEl.value) commentsListEl.value.scrollTop = 0
      showToast('Maoni yako yametumwa!')
    }
  } catch (e) {
    if (e.response?.status === 401) {
      showToast(t('Ingia kwenye akaunti kwanza uandike maoni.', 'Sign in first to post a comment.'))
    } else {
      showToast('Imeshindikana kutuma maoni.')
    }
  } finally {
    commentBusy.value = false
  }
}

function fallbackCopyText(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

async function shareAd(ad) {
  const shareUrl = `${window.location.origin}/hotspot?ref_ad=${ad.id}`
  ad.shares_count = Number(ad.shares_count || 0) + 1
  if (store.onWifi) {
    hotspotPost(`/social-feed/${ad.id}/share`, {}).then((res) => {
      if (res?.success && typeof res.sharesCount === 'number') {
        ad.shares_count = res.sharesCount
      }
    }).catch(() => {})
  }

  let sharedNatively = false
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: ad.title || 'HotBando WiFi',
        text: `${ad.title} — Pata intaneti ya HotBando`,
        url: shareUrl
      })
      sharedNatively = true
    } catch (e) {
      if (e?.name === 'AbortError') return
    }
  }

  if (!sharedNatively) {
    let copiedOk = false
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareUrl)
        copiedOk = true
      }
    } catch {}
    if (!copiedOk) fallbackCopyText(shareUrl)
    showToast(`Link ya "${ad.title}" imenakiliwa!`)
  }
}

async function loadPackages() {
  packagesLoading.value = true
  try {
    const res = await hotspotGet('/packages')
    packages.value = Array.isArray(res?.packages) ? res.packages : []
  } catch {
    packages.value = []
  } finally {
    packagesLoading.value = false
  }
}

function openBuyModal(pkg) {
  if (!store.isLoggedIn) {
    showToast(t('Ingia au jisajili kwanza kununua kifurushi.', 'Sign in or register first to buy a package.'))
    switchTab('setting')
    return
  }
  buyTarget.value = pkg
  buyPhone.value = user.value?.phone_number || ''
  buyQuote.value = null
  buyMsg.value = ''
  buyErr.value = false
  activeSheet.value = 'buy'
}

async function startPackagePurchase() {
  if (buyBusy.value || !buyTarget.value) return
  let clean = String(buyPhone.value || '').trim().replace(/\D/g, '')
  if (clean.startsWith('255') && clean.length === 12) clean = '0' + clean.slice(3)
  if (!/^0[0-9]{9}$/.test(clean)) {
    buyMsg.value = 'Weka namba sahihi ya simu (mfano: 0712345678).'
    buyErr.value = true
    return
  }
  buyBusy.value = true
  buyMsg.value = ''
  buyErr.value = false
  try {
    if (!buyQuote.value) {
      const q = await apiPost('/clickpesa/preview', {
        purpose: 'package_purchase',
        package_id: buyTarget.value.id,
        phoneNumber: clean
      })
      buyQuote.value = {
        amount: Number(q.amount || buyTarget.value.price),
        fee: Number(q.fee || 0),
        total: Number(q.total || q.amount || buyTarget.value.price)
      }
      buyMsg.value = 'Hakikisha kiasi kisha bonyeza "Tuma Push USSD Sasa".'
      buyBusy.value = false
      return
    }

    const r = await apiPost('/clickpesa/pay', {
      purpose: 'package_purchase',
      package_id: buyTarget.value.id,
      phoneNumber: clean,
      expectedTotal: buyQuote.value.total
    })
    if (r?.success && r.orderReference) {
      checkoutTracking.value = r.orderReference
      checkoutAmount.value = Number(r.amount || buyQuote.value.amount)
      checkoutFee.value = Number(r.providerFee ?? buyQuote.value.fee)
      checkoutTotal.value = Number(r.customerTotal || buyQuote.value.total)
      checkoutUrl.value = ''
      closeAllSheets()
      showCheckout.value = true
    } else {
      buyMsg.value = r?.error || 'Imeshindikana kuanzisha malipo.'
      buyErr.value = true
    }
  } catch (e) {
    buyMsg.value = e.response?.data?.error || 'Hitilafu ya malipo.'
    buyErr.value = true
  } finally {
    buyBusy.value = false
  }
}

async function onCheckoutCompleted() {
  showCheckout.value = false
  showToast('Malipo yamekamilika! Inaunganisha...')
  await loadData({ background: true })
  await refreshConnectionStatus({ background: true })
}

function onCheckoutFailed() {
  showCheckout.value = false
}

function closeCheckout() {
  showCheckout.value = false
  checkoutTracking.value = ''
}

async function redeemVoucher() {
  if (!store.isLoggedIn) {
    voucherErr.value = true
    voucherMsg.value = t('Tafadhali ingia au jisajili kwanza ili kuwasha vocha.', 'Please sign in or register first to redeem a voucher.')
    showToast(voucherMsg.value)
    return
  }
  const cleanCode = String(voucherCode.value || '').trim().toUpperCase()
  if (!cleanCode || voucherBusy.value) return
  voucherBusy.value = true
  voucherMsg.value = ''
  voucherErr.value = false
  try {
    const r = await hotspotPost('/voucher', { voucher_code: cleanCode }, { timeout: 12000 })
    const ok = r?.success === 'success' || r?.success === true
    voucherMsg.value = r?.message || (ok ? 'Voucher imewashwa!' : 'Voucher sio sahihi.')
    voucherErr.value = !ok
    if (ok) {
      voucherCode.value = ''
      fireConfetti()
      await loadData({ background: true })
      await refreshConnectionStatus({ background: true })
    }
  } catch (e) {
    voucherMsg.value = e.response?.data?.message || e.response?.data?.error || 'Voucher sio sahihi.'
    voucherErr.value = true
  } finally {
    voucherBusy.value = false
  }
}

async function loadSokoProducts() {
  if (!sokoProducts.value.length) sokoLoading.value = true
  try {
    let res = null
    if (store.onWifi) {
      try {
        res = await hotspotGet('/soko/products', { timeout: 5000 })
      } catch {
        res = null
      }
    }
    if (!res) {
      res = await apiGet('/app/soko/products')
    }
    const list = Array.isArray(res?.products) ? res.products : []
    if (list.length || !sokoProducts.value.length) {
      sokoProducts.value = list
    }
    if (list.length) {
      try { localStorage.setItem('hb_app_cache_soko', JSON.stringify(list)) } catch (_) {}
    }
    lastSokoFetchAt = Date.now()
  } catch {
    if (!sokoProducts.value.length) sokoProducts.value = readCachedJson('hb_app_cache_soko')
  } finally {
    sokoLoading.value = false
  }
}

async function loadSokoOrders() {
  if (!store.onWifi || !store.isLoggedIn) {
    sokoOrders.value = []
    return
  }
  try {
    const res = await hotspotGet('/soko/orders')
    sokoOrders.value = Array.isArray(res?.orders) ? res.orders : []
  } catch {
    sokoOrders.value = []
  }
}

function addToCart(item) {
  if (!store.isLoggedIn) {
    const existing = cart.value.find(c => c.id === item.id)
    if (!existing) cart.value.push({ ...item, qty: 1 })
    sokoOrderErr.value = true
    sokoOrderMsg.value = t('Ingia au jisajili kwanza ili kuanza kununua bidhaa za Soko.', 'Sign in or register first to start buying Soko products.')
    showToast(t('Ingia au jisajili kwanza kuanza manunuzi.', 'Sign in or register first to start buying.'))
    activeSheet.value = 'cart'
    return
  }
  const existing = cart.value.find(c => c.id === item.id)
  if (existing) {
    if (existing.qty < item.stock_qty) existing.qty += 1
  } else {
    cart.value.push({ ...item, qty: 1 })
  }
  showToast(`${item.name} imeongezwa`)
}

function changeCartQty(id, delta) {
  const idx = cart.value.findIndex(c => c.id === id)
  if (idx === -1) return
  cart.value[idx].qty += delta
  if (cart.value[idx].qty <= 0) cart.value.splice(idx, 1)
}

function openCartDrawer() {
  sokoOrderMsg.value = ''
  sokoOrderErr.value = false
  activeSheet.value = 'cart'
}

async function submitSokoOrder() {
  if (!cart.value.length || sokoOrderBusy.value) return
  if (!store.isLoggedIn) {
    sokoOrderErr.value = true
    sokoOrderMsg.value = t('Ingia au jisajili kwanza kuanza manunuzi.', 'Sign in or register first to start buying.')
    return
  }
  if (!store.onWifi) {
    sokoOrderErr.value = true
    sokoOrderMsg.value = t('Unganisha kwenye HotBando WiFi kukamilisha oda na kupata zawadi ya MB.', 'Connect to HotBando WiFi to complete order and receive MB bonus.')
    return
  }
  sokoOrderBusy.value = true
  sokoOrderMsg.value = ''
  sokoOrderErr.value = false
  try {
    const res = await hotspotPost('/soko/order', {
      items: cart.value.map(c => ({ product_id: c.id, quantity: c.qty })),
      phone_number: user.value?.phone_number || ''
    })
    if (res?.success) {
      fireConfetti()
      applyRewardSnapshot(res)
      bumpBalancePill()
      cart.value = []
      sokoOrderMsg.value = res.message || 'Oda imehifadhiwa!'
      showToast(res.message || 'Oda imehifadhiwa!')
      await Promise.allSettled([loadSokoProducts(), loadSokoOrders(), loadData({ background: true })])
      setTimeout(() => closeAllSheets(), 1200)
    } else {
      sokoOrderMsg.value = res?.message || 'Imeshindikana kuhifadhi oda.'
      sokoOrderErr.value = true
    }
  } catch (e) {
    sokoOrderMsg.value = e.response?.data?.message || 'Imeshindikana kuhifadhi oda.'
    sokoOrderErr.value = true
  } finally {
    sokoOrderBusy.value = false
  }
}

function toggleNotificationsDrawer() {
  activeSheet.value = 'notifications'
  if (unreadCount.value > 0) {
    hotspotPost('/notifications/read', {}).then(() => {
      notifications.value = notifications.value.map(n => ({ ...n, is_read: 1 }))
    }).catch(() => {})
  }
}

function fireConfetti() {
  const canvas = confettiCanvas.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = canvas.parentElement?.clientWidth || window.innerWidth
  canvas.height = canvas.parentElement?.clientHeight || window.innerHeight
  const pieces = Array.from({ length: 42 }, () => ({
    x: canvas.width / 2,
    y: canvas.height / 2,
    vx: (Math.random() - 0.5) * 10,
    vy: (Math.random() - 0.8) * 11,
    size: 4 + Math.random() * 5,
    color: ['#F08A4B', '#E06B2E', '#ffffff', '#86efac'][Math.floor(Math.random() * 4)],
    life: 60
  }))
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    let alive = false
    for (const p of pieces) {
      if (p.life <= 0) continue
      alive = true
      p.x += p.vx
      p.y += p.vy
      p.vy += 0.25
      p.life -= 1
      ctx.fillStyle = p.color
      ctx.fillRect(p.x, p.y, p.size, p.size)
    }
    if (alive) requestAnimationFrame(draw)
    else ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
  requestAnimationFrame(draw)
}

async function loadNotifications() {
  try {
    const r = await hotspotGet('/notifications')
    notifications.value = Array.isArray(r.notifications) ? r.notifications : []
    lastNotifFetchAt = Date.now()
  } catch {}
}

async function refreshConnectionStatus({ background = false } = {}) {
  try {
    const r = await hotspotGet('/device-status', { timeout: 6000 })
    const routerUp = typeof r?.connected === 'boolean'
      ? r.connected
      : (typeof r?.isConnectedToRouter === 'boolean' ? r.isConnectedToRouter : null)
    if (typeof routerUp === 'boolean') {
      connected.value = routerUp
      connectionStatusKnown.value = true
    } else if (!background && !connectionStatusKnown.value) {
      connected.value = false
    }
  } catch {
    if (!background && !connectionStatusKnown.value) connected.value = false
  }
}

async function loadData({ background = false, retriesRemaining = 1 } = {}) {
  if (loadPromise) return loadPromise
  // Installed PWA can open before session finishes or off-WiFi without a hotspot
  // session. Render the feed/packages immediately and wait for the reactive
  // store watcher once signed-in / WiFi session state is ready.
  if (!store.isLoggedIn || !store.onWifi) {
    user.value = store.user || null
    const freeBytes = Number(user.value?.free_bytes || 0)
    freeMB.value = (freeBytes / (1024 * 1024)).toFixed(2)
    paidActive.value = false
    paidMB.value = '0.00'
    hasActiveBalance.value = freeBytes > 0
    connected.value = false
    hasLoaded.value = true
    loading.value = false
    loadError.value = null
    return
  }
  const isInitialBlockingLoad = !hasLoaded.value && !background
  if (isInitialBlockingLoad) {
    loading.value = true
    loadError.value = null
  }
  loadPromise = (async () => {
    try {
      const r = await hotspotGet('/dashboard', {
        params: { t: Date.now() },
        timeout: 5000
      })
      if (r.redirect) {
        loading.value = false
        router.push('/hotspot/login')
        return
      }
      user.value = r.user || null
      if (r.user) {
        store.user = {
          ...store.user,
          ...r.user,
          mac_address: r.mac_address || r.user.mac_address || store.user?.mac_address,
          last_router_id: r.last_router_id || r.user.last_router_id || store.user?.last_router_id
        }
      }
      paidActive.value = typeof r.paidActive === 'boolean' ? r.paidActive : !!r.isActive
      hasActiveBalance.value = typeof r.hasActiveBalance === 'boolean'
        ? r.hasActiveBalance
        : (paidActive.value || Number(r.freeMB || 0) > 0)
      remainingSeconds.value = paidActive.value ? (Number(r.remainingSeconds) || 0) : 0
      freeMB.value = r.freeMB ?? '0.00'
      paidMB.value = paidActive.value ? (r.paidMB ?? '0.00') : '0.00'
      adsRemaining.value = Number(r.adsRemaining || 0)
      if (r.recommendationWindow) {
        recommendationWindow.value = r.recommendationWindow
        cooldownSecondsLeft.value = Number(r.recommendationWindow.cooldownSeconds || 0)
      }
      balanceSource.value = r.balanceSource || 'account_balance'
      balanceSyncedAt.value = r.balanceSyncedAt || null
      balanceFreshness.value = r.balanceFreshness || 'unverified'
      if (!hasActiveBalance.value && connected.value) {
        connected.value = false
      }
      hasLoaded.value = true
      lastDataFetchAt = Date.now()
      loadError.value = null
      loading.value = false
      const bgTasks = [refreshConnectionStatus({ background: true })]
      if (Date.now() - lastNotifFetchAt > 30000) bgTasks.push(loadNotifications())
      void Promise.allSettled(bgTasks)
    } catch (e) {
      if (e.response?.status === 401) {
        loading.value = false
        loadError.value = 'Muda wa kuingia umemalizika. Tafadhali ingia tena.'
        setTimeout(() => router.push('/hotspot/login'), 1500)
        return
      }
      if (hasLoaded.value || background) return

      const status = e.response?.status
      const isTransient = !e.response || e.code === 'ECONNABORTED' || status === 502 || status === 503 || status === 504
      if (isTransient && retriesRemaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, 300))
        loadPromise = null
        return loadData({ background: false, retriesRemaining: retriesRemaining - 1 })
      }

      loadError.value = status === 403
        ? 'Tafadhali unganisha kwanza kwenye WiFi ya HotBando.'
        : (status === 503 ? 'Mtandao unathibitishwa. Tafadhali jaribu tena baada ya sekunde chache.' : 'Imeshindikana kupakia taarifa. Tafadhali jaribu tena.')
      loading.value = false
    } finally {
      loadPromise = null
    }
  })()
  try {
    return await loadPromise
  } finally {
    if (isInitialBlockingLoad && !loadPromise) loading.value = false
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    if (!store.onWifi) void store.retrySession()
    if (hasLoaded.value) loadData({ background: true })
  }
}

const pendingRewardMB = ref(0)
const redeemingRewards = ref(false)
const partnerSummary = ref(null)

const partnerStatusLabel = computed(() => {
  const s = partnerSummary.value?.appStatus
  if (s === 'approved') return 'Approved'
  if (s === 'rejected') return 'Rejected'
  if (s === 'info') return 'Info Required'
  return 'Pending'
})

async function loadPartnerSummary() {
  if (!store.isLoggedIn && !user.value?.id) {
    partnerSummary.value = null
    return
  }
  try {
    const r = await apiGet('/partner-workspace/state')
    partnerSummary.value = r?.partner || null
  } catch {}
}

function openApplyPartnership() {
  router.push('/partner?onboard=1')
}

function openContentManagement() {
  router.push('/partner')
}

async function loadPendingRewards() {
  try {
    const r = await apiGet(`/app/rewards?device_token=${encodeURIComponent(ensureDeviceToken())}`)
    pendingRewardMB.value = Number(r.pending_mb || 0)
  } catch (_) {}
}

async function redeemNormalRewards() {
  if (redeemingRewards.value) return
  redeemingRewards.value = true
  try {
    const r = await apiPost('/app/rewards/redeem', {})
    showToast(r.message || t('Zawadi zimebadilishwa!', 'Rewards converted!'))
    await loadPendingRewards()
    await loadData({ background: true })
  } catch (err) {
    showToast(err.response?.data?.message || t('Imeshindikana kubadilisha zawadi.', 'Could not convert rewards.'))
  } finally {
    redeemingRewards.value = false
  }
}

watch(
  () => [store.initialized, store.onWifi, store.user?.id, adRewardsEnabled.value],
  ([initDone]) => {
    if (!initDone) return
    user.value = store.user || null
    if (!store.onWifi && activeTab.value === 'packages') {
      activeTab.value = 'home'
    }
    if (store.isLoggedIn && store.onWifi) {
      void loadData({ background: true })
      void loadPendingRewards()
      if (!packages.value.length) void loadPackages()
    }
    if (store.isLoggedIn) void loadPartnerSummary()
    void loadSocialFeed({ silent: true })
    if (store.onWifi && store.isLoggedIn) {
      void refreshConnectionStatus({ background: true })
    }
  }
)

watch(
  () => [filteredFeedAds.value.map(a => `${a.id}:${a.video_url || ''}`).join('|'), activeFeedIndex.value, activeTab.value],
  () => {
    void nextTick(() => playActiveFeedVideo())
  }
)

onMounted(async () => {
  if (!store.initialized) {
    void store.init()
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)
  document.addEventListener('pointerdown', unlockFeedSoundOnGesture, { passive: true })
  document.addEventListener('touchstart', unlockFeedSoundOnGesture, { passive: true })

  // Fetch social feed and marketplace immediately in parallel; Packages load when on WiFi.
  void loadSocialFeed().then(() => nextTick(() => playActiveFeedVideo()))
  void loadSokoProducts()
  if (store.onWifi) void loadPackages()
  if (store.onWifi && store.isLoggedIn) {
    void loadPendingRewards()
    void loadSokoOrders()
  }
  if (store.isLoggedIn) void loadPartnerSummary()
  await loadData()

  countdownTimer = setInterval(() => {
    if (remainingSeconds.value > 0) {
      remainingSeconds.value = Math.max(0, remainingSeconds.value - 1)
      if (remainingSeconds.value === 0) {
        paidActive.value = false
        paidMB.value = '0.00'
        hasActiveBalance.value = Number(freeMB.value || 0) > 0
        if (hasLoaded.value) void loadData({ background: true })
      }
    }

    if (cooldownSecondsLeft.value > 0) {
      cooldownSecondsLeft.value -= 1
      if (cooldownSecondsLeft.value === 0 && recommendationWindow.value.cooldownActive) {
        void loadSocialFeed({ silent: true })
      }
    }
  }, 1000)

  pollTimer = setInterval(() => {
    if (hasLoaded.value) loadData({ background: true })
  }, 45000)

  liveUsageSyncTimer = setInterval(() => {
    if (hasLoaded.value && connected.value && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      loadData({ background: true })
    }
  }, 15000)
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.removeEventListener('pointerdown', unlockFeedSoundOnGesture)
  document.removeEventListener('touchstart', unlockFeedSoundOnGesture)
  if (pollTimer) clearInterval(pollTimer)
  if (liveUsageSyncTimer) clearInterval(liveUsageSyncTimer)
  if (countdownTimer) clearInterval(countdownTimer)
  if (toastTimer) clearTimeout(toastTimer)
  if (bumpTimer) clearTimeout(bumpTimer)
  if (singleTapTimer) clearTimeout(singleTapTimer)
  if (rippleTimer) clearTimeout(rippleTimer)
  if (galleryTimer) clearInterval(galleryTimer)
  if (feedScrollRaf) cancelAnimationFrame(feedScrollRaf)
  if (deferredInitTimer) clearTimeout(deferredInitTimer)
  pauseFeedVideos()
  for (const timer of feedWatchIntervals.values()) clearInterval(timer)
  feedWatchIntervals.clear()
})

async function toggleConnection() {
  if (connBusy.value) return
  if (!store.onWifi) {
    connError.value = true
    connMsg.value = t('Unganisha kwanza kwenye HotBando WiFi.', 'Connect to HotBando WiFi first.')
    return
  }
  if (!store.isLoggedIn) {
    connError.value = true
    connMsg.value = t('Ingia (kama tayari una akaunti) au jisajili kwanza ili uunganishwe na kupata zawadi.', 'Sign in (if already registered) or create an account first to connect and unlock rewards.')
    showToast(connMsg.value)
    return
  }
  connBusy.value = true
  connMsg.value = ''
  try {
    const endpoint = connected.value ? '/disconnect' : '/connect'
    const r = await hotspotPost(endpoint)
    if (r.success) {
      store.mac = r.mac || store.mac
      store.routerID = r.routerID || store.routerID
      if (store.user) {
        store.user = { ...store.user, mac_address: store.mac || store.user.mac_address, last_router_id: store.routerID }
      }
    }
    connMsg.value = r.message || ''
    connError.value = !r.success
    if (r.success) {
      if (endpoint === '/disconnect') {
        connected.value = false
        connectionStatusKnown.value = true
      } else {
        await refreshConnectionStatus()
        if (!connected.value) {
          connMsg.value = 'Kifaa kimeidhinishwa na router; tunathibitisha kipindi cha HotSpot…'
          setTimeout(() => { refreshConnectionStatus({ background: true }) }, 1500)
        }
      }
      loadData({ background: true })
    }
  } catch {
    connError.value = true
    connMsg.value = 'Imeshindikana. Tafadhali jaribu tena.'
  } finally {
    connBusy.value = false
  }
}

function requestLogout() {
  if (logoutBusy.value) return
  showLogoutConfirm.value = true
}

function confirmLogout() {
  showLogoutConfirm.value = false
  void logout()
}

async function logout() {
  if (logoutBusy.value) return
  showLogoutConfirm.value = false
  logoutBusy.value = true
  try {
    await hotspotPost('/logout').catch(() => {})
  } finally {
    const wasOnWifi = store.onWifi
    await store.logout()
    user.value = null
    freeMB.value = '0.00'
    paidMB.value = '0.00'
    remainingSeconds.value = 0
    paidActive.value = false
    hasActiveBalance.value = false
    connected.value = false
    localStorage.removeItem('hotbando_session')
    sessionStorage.removeItem('hotbando_user')
    logoutBusy.value = false
    if (wasOnWifi) {
      router.replace('/hotspot/login')
    } else {
      showToast(t('Umetoka kwenye akaunti yako.', 'Signed out of your account.'))
    }
  }
}
</script>

<style scoped>
.stage {
  --hb-light: #F08A4B;
  --hb-mid: #E06B2E;
  --hb-deep: #C9521B;
  --spring: cubic-bezier(0.22, 1, 0.36, 1);
  width: 100%;
  height: 100dvh;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 20% 20%, var(--hb-app-stage-1) 0%, transparent 48%),
    radial-gradient(circle at 80% 80%, var(--hb-app-stage-2) 0%, transparent 52%),
    linear-gradient(160deg, var(--hb-app-stage-base-1) 0%, var(--hb-app-stage-base-2) 100%);
  position: relative;
  overflow: hidden;
  color: var(--hb-app-ink);
}

.app-shell {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--hb-app-shell);
  color: var(--hb-app-ink);
  display: flex;
}

.feed-media-stage {
  position: relative;
  flex: 1 1 0%;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 98px 8px 8px;
  background: transparent;
}
.feed-media-el {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  background: #000;
}

@media (min-width: 980px) {
  .stage { padding: 20px; }
  .app-shell {
    width: min(1600px, 100%);
    height: min(940px, 100%);
    border-radius: 28px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 30px 90px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.06);
  }
  .tab-page { padding-bottom: 0 !important; }
  #tab-home, #tab-packages, #tab-soko, #tab-setting { top: 0; bottom: 0; }
  #tab-home {
    left: 42%;
    right: 0;
    width: 58%;
    opacity: 1;
    visibility: visible;
    transform: none;
    pointer-events: auto;
    z-index: 2;
    border-left: 1px solid rgba(255, 255, 255, 0.12);
  }
  .feed-media-stage {
    padding: 92px 16px 10px;
  }
  #searchOverlay { left: 42%; right: 0; width: auto; }
  #tab-packages, #tab-soko, #tab-setting {
    left: 0;
    right: auto;
    width: 42%;
    opacity: 0;
    visibility: hidden;
    transform: none;
    z-index: 1;
  }
  #tab-packages {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    z-index: 2;
  }
  #tab-packages.active, #tab-soko.active, #tab-setting.active, #tab-soko.hb-desktop-soko-default {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    z-index: 4;
  }
  .mobile-nav-wrap {
    left: 12px !important;
    right: auto !important;
    width: calc(42% - 24px);
    bottom: 18px !important;
    z-index: 45;
  }
  #bottomNav.grid-cols-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  #bottomNav.grid-cols-4 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  #bottomNav [data-nav="home"] { display: none; }
  #commentsSheet { left: 42%; right: 0; width: auto; max-height: 76%; border-radius: 24px 24px 0 0; }
  #backdrop.comments-backdrop { left: 42%; }
  #adsGallerySheet { left: 0; right: 58%; width: auto; }
  .ads-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
  .ads-compact-player { max-width: 440px; margin-left: auto; margin-right: auto; }
}

.hb-btn-shake {
  animation: hbShake 0.72s cubic-bezier(0.36, 0.07, 0.19, 0.97) infinite;
}
@keyframes hbShake {
  0%, 100% { transform: translateX(0) rotate(0deg); }
  15% { transform: translateX(-5px) rotate(-1.2deg); }
  30% { transform: translateX(5px) rotate(1.2deg); }
  45% { transform: translateX(-4px) rotate(-0.8deg); }
  60% { transform: translateX(4px) rotate(0.8deg); }
  75% { transform: translateX(-2px) rotate(0deg); }
}

.glass-orange {
  position: relative;
  overflow: hidden;
  background: linear-gradient(145deg, rgba(255, 146, 74, 0.92) 0%, rgba(235, 108, 40, 0.84) 52%, rgba(201, 82, 27, 0.92) 100%);
  border: 1px solid rgba(255, 224, 195, 0.44);
  box-shadow: 0 12px 28px rgba(201, 82, 27, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.58);
}

.glass-orange-soft {
  position: relative;
  overflow: hidden;
  background: linear-gradient(145deg, rgba(255, 152, 84, 0.44) 0%, rgba(224, 107, 46, 0.36) 55%, rgba(145, 52, 14, 0.48) 100%);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 215, 185, 0.38);
  box-shadow: 0 16px 36px rgba(10, 4, 1, 0.45), 0 4px 16px rgba(240, 138, 75, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.52);
  transform: translateZ(0);
}

.glass-dark {
  position: relative;
  background: var(--hb-app-dark);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid var(--hb-app-glass-border);
  box-shadow: var(--hb-app-glass-shadow);
}

.glass-card {
  position: relative;
  overflow: hidden;
  background: var(--hb-app-glass);
  border: 1px solid var(--hb-app-glass-border);
  box-shadow: var(--hb-app-glass-shadow);
}

.glass-orb {
  position: relative;
  overflow: hidden;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.26) 0%, rgba(240, 138, 75, 0.20) 60%, rgba(60, 22, 6, 0.32) 100%);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 226, 204, 0.42);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.52);
}

.page-bg { background: radial-gradient(circle at 25% 10%, var(--hb-app-stage-1) 0%, transparent 60%); }

.hb-panel-bg {
  background: linear-gradient(180deg, #321409 0%, #1d0c05 52%, #110603 100%);
  color: #fff;
}
.hb-soko-sticky {
  background: rgba(24, 11, 5, 0.94);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.hb-soko-select {
  background-color: #2b140b;
  color: #fff;
}

/* Keep the full-bleed TikTok video stage dark with crisp white ink in BOTH light and dark themes */
.hb-video-stage {
  color: #fff;
}

/* ===== Premium Light Mode for Customer App ===== */
:root[data-theme="light"] .stage {
  background:
    radial-gradient(circle at 18% 12%, rgba(255, 138, 65, 0.10) 0%, transparent 45%),
    radial-gradient(circle at 85% 85%, rgba(234, 106, 36, 0.08) 0%, transparent 50%),
    linear-gradient(160deg, #FFF9F4 0%, #F3EAE1 100%);
  color: var(--hb-app-ink);
}
:root[data-theme="light"] .app-shell {
  background: var(--hb-app-shell);
  color: var(--hb-app-ink);
  border-color: var(--hb-app-glass-border);
}
:root[data-theme="light"] .hb-panel-bg {
  background: linear-gradient(180deg, #FFF9F5 0%, #F7F5F2 55%, #EFE6DC 100%);
  color: var(--hb-app-ink);
}
:root[data-theme="light"] .hb-soko-sticky {
  background: rgba(255, 250, 246, 0.95);
  border-bottom-color: var(--hb-app-line);
}
:root[data-theme="light"] .hb-soko-input-box {
  background: #FFFFFF !important;
  border-color: var(--hb-border) !important;
}
:root[data-theme="light"] .hb-soko-input-box input,
:root[data-theme="light"] .hb-soko-input-box i {
  color: var(--hb-app-ink) !important;
}
:root[data-theme="light"] .hb-soko-select {
  background-color: #FFFFFF !important;
  color: var(--hb-app-ink) !important;
  border-color: var(--hb-border) !important;
}
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .glass-card,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .glass-dark,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .glass-orb {
  background: var(--hb-app-glass);
  border-color: var(--hb-app-glass-border);
  box-shadow: var(--hb-app-glass-shadow);
  color: var(--hb-app-ink);
}
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white { color: var(--hb-app-ink) !important; }
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/40,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/45,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/50,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/55,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/60,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/65,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/70 { color: var(--hb-app-muted) !important; }
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/75,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/80,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/85,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .text-white\/90 { color: var(--hb-app-ink) !important; }
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .border-white\/10,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .border-white\/15,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .border-white\/20,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .border-white\/25 { border-color: var(--hb-app-line) !important; }
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .bg-white\/5,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .bg-white\/10,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .bg-white\/15,
:root[data-theme="light"] .app-shell :where(#tab-packages, #tab-soko, #tab-setting, #buySheet, #cartSheet, #notifSheet, #commentsSheet) .bg-white\/20 { background-color: var(--hb-app-chip) !important; }
:root[data-theme="light"] .app-shell .text-orange-300 { color: var(--hb-brand) !important; }
:root[data-theme="light"] .app-shell .text-orange-200 { color: var(--hb-brand-deep) !important; }
:root[data-theme="light"] .app-shell .bg-orange-300 { background-color: var(--hb-brand) !important; }
:root[data-theme="light"] .switch-track { background: rgba(29, 23, 19, 0.18); }

/* Video stage overlays keep crisp white ink over black video even in light mode */
:root[data-theme="light"] .app-shell .hb-video-stage .text-white,
:root[data-theme="light"] .app-shell .hb-video-stage .text-white\/75,
:root[data-theme="light"] .app-shell .hb-video-stage .text-white\/80,
:root[data-theme="light"] .app-shell .hb-video-stage .text-white\/85,
:root[data-theme="light"] .app-shell .hb-video-stage .text-white\/90 { color: #FFFFFF !important; }
:root[data-theme="light"] .app-shell .hb-video-stage .text-orange-200,
:root[data-theme="light"] .app-shell .hb-video-stage .text-orange-300 { color: #FDBA74 !important; }
:root[data-theme="light"] .app-shell .hb-video-stage .glass-orb {
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.24) 0%, rgba(240, 138, 75, 0.18) 60%, rgba(20, 10, 4, 0.45) 100%) !important;
  border-color: rgba(255, 226, 204, 0.4) !important;
  color: #FFFFFF !important;
}
:root[data-theme="light"] .app-shell .hb-video-stage.glass-dark {
  background: linear-gradient(160deg, rgba(32, 15, 7, 0.94) 0%, rgba(16, 7, 3, 0.97) 100%) !important;
  border-color: rgba(255, 200, 160, 0.28) !important;
  color: #FFFFFF !important;
}

/* Brand-filled controls keep crisp white ink */
:root[data-theme="light"] .app-shell .glass-orange,
:root[data-theme="light"] .app-shell .glass-orange *,
:root[data-theme="light"] .app-shell .balance-card,
:root[data-theme="light"] .app-shell .balance-card *,
:root[data-theme="light"] .app-shell .cta-shimmer,
:root[data-theme="light"] .app-shell .cta-shimmer *,
:root[data-theme="light"] .app-shell #bottomNav,
:root[data-theme="light"] .app-shell #bottomNav *,
:root[data-theme="light"] .app-shell #navIndicator { color: #fff !important; }
:root[data-theme="light"] .app-shell #bottomNav {
  background: linear-gradient(145deg, #FF9A54 0%, #EA6A24 100%) !important;
  border-color: rgba(255, 224, 195, 0.55) !important;
  box-shadow: 0 12px 28px rgba(234, 106, 36, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.45) !important;
}
:root[data-theme="light"] .app-shell .glass-orange { border-color: rgba(255, 224, 195, 0.5); }

.tap-scale {
  transition: transform 0.14s ease, opacity 0.14s ease;
  cursor: pointer;
}
.tap-scale:active { transform: scale(0.96); }

.cta-shimmer {
  position: relative;
  overflow: hidden;
  box-shadow: 0 10px 26px rgba(240, 138, 75, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.55);
}
.cta-shimmer::after {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 55%;
  height: 100%;
  background: linear-gradient(110deg, transparent 0%, rgba(255, 255, 255, 0.42) 50%, transparent 100%);
  transform: translate3d(-180%, 0, 0) skewX(-18deg);
  animation: sheenSweep 4s ease-in-out infinite;
  will-change: transform;
  pointer-events: none;
  z-index: 1;
}
@keyframes sheenSweep {
  0% { transform: translate3d(-180%, 0, 0) skewX(-18deg); }
  38%, 100% { transform: translate3d(260%, 0, 0) skewX(-18deg); }
}

.signal-ring { position: relative; }

.page-orbs { position: relative; }
.page-orbs::before,
.page-orbs::after {
  content: "";
  position: absolute;
  border-radius: 999px;
  pointer-events: none;
  z-index: 0;
}
.page-orbs::before {
  width: 300px;
  height: 300px;
  top: -60px;
  right: -80px;
  background: radial-gradient(circle, rgba(255, 145, 70, 0.42) 0%, rgba(240, 138, 75, 0.14) 45%, transparent 74%);
}
.page-orbs::after {
  width: 280px;
  height: 280px;
  bottom: 50px;
  left: -80px;
  background: radial-gradient(circle, rgba(224, 107, 46, 0.34) 0%, rgba(201, 82, 27, 0.10) 45%, transparent 74%);
}
.page-orbs > * { position: relative; z-index: 1; }

.smooth-scroll {
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-y: contain;
}

.feed-scroller {
  height: 100%;
  width: 100%;
  overflow-y: scroll;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  will-change: scroll-position;
  background: #000;
}
.feed-scroller::-webkit-scrollbar { display: none; }
.feed-item {
  position: relative;
  width: 100%;
  height: 100%;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  overflow: hidden;
  background: #000;
  contain: layout style paint;
}
.eq-bar {
  width: 3px;
  height: 15px;
  border-radius: 99px;
  background: #fff;
  transform-origin: bottom;
  will-change: transform;
  animation: eqBounce 0.85s ease-in-out infinite alternate;
}
@keyframes eqBounce {
  0% { transform: scaleY(0.32); }
  100% { transform: scaleY(1); }
}

#navIndicator {
  position: absolute;
  top: 6px;
  bottom: 6px;
  left: 6px;
  border-radius: 999px;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 210, 175, 0.14) 100%);
  border: 1px solid rgba(255, 255, 255, 0.4);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2);
  transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), width 0.12s ease;
  will-change: transform;
  pointer-events: none;
  z-index: 0;
}

.tab-page {
  position: absolute;
  inset: 0;
  opacity: 0;
  visibility: hidden;
  transform: translate3d(0, 6px, 0);
  pointer-events: none;
  contain: layout style paint;
  transition: opacity 0.16s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1), visibility 0s linear 0.16s;
  overflow: hidden;
}
.tab-page.active {
  opacity: 1;
  visibility: visible;
  transform: translate3d(0, 0, 0);
  pointer-events: auto;
  transition: opacity 0.16s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1), visibility 0s;
}

.sheet-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(8, 4, 2, 0.62);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s ease;
  z-index: 60;
}
.sheet-backdrop.open { opacity: 1; pointer-events: auto; }
.sheet-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  transform: translate3d(0, 105%, 0);
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  will-change: transform;
  z-index: 65;
}
.sheet-panel.open { transform: translate3d(0, 0, 0); }

.search-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  transform: translate3d(0, -112%, 0);
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  will-change: transform;
  z-index: 58;
}
.search-overlay.open { transform: translate3d(0, 0, 0); }

.toast {
  position: absolute;
  top: 56px;
  left: 50%;
  transform: translate(-50%, -18px) scale(0.94);
  opacity: 0;
  pointer-events: none;
  transition: all 0.32s var(--spring);
  z-index: 120;
}
.toast.show { transform: translate(-50%, 0) scale(1); opacity: 1; }

.switch-track {
  width: 48px;
  height: 28px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  padding: 3px;
  transition: background 0.25s ease;
  cursor: pointer;
}
.switch-track.on { background: linear-gradient(135deg, #F08A4B, #C9521B); }
.switch-thumb {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
  transition: transform 0.28s var(--spring);
}
.switch-track.on .switch-thumb { transform: translateX(20px); }

.no-scrollbar { scrollbar-width: none; -ms-overflow-style: none; }
.no-scrollbar::-webkit-scrollbar { display: none; }

.text-shadow-sm { text-shadow: 0 2px 10px rgba(0, 0, 0, 0.5); }

#confettiCanvas {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 95;
}

#balancePill.bump {
  animation: pillBump 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes pillBump {
  0% { transform: scale(1); }
  45% { transform: scale(1.16); }
  100% { transform: scale(1); }
}

.play-ripple {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 25;
  animation: ripplePop 0.65s ease-out forwards;
}
@keyframes ripplePop {
  0% { transform: scale(0.7); opacity: 0.95; }
  100% { transform: scale(1.25); opacity: 0; }
}

.floating-heart {
  position: fixed;
  font-size: 24px;
  pointer-events: none;
  animation: floatHeart 0.88s cubic-bezier(0.22, 1, 0.36, 1) forwards;
  filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.45));
}
@keyframes floatHeart {
  0% { transform: translate(-50%, -50%) scale(0.5); opacity: 1; }
  40% { transform: translate(calc(-50% + var(--dx, 0px)), -55px) scale(1.25); opacity: 1; }
  100% { transform: translate(calc(-50% + var(--dx, 0px)), -120px) scale(0.8); opacity: 0; }
}
</style>
