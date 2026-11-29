import { createRouter, createWebHashHistory } from 'vue-router'
import { useSessionStore } from './stores/session'
import HomeView from './views/HomeView.vue'
import LoginView from './views/LoginView.vue'
import EmailView from './views/EmailView.vue'
import SoftwareView from './views/SoftwareView.vue'
import SoftwareDetailView from './views/SoftwareDetailView.vue'
import AccountDetailView from './views/AccountDetailView.vue'
import RelationsView from './views/RelationsView.vue'
import VaultView from './views/VaultView.vue'
import SettingsView from './views/SettingsView.vue'
import DataView from './views/DataView.vue'
import TodosView from './views/TodosView.vue'
import SearchView from './views/SearchView.vue'
import TagsView from './views/TagsView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { title: '登录', hideNav: true, public: true } },
    { path: '/', name: 'home', component: HomeView, meta: { title: '首页' } },
    { path: '/emails', name: 'emails', component: EmailView, meta: { title: '邮箱' } },
    { path: '/software', name: 'software', component: SoftwareView, meta: { title: '软件' } },
    { path: '/software/:id', name: 'software-detail', component: SoftwareDetailView, meta: { title: '软件详情' } },
    { path: '/accounts/:id', name: 'account-detail', component: AccountDetailView, meta: { title: '账号详情' } },
    { path: '/relations', name: 'relations', component: RelationsView, meta: { title: '关联中心' } },
    { path: '/vault', name: 'vault', component: VaultView, meta: { title: '保险库' } },
    { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '设置' } },
    { path: '/data', name: 'data', component: DataView, meta: { title: '导入与备份' } },
    { path: '/todos', name: 'todos', component: TodosView, meta: { title: '待办' } },
    { path: '/search', name: 'search', component: SearchView, meta: { title: '搜索' } },
    { path: '/tags', name: 'tags', component: TagsView, meta: { title: '标签' } },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

router.beforeEach(async (to) => {
  const session = useSessionStore()
  if (!session.ready) await session.init()
  if (to.meta.public) return true
  if (!session.signedIn) return { path: '/login', replace: true }
  return true
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${String(to.meta.title)} · Account Atlas 3` : 'Account Atlas 3'
})

export default router
