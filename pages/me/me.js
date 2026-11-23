const store = require('../../utils/store')
const tt = require('../../utils/timetable')
const ui = require('../../utils/ui')
const D = require('../../utils/defaults')

const REMIND_OPTIONS = ['不提醒', '提前 5 分钟', '提前 10 分钟', '提前 15 分钟', '提前 20 分钟', '提前 30 分钟']
const REMIND_VALUES = [0, 5, 10, 15, 20, 30]

const WEEK_OPTIONS = []
for (let i = 1; i <= 30; i++) WEEK_OPTIONS.push(i + ' 周')

function maskAccount(user) {
  if (!user) return '已登录'
  const email = user.email || (user.raw && user.raw.email)
  if (email) {
    const parts = String(email).split('@')
    if (parts.length === 2) {
      const name = parts[0]
      const head = name.slice(0, 1)
      return head + '***@' + parts[1]
    }
    return '***'
  }
  const phone = user.phone || (user.raw && user.raw.phone)
  if (phone) {
    const s = String(phone)
    return s.length > 6 ? s.slice(0, 3) + '****' + s.slice(-2) : '***'
  }
  return '微信登录'
}

Page({
  data: {
    loading: true,
    nickname: '',
    accountText: '',
    remindOptions: REMIND_OPTIONS,
    remindIndex: 3,
    vibrate: true,
    sound: true,
    semesterStart: '',
    weekOptions: WEEK_OPTIONS,
    weekIndex: 17,
    sections: [],
    showSections: false,
    courseCount: 0,
    classroomCount: 0,
    records: [],
    syncing: false,
  },

  profile: null,
  session: null,
  courses: [],

  onShow() {
    this.load()
  },

  async load() {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return
    this.session = session

    try {
      const profile = await store.loadProfile().catch(() => null)
      this.profile = profile
      if (profile) app.setProfile(profile)

      const courses = await store.listCourses().catch(() => [])
      const classrooms = await store.listClassrooms().catch(() => [])
      const records = await store.listImportRecords(10).catch(() => [])
      this.courses = courses
      app.globalData.courses = courses
      app.globalData.coursesLoaded = true
      app.globalData.coursesDirty = false

      const sections = tt.normalizeSections(profile && profile.sections)
      const remindValue = Number(profile && profile.remind_before !== undefined ? profile.remind_before : 15)
      let remindIndex = REMIND_VALUES.indexOf(remindValue)
      if (remindIndex < 0) remindIndex = 3

      this.setData({
        loading: false,
        nickname: (profile && profile.nickname) || '',
        accountText: maskAccount(session.user),
        remindIndex,
        vibrate: !profile || profile.vibrate_enabled !== false,
        sound: !profile || profile.sound_enabled !== false,
        semesterStart: (profile && profile.semester_start) || '',
        weekIndex: Math.max(0, Number((profile && profile.total_weeks) || 18) - 1),
        sections: sections.map(s => ({ index: s.index, start: s.start, end: s.end })),
        courseCount: courses.length,
        classroomCount: classrooms.length,
        records: records.map(r => ({
          id: r.id,
          fileName: r.file_name,
          fileType: r.file_type,
          courseCount: r.course_count,
          createdAt: String(r.created_at || '').replace('T', ' ').slice(0, 16),
        })),
      })
    } catch (error) {
      this.setData({ loading: false })
      ui.toast(store.friendlyError(error, '加载失败'))
    }
  },

  async patchProfile(patch) {
    const app = getApp()
    const saved = await store.saveProfile(patch, this.profile && this.profile.id)
    this.profile = saved
    app.setProfile(saved)
    return saved
  },

  onNicknameInput(e) {
    this.setData({ nickname: e.detail.value })
  },

  async onNicknameBlur(e) {
    const nickname = String(e.detail.value || '').trim()
    if (nickname === ((this.profile && this.profile.nickname) || '')) return
    try {
      await this.patchProfile({ nickname })
    } catch (error) {
      ui.toast(store.friendlyError(error, '昵称保存失败'))
    }
  },

  async onRemindChange(e) {
    const index = Number(e.detail.value)
    this.setData({ remindIndex: index })
    try {
      await this.patchProfile({ remind_before: REMIND_VALUES[index] })
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  async onVibrateChange(e) {
    const value = e.detail.value
    this.setData({ vibrate: value })
    try {
      await this.patchProfile({ vibrate_enabled: value })
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  async onSoundChange(e) {
    const value = e.detail.value
    this.setData({ sound: value })
    try {
      await this.patchProfile({ sound_enabled: value })
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  async onSemesterChange(e) {
    const value = e.detail.value
    this.setData({ semesterStart: value })
    const app = getApp()
    app.globalData.coursesDirty = true
    try {
      await this.patchProfile({ semester_start: value })
      ui.toast('开学日期已保存')
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  async onClearSemester() {
    this.setData({ semesterStart: '' })
    const app = getApp()
    app.globalData.coursesDirty = true
    try {
      await this.patchProfile({ semester_start: '' })
      ui.toast('已清除')
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  async onWeekChange(e) {
    const index = Number(e.detail.value)
    this.setData({ weekIndex: index })
    const app = getApp()
    app.globalData.coursesDirty = true
    try {
      await this.patchProfile({ total_weeks: index + 1 })
    } catch (error) {
      ui.toast(store.friendlyError(error, '设置保存失败'))
    }
  },

  toggleSections() {
    this.setData({ showSections: !this.data.showSections })
  },

  onSectionInput(e) {
    const index = Number(e.currentTarget.dataset.index)
    const field = e.currentTarget.dataset.field
    const sections = this.data.sections.map(item =>
      item.index === index ? Object.assign({}, item, { [field]: e.detail.value }) : item
    )
    this.setData({ sections })
  },

  async onSaveSections() {
    const app = getApp()
    app.globalData.coursesDirty = true
    try {
      await this.patchProfile({ sections: this.data.sections })
      ui.toast('作息时间已保存', 'success')
    } catch (error) {
      ui.toast(store.friendlyError(error, '保存失败'))
    }
  },

  async onResetSections() {
    const ok = await ui.confirm('恢复成常见的作息时间（第1节 08:00 开始）？', '恢复默认作息')
    if (!ok) return
    const app = getApp()
    app.globalData.coursesDirty = true
    try {
      await this.patchProfile({ sections: D.DEFAULT_SECTIONS })
      this.setData({ sections: D.DEFAULT_SECTIONS.map(s => ({ ...s })) })
      ui.toast('已恢复默认作息')
    } catch (error) {
      ui.toast(store.friendlyError(error, '保存失败'))
    }
  },

  async onSyncCalendar() {
    if (this.data.syncing) return
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return
    if (!this.courses.length) {
      ui.toast('还没有课程，先导入课表')
      return
    }
    const remindBefore = REMIND_VALUES[this.data.remindIndex]
    const sections = app.sections()
    const now = new Date()
    const weekStart = tt.startOfWeek(now)

    const events = []
    for (let i = 0; i < 7; i++) {
      const date = tt.addDays(weekStart, i)
      tt.coursesForDate(this.courses, sections, date, this.data.semesterStart).forEach(course => {
        const startMinutes = course.range.startMinutes
        const endMinutes =
          course.range.endMinutes === null ? startMinutes + 45 : course.range.endMinutes
        if (startMinutes === null || endMinutes === null) return
        const start = new Date(date)
        start.setHours(Math.floor(startMinutes / 60), startMinutes % 60, 0, 0)
        const end = new Date(date)
        end.setHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0)
        events.push({
          title: course.name,
          location: course.location || '',
          description: course.teacher ? '任课教师：' + course.teacher : '来自智能课表',
          start: Math.floor(start.getTime() / 1000),
          end: Math.floor(end.getTime() / 1000),
        })
      })
    }

    if (!events.length) {
      ui.toast('本周没有可同步的课程')
      return
    }

    const ok = await ui.confirm(
      '将把本周的 ' + events.length + ' 节课写入手机系统日历，由系统负责提醒。继续吗？',
      '同步到手机日历'
    )
    if (!ok) return

    this.setData({ syncing: true })
    let success = 0
    let denied = false
    for (let i = 0; i < events.length; i++) {
      const item = events[i]
      const result = await new Promise(resolve => {
        wx.addPhoneCalendar({
          title: item.title,
          location: item.location,
          description: item.description,
          startTime: item.start,
          endTime: item.end,
          alarm: remindBefore > 0,
          alarmOffset: remindBefore > 0 ? -remindBefore : 0,
          success: () => resolve('ok'),
          fail: err => resolve(err && err.errMsg ? err.errMsg : 'fail'),
        })
      })
      if (result === 'ok') success += 1
      else if (/auth|deny|permission/i.test(result)) denied = true
    }
    this.setData({ syncing: false })

    if (success === events.length) {
      ui.toast('已同步 ' + success + ' 节课到手机日历', 'success')
    } else if (denied) {
      ui.alert('日历权限未开启，请在「设置 → 隐私」里允许后重试。', '需要日历权限')
    } else {
      ui.alert('成功同步 ' + success + ' / ' + events.length + ' 节，其余可能因重复已存在。', '同步完成')
    }
  },

  goImport() {
    wx.navigateTo({ url: '/packageImport/pages/import/import' })
  },

  async onClearCourses() {
    const ok = await ui.confirm(
      '将删除你账号下的全部 ' + this.data.courseCount + ' 条课程记录，删除后无法恢复。确定继续吗？',
      '清空课表'
    )
    if (!ok) return
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return
    ui.loading('正在清空')
    try {
      const removed = await store.removeAllCourses()
      app.globalData.courses = []
      app.globalData.coursesDirty = true
      app.globalData.coursesLoaded = false
      ui.hideLoading()
      ui.toast('已删除 ' + removed + ' 条课程')
      this.load()
    } catch (error) {
      ui.hideLoading()
      ui.toast(store.friendlyError(error, '清空失败'))
    }
  },

  async onSignOut() {
    const ok = await ui.confirm('退出后需要重新登录才能查看课表。确定退出吗？', '退出登录')
    if (!ok) return
    await store.signOut()
    const app = getApp()
    app.clearSession()
    app.globalData.coursesDirty = true
    app.globalData.coursesLoaded = false
    wx.reLaunch({ url: '/pages/login/login' })
  },

  goTimetable() {
    wx.switchTab({ url: '/pages/timetable/timetable' })
  },

  copyIcp() {
    wx.setClipboardData({ data: '蒙ICP备2026013078号-1X', fail() {} })
  },
})
