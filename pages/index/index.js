const store = require('../../utils/store')
const tt = require('../../utils/timetable')
const ui = require('../../utils/ui')

const REMIND_KEY = 'smart_timetable_reminded'
const FULL_RENDER_EVERY = 20

function loadReminded() {
  try {
    const saved = wx.getStorageSync(REMIND_KEY)
    const today = tt.formatDate(new Date())
    if (saved && saved.date === today && saved.keys) return saved.keys
  } catch (e) {
    // 忽略读取失败
  }
  return {}
}

function saveReminded(keys) {
  try {
    wx.setStorageSync(REMIND_KEY, { date: tt.formatDate(new Date()), keys })
  } catch (e) {
    // 忽略写入失败
  }
}

function greetingOf(hour) {
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

Page({
  data: {
    loading: true,
    greeting: '',
    dateText: '',
    weekText: '',
    nickname: '',
    todayCourses: [],
    totalToday: 0,
    totalWeek: 0,
    current: null,
    next: null,
    remindBefore: 15,
    hasCourses: false,
    semesterHint: '',
  },

  sections: null,
  semesterStart: '',
  totalWeeks: 18,
  remindBefore: 15,
  timer: null,
  tickCount: 0,
  remindedKeys: null,
  audio: null,

  onLoad() {
    this.remindedKeys = loadReminded()
  },

  onShow() {
    this.refreshAll()
    this.startTick()
  },

  onHide() {
    this.stopTick()
  },

  onUnload() {
    this.stopTick()
    if (this.audio) {
      try {
        this.audio.destroy()
      } catch (e) {
        // 忽略销毁失败
      }
      this.audio = null
    }
  },

  onPullDownRefresh() {
    this.refreshAll().then(() => wx.stopPullDownRefresh())
  },

  onShareAppMessage() {
    return {
      title: '智能课表 · 上课提醒 + 空教室查询',
      path: '/pages/index/index',
    }
  },

  startTick() {
    if (this.timer) return
    this.tickCount = 0
    this.timer = setInterval(() => this.onTick(), 1000)
  },

  stopTick() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  },

  /** 每秒只刷新倒计时；每 20 秒做一次完整渲染并检查提醒 */
  onTick() {
    this.tickCount += 1
    if (this.tickCount % FULL_RENDER_EVERY === 0) {
      this.renderDynamic(true)
      return
    }
    this.renderClock()
  },

  async refreshAll() {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return

    let profile = null
    try {
      profile = await store.loadProfile()
    } catch (error) {
      console.error('[智能课表] 设置加载失败', error && error.message)
    }

    let courses = []
    try {
      courses = await store.listCourses()
    } catch (error) {
      this.setData({ loading: false })
      ui.toast(store.friendlyError(error, '课表加载失败'))
      return
    }

    app.globalData.courses = courses
    app.globalData.coursesLoaded = true
    app.globalData.coursesDirty = false
    if (profile) app.setProfile(profile)

    this.sections = tt.normalizeSections(profile && profile.sections)
    this.semesterStart = (profile && profile.semester_start) || ''
    this.totalWeeks = Number((profile && profile.total_weeks) || 18)
    this.remindBefore = Number(
      profile && profile.remind_before !== undefined ? profile.remind_before : 15
    )

    const now = new Date()
    this.setData({
      loading: false,
      nickname: (profile && profile.nickname) || '',
      greeting: greetingOf(now.getHours()),
      dateText: this.buildDateText(now),
      remindBefore: this.remindBefore,
      hasCourses: courses.length > 0,
      semesterHint: this.semesterStart
        ? ''
        : '还没设置开学日期，先在「我的」里填上，才能算出当前是第几周',
    })
    this.renderDynamic(true)
  },

  buildDateText(now) {
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    return now.getMonth() + 1 + '月' + now.getDate() + '日 · ' + weekdays[now.getDay()]
  },

  buildWeekText(now) {
    const week = tt.semesterWeek(this.semesterStart, now)
    if (week === null) return '未设置开学日期'
    if (week > this.totalWeeks) return '学期已结束'
    return '第 ' + week + ' 周'
  },

  sectionsOf() {
    return this.sections || tt.normalizeSections(null)
  },

  buildCurrentView(current, now) {
    if (!current) return null
    const endMinutes =
      current.range.endMinutes === null
        ? current.range.startMinutes + 45
        : current.range.endMinutes
    const nowMin = tt.nowMinutes(now)
    const total = Math.max(1, endMinutes - current.range.startMinutes)
    const passed = Math.max(0, Math.min(total, nowMin - current.range.startMinutes))
    return {
      name: current.name,
      teacher: current.teacher || '',
      location: current.location || '',
      timeText: current.range.start + ' - ' + current.range.end,
      remainText: tt.humanDuration(endMinutes - nowMin),
      percent: Math.round((passed / total) * 100),
      color: current.color,
    }
  },

  buildNextView(next) {
    if (!next) return null
    return {
      name: next.course.name,
      teacher: next.course.teacher || '',
      location: next.course.location || '',
      timeText: next.course.range.start + ' - ' + next.course.range.end,
      dayLabel: tt.relativeDayLabel(next.dayOffset),
      dateText: tt.formatMonthDay(next.date),
      countdownText: tt.humanDuration(next.minutesUntil),
      urgent: next.minutesUntil <= this.remindBefore,
      color: next.course.color,
      sectionText: tt.sectionLabel(next.course),
    }
  },

  /** 轻量刷新：只更新正在上的课与下一节课 */
  renderClock() {
    const courses = getApp().globalData.courses || []
    const sections = this.sectionsOf()
    const now = new Date()
    const current = tt.findCurrentCourse(courses, sections, this.semesterStart, now)
    const next = tt.findNextCourse(
      courses,
      sections,
      this.semesterStart,
      this.totalWeeks,
      now
    )
    this.setData({
      current: this.buildCurrentView(current, now),
      next: this.buildNextView(next),
    })
    this.checkReminder(next, now)
  },

  renderDynamic(checkRemind) {
    const courses = (getApp().globalData.courses || []).slice()
    const sections = this.sectionsOf()
    const now = new Date()
    const nowMin = tt.nowMinutes(now)

    const current = tt.findCurrentCourse(courses, sections, this.semesterStart, now)
    const next = tt.findNextCourse(courses, sections, this.semesterStart, this.totalWeeks, now)

    const today = tt.coursesForDate(courses, sections, now, this.semesterStart)
    const todayCourses = today.map(item => {
      const endMinutes =
        item.range.endMinutes === null ? item.range.startMinutes : item.range.endMinutes
      return {
        id: item.id,
        name: item.name,
        teacher: item.teacher || '',
        location: item.location || '',
        timeText: item.range.start + ' - ' + item.range.end,
        sectionText: tt.sectionLabel(item),
        placeText: item.location || '教室待补充',
        color: item.color,
        running: !!current && current.id === item.id,
        finished: nowMin >= endMinutes,
      }
    })

    const weekStart = tt.startOfWeek(now)
    let totalWeek = 0
    for (let i = 0; i < 7; i++) {
      totalWeek += tt.coursesForDate(
        courses,
        sections,
        tt.addDays(weekStart, i),
        this.semesterStart
      ).length
    }

    this.setData({
      todayCourses,
      totalToday: todayCourses.length,
      totalWeek,
      current: this.buildCurrentView(current, now),
      next: this.buildNextView(next),
      weekText: this.buildWeekText(now),
    })

    if (checkRemind) this.checkReminder(next, now)
  },

  checkReminder(next, now) {
    if (!next || !this.remindBefore) return
    const minutes = next.minutesUntil
    if (minutes < 0 || minutes > this.remindBefore) return
    const key = next.course.id + '@' + tt.formatDate(next.date) + '#' + next.course.start_section
    if (this.remindedKeys[key]) return
    this.remindedKeys[key] = 1
    saveReminded(this.remindedKeys)
    this.fireReminder(next)
  },

  fireReminder(next) {
    const profile = getApp().globalData.profile || {}
    if (profile.vibrate_enabled !== false) {
      wx.vibrateLong({ fail() {} })
    }
    if (profile.sound_enabled !== false) this.playChime()
    const when = next.dayOffset === 0 ? '马上' : tt.relativeDayLabel(next.dayOffset)
    const lines = [
      when + '要上《' + next.course.name + '》',
      '时间：' + next.course.range.start + ' - ' + next.course.range.end,
      '地点：' + (next.course.location || '教室待补充'),
      '还剩 ' + tt.humanDuration(next.minutesUntil) + '，别迟到啦',
    ]
    ui.alert(lines.join('\n'), '上课提醒')
  },

  playChime() {
    try {
      if (!this.audio) {
        this.audio = wx.createInnerAudioContext()
        this.audio.src = '/assets/chime.wav'
      }
      this.audio.stop()
      this.audio.play()
    } catch (e) {
      // 播放失败不影响提醒弹窗
    }
  },

  onTapCourse(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: '/pages/course-edit/course-edit?id=' + id })
  },

  goImport() {
    wx.navigateTo({ url: '/packageImport/pages/import/import' })
  },

  goEmpty() {
    wx.switchTab({ url: '/pages/empty/empty' })
  },

  goAddCourse() {
    wx.navigateTo({ url: '/pages/course-edit/course-edit' })
  },
})
