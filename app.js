const { cloud } = require('./utils/cloud')
const store = require('./utils/store')

App({
  globalData: {
    session: null,
    profile: null,
    courses: [],
    classrooms: [],
    bootstrapped: false,
  },

  onLaunch() {
    this.globalData.ready = this.bootstrap()
  },

  async bootstrap() {
    try {
      const session = await store.getSession()
      this.globalData.session = session || null
      if (session) {
        this.globalData.profile = await store.loadProfile()
      }
    } catch (error) {
      // 启动阶段失败不阻塞进入登录页，具体错误在各页面按需提示。
      console.error('[智能课表] 启动初始化失败', error && error.message)
    }
    this.globalData.bootstrapped = true
    return this.globalData.session
  },

  /** 等待启动初始化完成 */
  whenReady() {
    return this.globalData.ready || Promise.resolve(this.globalData.session)
  },

  /**
   * 需要登录的数据操作前调用。
   * 返回会话对象；未登录时跳转登录页并返回 null。
   */
  async ensureSession() {
    await this.whenReady()
    if (this.globalData.session) return this.globalData.session
    const session = await store.getSession()
    if (session) {
      this.globalData.session = session
      return session
    }
    const pages = getCurrentPages()
    const current = pages.length ? pages[pages.length - 1].route : ''
    if (current !== 'pages/login/login') {
      wx.reLaunch({ url: '/pages/login/login' })
    }
    return null
  },

  setSession(session) {
    this.globalData.session = session || null
  },

  clearSession() {
    this.globalData.session = null
    this.globalData.profile = null
    this.globalData.courses = []
    this.globalData.classrooms = []
  },

  setProfile(profile) {
    this.globalData.profile = profile || null
  },

  /** 当前生效的节次时间表 */
  sections() {
    const profile = this.globalData.profile
    return store.normalizeSections(profile && profile.sections)
  },

  cloud() {
    return cloud
  },
})
