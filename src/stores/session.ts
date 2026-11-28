import { defineStore } from 'pinia'
import { supabase } from '../lib/supabase'

export const useSessionStore = defineStore('session', {
  state: () => ({
    ready: false,
    userId: '',
    email: ''
  }),

  getters: {
    signedIn: (s) => Boolean(s.userId)
  },

  actions: {
    async init() {
      const { data } = await supabase.auth.getSession()
      this.applySession(data.session)
      this.ready = true
      supabase.auth.onAuthStateChange((_event, session) => {
        this.applySession(session)
      })
    },

    applySession(session: { user?: { id: string; email?: string | null } } | null) {
      this.userId = session?.user?.id ?? ''
      this.email = session?.user?.email ?? ''
    },

    async signIn(email: string, password: string) {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw new Error(error.message)
      const { data } = await supabase.auth.getSession()
      this.applySession(data.session)
    },

    async signUp(email: string, password: string) {
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
      if (error) throw new Error(error.message)
      if (!data.session) throw new Error('注册成功，但需要邮箱确认后才能登录')
      this.applySession(data.session)
    },

    async sendMagicLink(email: string) {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + window.location.pathname }
      })
      if (error) throw new Error(error.message)
    },

    async signOut() {
      await supabase.auth.signOut()
      this.userId = ''
      this.email = ''
    }
  }
})
