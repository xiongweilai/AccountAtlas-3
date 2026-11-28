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
          primary: '#1A73E8',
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
    VTextField: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VSelect: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VTextarea: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
    VBtn: { class: 'text-none', rounded: 'lg' },
    VCard: { rounded: 'lg', elevation: 0, border: true },
    VChip: { rounded: 'lg' },
    VDialog: { maxWidth: 460 },
    VList: { lines: 'two' },
    VProgressCircular: { color: 'primary' }
  }
})
