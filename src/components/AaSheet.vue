<script setup lang="ts">
/**
 * 统一表单抽屉。
 *
 * 设计参考：移动端底部抽屉——标题区 + 可滚动表单区 + 吸底整行主按钮。
 * 比默认 v-dialog 的观感更接近原生 App，也解决了"按钮跟着内容跑、
 * 字段一多就要滚到底才能提交"的问题。
 *
 * 用法：
 *   <AaSheet v-model="dialog" title="新增邮箱" subtitle="…" submit-text="保存" submit-test-id="email-save" @submit="submit">
 *     <div class="aa-form-grid"> …字段… </div>
 *   </AaSheet>
 */
withDefaults(
  defineProps<{
    modelValue: boolean
    title: string
    subtitle?: string
    submitText?: string
    submitTestId?: string
    busy?: boolean
    disabled?: boolean
    maxWidth?: number
  }>(),
  { subtitle: '', submitText: '保存', submitTestId: '', busy: false, disabled: false, maxWidth: 560 }
)

const emit = defineEmits<{
  'update:modelValue': [boolean]
  submit: []
}>()
</script>

<template>
  <v-dialog
    class="aa-sheet-dialog"
    :model-value="modelValue"
    :max-width="maxWidth"
    scrollable
    transition="dialog-bottom-transition"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="aa-sheet">
      <header class="aa-sheet-head">
        <div class="flex-grow-1" style="min-width: 0">
          <div class="aa-sheet-title">{{ title }}</div>
          <div v-if="subtitle" class="aa-sheet-sub">{{ subtitle }}</div>
        </div>
        <button class="aa-sheet-close" type="button" aria-label="关闭" @click="emit('update:modelValue', false)">
          ✕
        </button>
      </header>

      <div class="aa-sheet-body">
        <slot />
      </div>

      <footer class="aa-sheet-foot">
        <button
          v-if="submitTestId"
          :data-testid="submitTestId"
          class="aa-sheet-submit"
          type="button"
          :disabled="busy || disabled"
          @click="emit('submit')"
        >
          {{ busy ? '处理中…' : submitText }}
        </button>
        <button
          v-else
          class="aa-sheet-submit"
          type="button"
          :disabled="busy || disabled"
          @click="emit('submit')"
        >
          {{ busy ? '处理中…' : submitText }}
        </button>
      </footer>
    </div>
  </v-dialog>
</template>
