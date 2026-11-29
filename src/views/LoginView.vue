<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSessionStore } from '../stores/session'

const session = useSessionStore()
const router = useRouter()

const mode = ref<'in' | 'up'>('in')
const email = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')
const sent = ref(false)
const confirmSent = ref(false)

const title = computed(() => (mode.value === 'in' ? '登录' : '创建账号'))

async function submit() {
  error.value = ''
  busy.value = true
  try {
    if (mode.value === 'in') {
      await session.signIn(email.value, password.value)
    } else {
      const { needsConfirm } = await session.signUp(email.value, password.value)
      if (needsConfirm) {
        confirmSent.value = true
        return
      }
    }
    await router.replace('/')
  } catch (e) {
    error.value = friendlyError(e, '操作失败')
  } finally {
    busy.value = false
  }
}

async function magic() {
  error.value = ''
  if (!email.value.trim()) {
    error.value = '先填邮箱地址'
    return
  }
  busy.value = true
  try {
    await session.sendMagicLink(email.value)
    sent.value = true
  } catch (e) {
    error.value = friendlyError(e, '发送失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="d-flex align-center justify-center" style="min-height: 100vh; padding: 24px">
    <div style="width: 100%; max-width: 400px">
      <div class="text-center mb-7">
        <div class="aa-icon-tile mx-auto mb-4" style="width: 56px; height: 56px; border-radius: 16px">
          <v-icon icon="mdi-atlas" size="26" />
        </div>
        <h1 class="text-h5 font-weight-bold mb-1">Account Atlas</h1>
        <p class="aa-subtitle mb-0">个人数字身份与应用关系管理中心</p>
      </div>

      <v-card>
        <v-tabs v-model="mode" grow density="compact" class="px-3 pt-2">
          <v-tab value="in">登录</v-tab>
          <v-tab value="up">注册</v-tab>
        </v-tabs>
        <v-card-text class="pt-4">
          <v-text-field v-model="email" label="邮箱" type="email" autocomplete="username" prepend-inner-icon="mdi-email-outline" />
          <v-text-field
            v-model="password"
            label="密码"
            type="password"
            autocomplete="current-password"
            prepend-inner-icon="mdi-lock-outline"
            @keyup.enter="submit"
          />
          <v-btn block color="primary" size="large" :loading="busy" class="mt-2" @click="submit">{{ title }}</v-btn>
          <v-btn block variant="text" :disabled="busy || sent" class="mt-1" @click="magic">
            {{ sent ? '登录链接已发送' : '改用邮箱链接登录' }}
          </v-btn>
          <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-2">{{ error }}</v-alert>
          <v-alert v-if="sent" type="success" variant="tonal" density="compact" class="mt-2">请到邮箱点击链接完成登录。</v-alert>
          <v-alert v-if="confirmSent" type="success" variant="tonal" density="compact" class="mt-2">注册成功，请到邮箱点击确认链接后再登录。</v-alert>
        </v-card-text>
      </v-card>

      <p class="aa-subtitle text-center mt-6 mb-0">数据存在你自己的 Supabase 项目，行级权限保证只有你能读写。</p>
    </div>
  </div>
</template>
