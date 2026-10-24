const store = require('../../utils/store')
const tt = require('../../utils/timetable')
const ui = require('../../utils/ui')
const D = require('../../utils/defaults')

const WEEK_OPTIONS = []
for (let i = 1; i <= 30; i++) WEEK_OPTIONS.push('第 ' + i + ' 周')

Page({
  data: {
    isNew: true,
    id: null,
    loading: true,
    name: '',
    teacher: '',
    location: '',
    note: '',
    weekdayRange: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    weekdayIndex: 0,
    sectionOptions: [],
    startIndex: 0,
    endIndex: 1,
    weekOptions: WEEK_OPTIONS,
    weekStartIndex: 0,
    weekEndIndex: 17,
    weekTypeRange: ['每周', '单周', '双周'],
    weekTypeIndex: 0,
    colors: [],
    colorIndex: 0,
    timeText: '',
    saving: false,
  },

  sections: null,

  onLoad(options) {
    const app = getApp()
    const sections = app.sections ? app.sections() : tt.normalizeSections(null)
    this.sections = sections
    const sectionOptions = sections.map(s => '第' + s.index + '节 ' + s.start + '-' + s.end)

    const todayWeekday = tt.weekdayOf(new Date())
    const base = {
      sectionOptions,
      colors: D.COURSE_COLORS,
      weekdayIndex: todayWeekday - 1,
      startIndex: 0,
      endIndex: Math.min(1, sectionOptions.length - 1),
    }

    if (options && options.id) {
      this.setData(Object.assign(base, { isNew: false, id: options.id }))
      this.loadCourse(options.id)
    } else {
      this.setData(Object.assign(base, { isNew: true, loading: false }))
      this.updateTimeText()
    }
  },

  async loadCourse(id) {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return
    try {
      let courses = app.globalData.courses && app.globalData.courses.length ? app.globalData.courses : null
      if (!courses) courses = await store.listCourses()
      const course = (courses || []).find(c => String(c.id) === String(id))
      if (!course) {
        ui.toast('课程不存在或已被删除')
        this.setData({ loading: false })
        return
      }
      const startIndex = Math.max(0, this.data.sectionOptions.findIndex(o => o.indexOf('第' + course.start_section + '节 ') === 0))
      const endIndex = Math.max(0, this.data.sectionOptions.findIndex(o => o.indexOf('第' + course.end_section + '节 ') === 0))
      const colors = this.data.colors
      const colorIndex = Math.max(0, colors.indexOf(course.color))
      this.setData({
        loading: false,
        name: course.name || '',
        teacher: course.teacher || '',
        location: course.location || '',
        note: course.note || '',
        weekdayIndex: Math.max(0, Number(course.weekday || 1) - 1),
        startIndex,
        endIndex: endIndex >= startIndex ? endIndex : startIndex,
        weekStartIndex: Math.max(0, Number(course.week_start || 1) - 1),
        weekEndIndex: Math.max(0, Number(course.week_end || 18) - 1),
        weekTypeIndex: course.week_type === 'odd' ? 1 : course.week_type === 'even' ? 2 : 0,
        colorIndex,
      })
      this.updateTimeText()
    } catch (error) {
      this.setData({ loading: false })
      ui.toast(store.friendlyError(error, '课程加载失败'))
    }
  },

  updateTimeText() {
    const start = this.sections[this.data.startIndex]
    const end = this.sections[this.data.endIndex]
    if (!start) return
    const e = end || start
    this.setData({ timeText: start.start + ' - ' + e.end })
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field
    this.setData({ [field]: e.detail.value })
  },

  onWeekdayChange(e) {
    this.setData({ weekdayIndex: Number(e.detail.value) })
  },

  onStartChange(e) {
    const index = Number(e.detail.value)
    const endIndex = index > this.data.endIndex ? index : this.data.endIndex
    this.setData({ startIndex: index, endIndex }, () => this.updateTimeText())
  },

  onEndChange(e) {
    const index = Number(e.detail.value)
    const startIndex = index < this.data.startIndex ? index : this.data.startIndex
    this.setData({ endIndex: index, startIndex }, () => this.updateTimeText())
  },

  onWeekStartChange(e) {
    this.setData({ weekStartIndex: Number(e.detail.value) })
  },

  onWeekEndChange(e) {
    this.setData({ weekEndIndex: Number(e.detail.value) })
  },

  onWeekTypeChange(e) {
    this.setData({ weekTypeIndex: Number(e.detail.value) })
  },

  onColorPick(e) {
    this.setData({ colorIndex: Number(e.currentTarget.dataset.index) })
  },

  async onSave() {
    const name = String(this.data.name || '').trim()
    if (!name) {
      ui.toast('请填写课程名称')
      return
    }
    if (this.data.saving) return
    const session = await getApp().ensureSession()
    if (!session) return

    const startSection = this.sections[this.data.startIndex]
    const endSection = this.sections[this.data.endIndex] || startSection
    const weekStart = this.data.weekStartIndex + 1
    const weekEnd = Math.max(weekStart, this.data.weekEndIndex + 1)
    const weekType = ['all', 'odd', 'even'][this.data.weekTypeIndex]

    const payload = {
      name,
      teacher: String(this.data.teacher || '').trim(),
      location: String(this.data.location || '').trim(),
      note: String(this.data.note || '').trim(),
      weekday: this.data.weekdayIndex + 1,
      start_section: Number(startSection.index),
      end_section: Number(endSection.index),
      week_start: weekStart,
      week_end: weekEnd,
      week_type: weekType,
      weeks_raw: '',
      color: this.data.colors[this.data.colorIndex] || '',
      source: 'manual',
    }

    this.setData({ saving: true })
    ui.loading('正在保存')
    try {
      if (this.data.isNew) {
        await store.createCourse(payload)
      } else {
        await store.updateCourse(this.data.id, payload)
      }
      const app = getApp()
      app.globalData.coursesDirty = true
      app.globalData.coursesLoaded = false
      ui.hideLoading()
      ui.toast('已保存', 'success')
      setTimeout(() => wx.navigateBack(), 600)
    } catch (error) {
      ui.hideLoading()
      this.setData({ saving: false })
      ui.toast(store.friendlyError(error, '保存失败'))
    }
  },

  async onDelete() {
    if (this.data.isNew) return
    const ok = await ui.confirm('确定删除这门课程吗？删除后无法恢复。', '删除课程')
    if (!ok) return
    const session = await getApp().ensureSession()
    if (!session) return
    ui.loading('正在删除')
    try {
      await store.removeCourse(this.data.id)
      const app = getApp()
      app.globalData.coursesDirty = true
      app.globalData.coursesLoaded = false
      ui.hideLoading()
      ui.toast('已删除')
      setTimeout(() => wx.navigateBack(), 600)
    } catch (error) {
      ui.hideLoading()
      ui.toast(store.friendlyError(error, '删除失败'))
    }
  },
})
