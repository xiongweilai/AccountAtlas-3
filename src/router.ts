import { createRouter, createWebHashHistory } from 'vue-router'
import { useSessionStore } from './stores/session'
// 首屏只预载登录页与首页；其余按路由拆包（xlsx / jszr 这些重依赖随之离开首屏）
import HomeView from './views/HomeView.vue'
import LoginView from './views/LoginView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { title: '登录', hideNav: true, public: true } },
    { path: '/', name: 'home', component: HomeView, meta: { title: '首页' } },
    { path: '/emails', name: 'emails', component: () => import('./views/EmailView.vue'), meta: { title: '邮箱' } },
    {
      path: '/emails/:id',
      name: 'email-detail',
      component: () => import('./views/EmailDetailView.vue'),
      meta: { title: '邮箱详情' }
    },
    { path: '/software', name: 'software', component: () => import('./views/SoftwareView.vue'), meta: { title: '软件' } },
    {
      path: '/software/:id',
      name: 'software-detail',
      component: () => import('./views/SoftwareDetailView.vue'),
      meta: { title: '软件详情' }
    },
    {
      path: '/accounts/:id',
      name: 'account-detail',
      component: () => import('./views/AccountDetailView.vue'),
      meta: { title: '账号详情' }
    },
    { path: '/relations', name: 'relations', component: () => import('./views/RelationsView.vue'), meta: { title: '关联中心' } },
    { path: '/vault', name: 'vault', component: () => import('./views/VaultView.vue'), meta: { title: '保险库' } },
    { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue'), meta: { title: '设置' } },
    { path: '/data', name: 'data', component: () => import('./views/DataView.vue'), meta: { title: '导入与备份' } },
    { path: '/todos', name: 'todos', component: () => import('./views/TodosView.vue'), meta: { title: '待办' } },
    { path: '/search', name: 'search', component: () => import('./views/SearchView.vue'), meta: { title: '搜索' } },
    { path: '/tags', name: 'tags', component: () => import('./views/TagsView.vue'), meta: { title: '标签' } },
    { path: '/trash', name: 'trash', component: () => import('./views/TrashView.vue'), meta: { title: '回收站' } },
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
