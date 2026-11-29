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

    /**
     * 注册。返回 needsConfirm 而不是在"需要邮箱确认"时抛错——
     * 那是成功路径，抛错会让界面把它当失败显示成红色错误。
     */
    async signUp(email: string, password: string): Promise<{ needsConfirm: boolean }> {
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
      if (error) throw new Error(error.message)
      if (!data.session) return { needsConfirm: true }
      this.applySession(data.session)
      return { needsConfirm: false }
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
    },

    /**
     * 修改登录密码。先用当前密码重新认证一次，避免"拿到别人未锁屏的浏览器就能改密码"。
     */
    async changePassword(current: string, next: string) {
      if (next.length < 8) throw new Error('新密码至少 8 位')
      if (!this.email) throw new Error('未登录')
      const { error: reauth } = await supabase.auth.signInWithPassword({ email: this.email, password: current })
      if (reauth) throw new Error('当前密码不正确')
      const { error } = await supabase.auth.updateUser({ password: next })
      if (error) throw new Error(error.message)
    }
  }
})
