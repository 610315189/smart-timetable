const store = require('../../utils/store')
const tt = require('../../utils/timetable')
const ui = require('../../utils/ui')

function normalizeRoom(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\s\u3000]/g, '')
    .toUpperCase()
}

Page({
  data: {
    loading: true,
    weekday: 1,
    weekdayIndex: 0,
    weekdayRange: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    sectionRange: [],
    startIndex: 0,
    endIndex: 1,
    startLabel: '',
    endLabel: '',
    rangeText: '',
    weekText: '',
    freeGroups: [],
    busyGroups: [],
    freeCount: 0,
    busyCount: 0,
    totalRooms: 0,
    showBusy: false,
    hasClassrooms: true,
  },

  courses: [],
  classrooms: [],
  sections: null,
  semesterStart: '',

  onShow() {
    this.load()
  },

  async load() {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return

    try {
      const profile = await store.loadProfile().catch(() => null)
      const [courses, classrooms] = await Promise.all([
        store.listCourses(),
        store.listClassrooms(),
      ])
      if (profile) app.setProfile(profile)
      app.globalData.courses = courses
      app.globalData.coursesLoaded = true
      app.globalData.coursesDirty = false

      this.courses = courses
      this.classrooms = classrooms
      this.sections = tt.normalizeSections(profile && profile.sections)
      this.semesterStart = (profile && profile.semester_start) || ''

      const sectionRange = this.sections.map(
        s => '第' + s.index + '节 ' + s.start + '-' + s.end
      )
      const endIndex = this.data.endIndex < sectionRange.length ? this.data.endIndex : 1

      this.setData(
        {
          loading: false,
          sectionRange,
          endIndex,
          startIndex: Math.min(this.data.startIndex, endIndex),
          hasClassrooms: classrooms.length > 0,
        },
        () => this.compute()
      )
    } catch (error) {
      this.setData({ loading: false })
      ui.toast(store.friendlyError(error, '数据加载失败'))
    }
  },

  onWeekdayChange(e) {
    const index = Number(e.detail.value)
    this.setData({ weekdayIndex: index, weekday: index + 1 }, () => this.compute())
  },

  onStartChange(e) {
    const index = Number(e.detail.value)
    const endIndex = index > this.data.endIndex ? index : this.data.endIndex
    this.setData({ startIndex: index, endIndex }, () => this.compute())
  },

  onEndChange(e) {
    const index = Number(e.detail.value)
    const startIndex = index < this.data.startIndex ? index : this.data.startIndex
    this.setData({ endIndex: index, startIndex }, () => this.compute())
  },

  toggleBusy() {
    this.setData({ showBusy: !this.data.showBusy })
  },

  compute() {
    const sections = this.sections || tt.normalizeSections(null)
    const startSection = sections[this.data.startIndex]
    const endSection = sections[this.data.endIndex]
    if (!startSection || !endSection) return

    const from = Number(startSection.index)
    const to = Number(endSection.index)
    const weekday = Number(this.data.weekday)

    const now = new Date()
    const date = tt.addDays(tt.startOfWeek(now), weekday - 1)
    const week = tt.semesterWeek(this.semesterStart, date)

    const busyMap = {}
    this.courses.forEach(course => {
      if (Number(course.weekday) !== weekday) return
      if (week !== null && !tt.weekMatches(week, course)) return
      const cs = Number(course.start_section) || 1
      const ce = Math.max(cs, Number(course.end_section) || cs)
      if (ce < from || cs > to) return
      const key = normalizeRoom(course.location)
      if (!key) return
      if (!busyMap[key]) busyMap[key] = []
      busyMap[key].push({
        name: course.name,
        timeText: tt.sectionLabel(course),
        teacher: course.teacher || '',
      })
    })

    const freeGroups = {}
    const busyGroups = {}
    let freeCount = 0
    let busyCount = 0

    this.classrooms.forEach(item => {
      const key = normalizeRoom(item.room)
      const building = item.building || '未分组'
      const occupied = busyMap[key]
      if (occupied) {
        busyCount += 1
        if (!busyGroups[building]) busyGroups[building] = []
        busyGroups[building].push({
          id: item.id,
          room: item.room,
          courses: occupied,
          courseText: occupied.map(c => c.name).join('、'),
        })
      } else {
        freeCount += 1
        if (!freeGroups[building]) freeGroups[building] = []
        freeGroups[building].push({ id: item.id, room: item.room })
      }
    })

    const toGroupArray = obj =>
      Object.keys(obj)
        .sort()
        .map(name => ({ building: name, rooms: obj[name] }))

    this.setData({
      freeGroups: toGroupArray(freeGroups),
      busyGroups: toGroupArray(busyGroups),
      freeCount,
      busyCount,
      totalRooms: this.classrooms.length,
      startLabel: '第' + from + '节 ' + startSection.start,
      endLabel: '第' + to + '节 ' + endSection.end,
      rangeText: '第 ' + from + '-' + to + ' 节',
      weekText: week === null ? '未设置开学日期，按每周计算' : '第 ' + week + ' 周',
    })
  },

  async onSyncFromCourses() {
    const existing = {}
    this.classrooms.forEach(item => {
      existing[normalizeRoom(item.room)] = true
    })
    const pending = []
    const seen = {}
    this.courses.forEach(course => {
      const room = String(course.location || '').trim()
      const key = normalizeRoom(room)
      if (!key || existing[key] || seen[key]) return
      seen[key] = true
      pending.push({ room, auto_added: true })
    })
    if (!pending.length) {
      ui.toast('课表里的教室都已收录')
      return
    }
    ui.loading('正在同步')
    try {
      await store.addClassrooms(pending)
      ui.hideLoading()
      ui.toast('已新增 ' + pending.length + ' 间教室')
      this.load()
    } catch (error) {
      ui.hideLoading()
      ui.toast(store.friendlyError(error, '同步失败'))
    }
  },

  onAddClassroom() {
    wx.showModal({
      title: '添加教室',
      editable: true,
      placeholderText: '例如：教三楼201',
      success: async res => {
        if (!res.confirm) return
        const room = String(res.content || '').trim()
        if (!room) {
          ui.toast('请输入教室名称')
          return
        }
        const building = room.replace(/[\d\-—]+$/g, '') || '未分组'
        try {
          await store.addClassroom({ room, building })
          ui.toast('已添加')
          this.load()
        } catch (error) {
          ui.toast(store.friendlyError(error, '添加失败'))
        }
      },
    })
  },

  onDeleteClassroom(e) {
    const id = e.currentTarget.dataset.id
    const room = e.currentTarget.dataset.room
    if (!id) return
    ui.confirm('确定从教室清单里移除「' + room + '」吗？', '删除教室').then(async ok => {
      if (!ok) return
      try {
        await store.removeClassroom(id)
        ui.toast('已删除')
        this.load()
      } catch (error) {
        ui.toast(store.friendlyError(error, '删除失败'))
      }
    })
  },

  goImport() {
    wx.navigateTo({ url: '/packageImport/pages/import/import' })
  },
})
