import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { useThemeStore } from './stores/theme'
import './styles/theme.css'
import './styles/main.css'
import './styles/light-overrides.css'

if (typeof window !== 'undefined' && window.tailwind) {
  window.tailwind.config = {
    theme: {
      fontFamily: { sans: ['Poppins', 'sans-serif'] },
      extend: {
        colors: {
          brand: { 50: '#fff7ed', 100: '#ffedd5', 200: '#fed7aa', 300: '#fdba74', 400: '#fb923c', 500: '#FF7A30', 600: '#ea6a24', 700: '#c25a1e', 800: '#9a4a18', 900: '#7a3a12' }
        }
      }
    }
  }
}

const app = createApp(App)
app.use(createPinia())
app.use(router)
useThemeStore().init()
app.mount('#app')
