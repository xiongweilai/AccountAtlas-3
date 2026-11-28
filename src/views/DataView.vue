<template>
  <div class="aa-page">
    <h1 class="text-h5 font-weight-bold mb-5">导入与备份</h1>
    <v-card>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-database-arrow-down-outline" size="24" /></div>
        <div class="aa-empty-title">还没有可导入的数据</div>
        <div class="aa-empty-desc">支持 XLSX、XLS、CSV、JSON、HTML、TXT。导入前会做字段映射、去重与冲突预览。</div>
      </div>
      <v-divider />
      <v-card-text>
        <v-alert type="info" variant="tonal" density="compact">P4 接入智能导入、批次记录与撤销、导出与迁移。</v-alert>
      </v-card-text>
    </v-card>
  </div>
</template>
