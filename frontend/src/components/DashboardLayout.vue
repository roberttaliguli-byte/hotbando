<template>
  <div class="hb-layout flex h-screen overflow-hidden" :class="{ 'admin-ui': compactAdmin }">
    <!-- Mobile overlay -->
    <div
      v-if="sidebarOpen"
      class="fixed inset-0 z-40 bg-black/60 lg:hidden"
      @click="sidebarOpen = false"
    ></div>

    <!-- Sidebar -->
    <aside
      class="hb-sidebar fixed top-0 left-0 z-50 h-full flex flex-col transition-transform duration-300 lg:translate-x-0"
      :class="[sidebarOpen ? 'translate-x-0' : '-translate-x-full', compactAdmin ? 'w-[244px] sm:w-[252px]' : 'w-[272px]']"
    >
      <!-- Logo -->
      <div class="flex items-center gap-2.5 border-b border-white/5" :class="compactAdmin ? 'px-4 py-3.5' : 'px-5 py-5'">
        <div class="rounded-xl flex items-center justify-center text-white font-bold flex-shrink-0" :class="compactAdmin ? 'w-8 h-8 text-sm' : 'w-9 h-9 text-base'" style="background: linear-gradient(135deg, #FF7A30, #ea6a24)">
          <i class="fas fa-wifi text-xs"></i>
        </div>
        <div class="min-w-0">
          <p class="text-white font-bold tracking-wide truncate" :class="compactAdmin ? 'text-xs' : 'text-sm'">HOTBANDO</p>
          <p class="text-orange-300/70 text-[10px] truncate">{{ title }}</p>
        </div>
        <button @click="sidebarOpen = false" class="ml-auto lg:hidden text-white/50 hover:text-white p-1">
          <i class="fas fa-times text-base"></i>
        </button>
      </div>

      <!-- Nav -->
      <nav class="flex-1 overflow-y-auto px-2.5 space-y-0.5" :class="compactAdmin ? 'py-2' : 'px-3 py-4 space-y-1'">
        <template v-for="group in navGroups" :key="group.label">
          <p class="font-bold uppercase tracking-wider text-orange-400/75 px-2.5" :class="compactAdmin ? 'text-[10px] pt-2.5 pb-1' : 'text-[11px] pt-4 pb-2'">{{ group.label }}</p>
          <router-link
            v-for="item in group.items"
            :key="item.path"
            :to="item.path"
            class="flex items-center rounded-lg transition-all duration-150"
            :class="[
              compactAdmin ? 'gap-2.5 px-2.5 py-1.5 text-xs' : 'gap-3 px-3 py-2.5 rounded-xl text-sm',
              isActive(item.path)
                ? 'text-white font-medium'
                : 'text-white/60 hover:text-white hover:bg-white/5'
            ]"
            :style="isActive(item.path) ? 'background: linear-gradient(135deg, #FF7A30, #ea6a24); box-shadow: 0 2px 10px rgba(255,122,48,0.28)' : ''"
            @click="sidebarOpen = false"
          >
            <i :class="item.icon" class="w-4 text-center text-xs"></i>
            <span class="truncate">{{ item.label }}</span>
          </router-link>
        </template>
      </nav>

      <!-- User bottom -->
      <div class="border-t border-white/5" :class="compactAdmin ? 'p-3' : 'p-4'">
        <div class="flex items-center gap-2.5 mb-2">
          <div class="rounded-full flex items-center justify-center text-white font-bold flex-shrink-0" :class="compactAdmin ? 'w-8 h-8 text-xs' : 'w-9 h-9 text-sm'" style="background: linear-gradient(135deg, #FF7A30, #ea6a24)">
            {{ userInitials }}
          </div>
          <div class="min-w-0">
            <p class="text-white font-medium truncate" :class="compactAdmin ? 'text-xs' : 'text-sm'">{{ user?.name || 'User' }}</p>
            <p class="text-orange-300/60 text-[10px] truncate">{{ user?.role || '' }}</p>
          </div>
        </div>
        <button
          @click="handleLogout"
          class="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg text-white/50 hover:text-red-400 hover:bg-white/5 transition-colors"
          :class="compactAdmin ? 'text-xs' : 'text-sm py-2 rounded-xl'"
        >
          <i class="fas fa-sign-out-alt"></i>
          <span>Logout</span>
        </button>
      </div>
    </aside>

    <!-- Main content -->
    <div class="flex-1 flex flex-col min-w-0" :class="compactAdmin ? 'lg:ml-[252px]' : 'lg:ml-[272px]'">
      <!-- Top header -->
      <header class="hb-topbar flex items-center justify-between px-3 sm:px-4 lg:px-5 flex-shrink-0 sticky top-0 z-30" :class="compactAdmin ? 'h-12' : 'h-14'">
        <!-- Left: hamburger + compact title/date -->
        <div class="flex items-center gap-2.5 min-w-0">
          <button @click="sidebarOpen = true" class="lg:hidden text-white/70 hover:text-white p-1.5 -ml-1 rounded-lg hover:bg-white/5 flex-shrink-0" aria-label="Menu">
            <i class="fas fa-bars text-base"></i>
          </button>
          <span v-if="compactAdmin && subtitle" class="lg:hidden text-xs sm:text-sm font-semibold text-white truncate">{{ subtitle }}</span>
          <div class="hidden sm:flex items-center gap-2 text-xs text-white/55">
            <i class="far fa-calendar-alt text-orange-400"></i>
            <span>{{ currentDate }}</span>
            <span class="text-white/20">|</span>
            <i class="far fa-clock text-orange-400"></i>
            <span>{{ currentTime }}</span>
          </div>
        </div>

        <!-- Right: appearance + notifications + user -->
        <div class="flex items-center gap-2 flex-shrink-0">
          <ThemeToggle compact />
          <!-- Notification bell -->
          <div class="relative">
            <button
              @click="showNotifications = !showNotifications"
              class="relative w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
              :class="showNotifications ? 'bg-orange-500/10 text-orange-400' : 'text-white/55 hover:text-white hover:bg-white/5'"
            >
              <i class="fas fa-bell text-xs"></i>
              <span v-if="unreadCount > 0" class="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[9px] rounded-full flex items-center justify-center font-bold">{{ unreadCount > 9 ? '9+' : unreadCount }}</span>
            </button>
            <!-- Notification dropdown -->
            <div v-if="showNotifications" class="hb-popover absolute right-0 mt-2 w-[min(20rem,calc(100vw-1.5rem))] rounded-xl shadow-2xl z-50" @click.self="showNotifications = false">
              <div class="p-2.5 border-b font-semibold text-xs text-white hb-border">Notifications</div>
              <div class="max-h-72 overflow-y-auto">
                <div v-for="n in notifications" :key="n.id" class="hb-notif-row px-3 py-2 border-b cursor-pointer transition-colors" :class="{ 'is-unread': !n.is_read }" @mouseover="$event.currentTarget.classList.add('is-hover')" @mouseleave="$event.currentTarget.classList.remove('is-hover')">
                  <div class="flex items-start gap-2">
                    <i class="fas fa-circle mt-1.5 text-[7px]" :class="n.notification_type === 'success' ? 'text-green-500' : n.notification_type === 'error' ? 'text-red-500' : 'text-blue-500'"></i>
                    <div class="flex-1 min-w-0">
                      <p class="text-xs font-medium text-white truncate">{{ n.title }}</p>
                      <p class="text-[11px] text-white/50 line-clamp-2">{{ n.message }}</p>
                    </div>
                  </div>
                </div>
                <div v-if="!notifications || !notifications.length" class="p-5 text-center text-xs text-white/40">No notifications</div>
              </div>
            </div>
          </div>

          <!-- User dropdown -->
          <div class="relative">
            <button
              @click="showUserMenu = !showUserMenu"
              class="flex items-center gap-1.5 px-1.5 py-1 rounded-lg hover:bg-white/5 transition-colors"
            >
              <div class="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-bold" style="background: linear-gradient(135deg, #FF7A30, #ea6a24)">
                {{ userInitials }}
              </div>
              <span class="hidden sm:block text-xs font-medium text-white/75 max-w-[120px] truncate">{{ user?.name || 'User' }}</span>
              <i class="fas fa-chevron-down text-[9px] text-white/35"></i>
            </button>
            <div v-if="showUserMenu" class="hb-popover absolute right-0 mt-2 w-48 rounded-xl shadow-2xl z-50 py-1">
              <div class="px-3.5 py-2.5 border-b hb-border">
                <p class="text-xs font-semibold text-white truncate">{{ user?.name || 'User' }}</p>
                <p class="text-[11px] text-white/45 truncate">{{ user?.email || '' }}</p>
              </div>
              <button @click="handleLogout" class="w-full flex items-center gap-2 px-3.5 py-2 text-xs text-red-400 hover:bg-white/5 transition-colors">
                <i class="fas fa-sign-out-alt"></i>
                Logout
              </button>
            </div>
          </div>
        </div>
      </header>

      <!-- Page content -->
      <main class="flex-1 overflow-y-auto overflow-x-hidden">
        <div :class="compactAdmin ? 'px-2.5 sm:px-4 lg:px-5 py-3 sm:py-4' : 'px-4 lg:px-6 py-6'" class="animate-pageEnter">
          <!-- Page header (desktop or non-compact) -->
          <div v-if="subtitle" :class="compactAdmin ? 'hidden lg:block mb-3' : 'mb-6'">
            <h1 :class="compactAdmin ? 'text-base font-bold text-white' : 'text-xl font-bold text-white'">{{ subtitle }}</h1>
          </div>
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import ThemeToggle from './ThemeToggle.vue'

const props = defineProps({
  title: { type: String, default: 'Panel' },
  subtitle: { type: String, default: '' },
  navItems: { type: Array, default: () => [] },
  user: { type: Object, default: () => ({}) },
  onLogout: { type: Function, default: () => {} },
  notifications: { type: Array, default: () => [] },
  unreadCount: { type: Number, default: 0 },
  compactAdmin: { type: Boolean, default: false }
})

const route = useRoute()
const sidebarOpen = ref(false)
const showNotifications = ref(false)
const showUserMenu = ref(false)
const currentDate = ref('')
const currentTime = ref('')

const userInitials = computed(() => {
  const name = props.user?.name || props.user?.email || 'U'
  return name.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase()
})

const navGroups = computed(() => {
  const groups = []
  let current = { label: '', items: [] }
  for (const item of props.navItems) {
    if (item.divider) {
      if (current.items.length) groups.push(current)
      current = { label: item.divider, items: [] }
    } else {
      current.items.push(item)
    }
  }
  if (current.items.length) groups.push(current)
  return groups
})

function isActive(path) {
  return route.path === path || route.path.startsWith(path + '/')
}

function handleLogout() {
  showUserMenu.value = false
  props.onLogout()
}

let timer
function updateClock() {
  const now = new Date()
  currentDate.value = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
  currentTime.value = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}

onMounted(() => {
  updateClock()
  timer = setInterval(updateClock, 30000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

watch(route, () => {
  showNotifications.value = false
  showUserMenu.value = false
})
</script>

<style scoped>
.hb-layout { background: var(--hb-canvas); color: var(--hb-text); }
.hb-sidebar {
  background: linear-gradient(180deg, var(--hb-sidebar-top) 0%, var(--hb-sidebar-bottom) 100%);
  border-right: 1px solid var(--hb-border);
}
.hb-topbar {
  background: var(--hb-header);
  border-bottom: 1px solid var(--hb-border);
}
.hb-popover {
  background: var(--hb-surface-raised);
  border: 1px solid var(--hb-border);
  box-shadow: var(--hb-shadow-pop);
}
.hb-border { border-color: var(--hb-border); }
.hb-notif-row {
  border-color: var(--hb-border);
  background: transparent;
}
.hb-notif-row.is-unread { background: var(--hb-brand-soft); }
.hb-notif-row.is-hover { background: var(--hb-hover-wash); }

@media print {
  .hb-layout {
    display: block !important;
    height: auto !important;
    overflow: visible !important;
    background: #fff !important;
    color: #111827 !important;
  }
  .hb-sidebar,
  .hb-topbar {
    display: none !important;
  }
  .hb-layout :deep(main),
  .hb-layout :deep(.flex-1) {
    height: auto !important;
    overflow: visible !important;
    margin-left: 0 !important;
    padding: 0 !important;
  }
}
</style>
