const store = require('../../utils/store')
const tt = require('../../utils/timetable')
const ui = require('../../utils/ui')

const CELL_HEIGHT = 108
const COL_WIDTH = 100 / 7

Page({
  data: {
    loading: true,
    mode: 'grid',
    days: [],
    sections: [],
    blocks: [],
    gridHeight: 0,
    nowLineTop: -1,
    weekNoText: '',
    weekRangeText: '',
    listGroups: [],
    hasCourses: false,
  },

  courses: [],
  sections: null,
  semesterStart: '',
  totalWeeks: 18,
  weekOffset: 0,
  timer: null,

  onShow() {
    this.load()
    this.startTick()
  },

  onHide() {
    this.stopTick()
  },

  onUnload() {
    this.stopTick()
  },

  onPullDownRefresh() {
    this.load(true).then(() => wx.stopPullDownRefresh())
  },

  startTick() {
    if (this.timer) return
    this.timer = setInterval(() => this.render(), 60000)
  },

  stopTick() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  },

  async load(force) {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return

    if (!force && !app.globalData.coursesDirty && app.globalData.coursesLoaded) {
      this.courses = app.globalData.courses || []
      this.sections = app.sections()
      this.render()
      return
    }

    try {
      const profile = await store.loadProfile().catch(() => null)
      const courses = await store.listCourses()
      if (profile) app.setProfile(profile)
      app.globalData.courses = courses
      app.globalData.coursesLoaded = true
      app.globalData.coursesDirty = false
      this.courses = courses
      this.sections = tt.normalizeSections(profile && profile.sections)
      this.semesterStart = (profile && profile.semester_start) || ''
      this.totalWeeks = Number((profile && profile.total_weeks) || 18)
      this.setData({ loading: false, hasCourses: courses.length > 0 })
      this.render()
    } catch (error) {
      this.setData({ loading: false })
      ui.toast(store.friendlyError(error, '课表加载失败'))
    }
  },

  sectionsOf() {
    return this.sections || tt.normalizeSections(null)
  },

  currentWeek() {
    const week = tt.semesterWeek(this.semesterStart, new Date())
    return week === null ? 1 : week
  },

  render() {
    const sections = this.sectionsOf()
    const now = new Date()
    const today = tt.formatDate(now)
    const weekNo = this.currentWeek() + this.weekOffset
    const weekStart = tt.addDays(tt.startOfWeek(now), this.weekOffset * 7)

    const days = []
    for (let i = 0; i < 7; i++) {
      const date = tt.addDays(weekStart, i)
      days.push({
        index: i,
        label: tt.WEEKDAY_LABELS[i],
        short: tt.WEEKDAY_SHORT[i],
        date,
        dateText: date.getMonth() + 1 + '/' + date.getDate(),
        fullDate: tt.formatDate(date),
        weekNo,
        isToday: tt.formatDate(date) === today,
        left: (i * COL_WIDTH).toFixed(4),
        width: COL_WIDTH.toFixed(4),
        courses: [],
      })
    }

    const blocks = []
    days.forEach(day => {
      const list = tt
        .coursesForDate(this.courses, sections, day.date, this.semesterStart)
        .sort((a, b) => (a.range.startMinutes || 0) - (b.range.startMinutes || 0))
      day.courses = list.map(c => ({
        id: c.id,
        name: c.name,
        location: c.location || '',
        teacher: c.teacher || '',
        timeText: c.range.start + ' - ' + c.range.end,
        sectionText: tt.sectionLabel(c),
        color: c.color,
      }))
      list.forEach(c => {
        const start = Number(c.start_section) || 1
        const end = Math.max(start, Number(c.end_section) || start)
        blocks.push({
          id: c.id,
          name: c.name,
          location: c.location || '',
          color: c.color,
          left: (day.index * COL_WIDTH).toFixed(4),
          width: COL_WIDTH.toFixed(4),
          top: (start - 1) * CELL_HEIGHT + 4,
          height: (end - start + 1) * CELL_HEIGHT - 8,
        })
      })
    })

    let nowLineTop = -1
    const todayIndex = days.findIndex(d => d.isToday)
    if (todayIndex >= 0) {
      const nowMin = tt.nowMinutes(now)
      for (let i = 0; i < sections.length; i++) {
        const s = tt.toMinutes(sections[i].start)
        const nextStart =
          i + 1 < sections.length
            ? tt.toMinutes(sections[i + 1].start)
            : tt.toMinutes(sections[i].end)
        const e = nextStart === null ? (s === null ? null : s + 45) : nextStart
        if (s === null || e === null) continue
        if (nowMin >= s && nowMin < e) {
          nowLineTop = i * CELL_HEIGHT + Math.round(((nowMin - s) / Math.max(1, e - s)) * CELL_HEIGHT)
          break
        }
      }
    }

    const listGroups = days
      .filter(d => d.courses.length)
      .map(d => ({
        key: d.fullDate,
        label: d.label,
        dateText: d.dateText,
        isToday: d.isToday,
        courses: d.courses,
      }))

    this.setData({
      days,
      sections: sections.map(s => ({ index: s.index, start: s.start, end: s.end })),
      blocks,
      gridHeight: sections.length * CELL_HEIGHT,
      nowLineTop,
      weekNoText: this.semesterStart ? '第 ' + weekNo + ' 周' : '第 ' + weekNo + ' 周（周次按开学日期推算）',
      weekRangeText: tt.formatMonthDay(weekStart) + ' - ' + tt.formatMonthDay(tt.addDays(weekStart, 6)),
      listGroups,
    })
  },

  onPrevWeek() {
    this.weekOffset -= 1
    this.render()
  },

  onNextWeek() {
    this.weekOffset += 1
    this.render()
  },

  onThisWeek() {
    this.weekOffset = 0
    this.render()
  },

  onSwitchMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode })
  },

  onTapBlock(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: '/pages/course-edit/course-edit?id=' + id })
  },

  goImport() {
    wx.navigateTo({ url: '/packageImport/pages/import/import' })
  },

  goAddCourse() {
    wx.navigateTo({ url: '/pages/course-edit/course-edit' })
  },
})
