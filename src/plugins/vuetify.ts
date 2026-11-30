import { createVuetify } from 'vuetify'
import { aliases as mdiAliases } from 'vuetify/iconsets/mdi'
import { atlasIconSet } from './icons'

export default createVuetify({
  theme: {
    defaultTheme: 'atlasLight',
    themes: {
      atlasLight: {
        dark: false,
        colors: {
          primary: '#1768D6',
          'on-primary': '#FFFFFF',
          secondary: '#6E6E73',
          surface: '#FFFFFF',
          background: '#F5F5F7',
          error: '#D93025',
          success: '#188038',
          warning: '#E37400',
          info: '#1A73E8',
          'on-surface': '#1D1D1F',
          'on-background': '#1D1D1F',
          'surface-variant': '#F2F2F5',
          'on-surface-variant': '#6E6E73'
        },
        variables: {
          'border-color': '#E6E6EB',
          'border-opacity': 1,
          'medium-emphasis-opacity': 0.72,
          'high-emphasis-opacity': 0.92
        }
      },
      atlasDark: {
        dark: true,
        colors: {
          primary: '#6BA1F8',
          'on-primary': '#0B1B33',
          secondary: '#A8A8AE',
          surface: '#1C1C1F',
          background: '#0F0F11',
          error: '#F28B82',
          success: '#81C995',
          warning: '#FDD663',
          info: '#6BA1F8',
          'on-surface': '#E8E8EA',
          'on-background': '#E8E8EA',
          'surface-variant': '#26262A',
          'on-surface-variant': '#A8A8AE'
        },
        variables: {
          'border-color': '#33333A',
          'border-opacity': 1,
          'medium-emphasis-opacity': 0.74,
          'high-emphasis-opacity': 0.94
        }
      }
    }
  },
  icons: {
    defaultSet: 'atlas',
    aliases: mdiAliases,
    sets: { atlas: atlasIconSet }
  },
  defaults: {
    global: { ripple: true },
    // 表单统一填充式：标签落在框内，视觉上更像原生 App（描边式去掉边框后标签会悬空）
    VTextField: { variant: 'filled', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VSelect: { variant: 'filled', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VTextarea: { variant: 'filled', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VBtn: { class: 'text-none', rounded: 'lg' },
    VCard: { rounded: 'lg', elevation: 0, border: true },
    VChip: { rounded: 'lg' },
    VDialog: { maxWidth: 460 },
    VList: { lines: 'two' },
    VProgressCircular: { color: 'primary' }
  }
})
