const store = require('../../../utils/store')
const tt = require('../../../utils/timetable')
const ui = require('../../../utils/ui')
// 同分包内的表格解析（支持 xlsx / xls / csv / txt / 网页表格，含 GBK 中文编码）
const sheet = require('../../utils/sheet')
// 本地规则解析：教务系统的网格课表可以直接还原，不必调用大模型
const rules = require('../../utils/timetable-rules')

const SYSTEM_PROMPT = [
  '你是一个课表解析助手，专门把各种格式的课表提取成结构化数据。',
  '',
  '必须遵守：',
  '1. 只输出一个 JSON 对象，不要输出任何解释、说明或 Markdown 代码块。',
  '2. JSON 结构：',
  '{',
  '  "courses": [',
  '    {',
  '      "name": "课程名称",',
  '      "teacher": "任课教师，没有就填空字符串",',
  '      "location": "上课地点，没有就填空字符串",',
  '      "weekday": 1,',
  '      "startSection": 1,',
  '      "endSection": 2,',
  '      "weeks": "1-16",',
  '      "weekType": "all"',
  '    }',
  '  ],',
  '  "sections": [{ "index": 1, "start": "08:00", "end": "08:45" }],',
  '  "semesterStart": "2026-09-01",',
  '  "totalWeeks": 18',
  '}',
  '',
  '字段要求：',
  '- weekday：1 表示周一，7 表示周日，必须是数字。',
  '- startSection / endSection：第几节开始、第几节结束，必须是数字；只有开始节次时两者相同。',
  '- weeks：周次描述，例如 "1-16"、"3-15"；无法判断时用 "1-18"。',
  '- weekType：单周填 "odd"，双周填 "even"，每周都上填 "all"。',
  '- sections：课表上标注的作息时间（第几节对应几点到几点），课表里没有就返回空数组。',
  '- semesterStart：课表里写明的开学日期，格式 YYYY-MM-DD，没有就返回空字符串。',
  '- totalWeeks：学期总周数，没有就返回 0。',
  '',
  '解析规则：',
  '- 同一门课在一周内的多个时间段上课，要拆成多条记录。',
  '- 合并单元格、跨行跨列的课程都要还原成独立记录。',
  '- 不要编造课表里没有的课程；识别不确定时宁可少写也不要臆造。',
  '',
  '常见格式：',
  '- 不少教务系统的格子里写成「课程名◇周次(节次)◇教室◇教师」，用 ◇ 分隔，例如：',
  '  「高等数学I◇4-17(1,2节)◇经管教学楼308◇敖国君」，含义是：4～17 周、每周第 1-2 节、',
  '  在经管教学楼 308 上课、教师敖国君。请按这个含义拆成 name / weeks / 节次 / location / teacher。',
  '- 表格第一行通常是星期（星期一～星期日），左侧一列是节次（第一二节、3-4 节…），',
  '  两者交叉的那一格就是该星期该节次的课。',
  '',
  '只输出 JSON，不要输出思考过程、分析步骤或任何解释文字。',
].join('\n')

const MAX_TEXT_CHARS = 60000

function tryParseJson(text) {
  try {
    return JSON.parse(text)
  } catch (e) {
    return null
  }
}

/**
 * 扫出文本里所有「顶层、括号配对完整」的 JSON 对象。
 * 一次遍历，跳过字符串内部的括号，避免把思考过程里的花括号误当数据。
 */
function findJsonObjects(text, limit) {
  const out = []
  let depth = 0
  let inStr = false
  let esc = false
  let startIdx = -1
  for (let i = 0; i < text.length && out.length < limit; i += 1) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') {
      inStr = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) startIdx = i
      depth += 1
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1
        if (depth === 0 && startIdx >= 0) {
          out.push(text.slice(startIdx, i + 1))
          startIdx = -1
        }
      }
    }
  }
  return out
}

function extractJson(text) {
  let s = String(text || '').trim()
  if (!s) throw new Error('EMPTYRESULT')
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim()

  const direct = tryParseJson(s)
  if (direct && typeof direct === 'object') return direct

  // 模型可能先说一段话（甚至是思考过程）再给 JSON，逐个候选试
  const candidates = findJsonObjects(s, 24)
  for (let i = 0; i < candidates.length; i += 1) {
    const obj = tryParseJson(candidates[i])
    if (obj && (Array.isArray(obj.courses) || Array.isArray(obj.course))) return obj
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const obj = tryParseJson(candidates[i])
    if (obj && typeof obj === 'object') return obj
  }
  throw new Error('BADJSON')
}

function clamp(value, min, max) {
  const n = Number(value)
  if (isNaN(n)) return min
  return Math.min(max, Math.max(min, n))
}

function normalizeParsed(parsed) {
  const rawCourses = Array.isArray(parsed && parsed.courses) ? parsed.courses : []
  const out = []
  rawCourses.forEach(item => {
    if (!item) return
    const name = String(item.name || '').trim()
    if (!name) return
    const startSection = clamp(item.startSection || item.start_section || 1, 1, 20)
    const endSection = Math.max(startSection, clamp(item.endSection || item.end_section || startSection, 1, 20))
    const weekSpec = tt.parseWeekSpec(item.weeks || item.weeks_raw || '')
    const rawType = item.weekType || item.week_type
    const weekType = rawType === 'odd' || rawType === 'even' ? rawType : weekSpec.week_type
    const rawWeeks = String(item.weeks || '').trim()
    out.push({
      name,
      teacher: String(item.teacher || '').trim(),
      location: String(item.location || '').trim(),
      weekday: clamp(item.weekday || 1, 1, 7),
      start_section: startSection,
      end_section: endSection,
      week_start: weekSpec.week_start,
      week_end: weekSpec.week_end,
      week_type: weekType,
      weeks_raw: /[,，、]/.test(rawWeeks) ? rawWeeks : '',
      source: 'import',
    })
  })

  const sections = Array.isArray(parsed && parsed.sections)
    ? parsed.sections
        .map((s, i) => ({
          index: clamp(s && s.index ? s.index : i + 1, 1, 30),
          start: String((s && s.start) || '').trim(),
          end: String((s && s.end) || '').trim(),
        }))
        .filter(s => s.start)
    : []

  const semesterStart = /^\d{4}-\d{2}-\d{2}$/.test(String((parsed && parsed.semesterStart) || ''))
    ? String(parsed.semesterStart)
    : ''
  const totalWeeks = clamp((parsed && parsed.totalWeeks) || 0, 0, 30)

  return { courses: out, sections, semesterStart, totalWeeks }
}

/**
 * 把粘贴的文本还原成网格。
 * 从 Excel / 网页表格复制出来的内容通常是制表符分隔，这种结构同样能走本地规则；
 * 分隔符不明确（自由文字）时返回 null，交给大模型。
 */
function textToGrid(text) {
  const lines = String(text || '').split(/\r?\n/)
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.length) return null
  let hasTab = false
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].indexOf('\t') >= 0) {
      hasTab = true
      break
    }
  }
  if (!hasTab) return null
  return lines.map(function (line) {
    return line.split('\t').map(function (cell) {
      return cell.trim()
    })
  })
}

function fileExt(name, fallback) {
  const m = String(name || '').match(/\.([a-zA-Z0-9]+)$/)
  return m ? m[1].toLowerCase() : fallback || ''
}

function contentTypeOf(ext) {
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (ext === 'xls') return 'application/vnd.ms-excel'
  if (ext === 'csv') return 'text/csv'
  return 'image/jpeg'
}

Page({
  data: {
    stage: 'idle',
    progressText: '',
    error: '',
    showPaste: false,
    pasteText: '',
    preview: [],
    selectedCount: 0,
    allSelected: true,
    meta: null,
    saveMeta: true,
    syncRooms: true,
    sourceLabel: '',
    recognizeMode: '',
    sectionOptions: [],
    weekdayRange: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  },

  parsed: null,
  source: null,
  localRecognized: false,
  existingCourses: [],
  sections: null,

  onLoad() {
    this.loadExisting()
  },

  async loadExisting() {
    const app = getApp()
    const session = await app.ensureSession()
    if (!session) return
    try {
      const profile = await store.loadProfile().catch(() => null)
      this.sections = tt.normalizeSections(profile && profile.sections)
      this.existingCourses = await store.listCourses()
      this.setData({
        sectionOptions: this.sections.map(s => '第' + s.index + '节 ' + s.start + '-' + s.end),
      })
    } catch (error) {
      this.existingCourses = []
    }
  },

  /* ------------------------------ 选择来源 ------------------------------ */

  onChooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: res => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file) return
        if (file.size && file.size > 10 * 1024 * 1024) {
          ui.toast('图片太大了，请压缩后再试')
          return
        }
        this.runImage(file.tempFilePath)
      },
      fail: () => {},
    })
  },

  onChooseFile() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['xlsx', 'xls', 'csv', 'txt'],
      success: res => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file) return
        this.runFile(file.path, file.name, file.size)
      },
      fail: () => {},
    })
  },

  onTogglePaste() {
    this.setData({ showPaste: !this.data.showPaste, error: '' })
  },

  onPasteInput(e) {
    this.setData({ pasteText: e.detail.value })
  },

  onRunPaste() {
    const text = String(this.data.pasteText || '').trim()
    if (text.length < 10) {
      this.setData({ error: '请粘贴课表内容，至少包含课程名称' })
      return
    }
    this.source = { fileName: '粘贴的课表文本', fileType: 'text', filePath: '' }

    // 从 Excel / 网页复制出来的内容多是制表符分隔，先试本地规则（快且准）
    const grid = textToGrid(text)
    if (grid) {
      let local = null
      try {
        local = rules.parseSheets([{ index: 1, name: '粘贴内容', grid: grid }])
      } catch (e) {
        local = null
      }
      if (local && local.courses.length && this.tryLocal(local)) return
    }

    this.runExtract({ text: text, label: '粘贴文本' })
  },

  /**
   * 使用本地识别结果生成预览。
   * 万一预览这一环出了问题，不能对外报「识别失败」——那会让人以为是文件读不了。
   * 这里退回大模型路径再试一次，并记录真实原因。
   */
  tryLocal(local) {
    this.localRecognized = true
    this.parsed = local
    try {
      this.buildPreview()
      return true
    } catch (error) {
      console.error('[智能课表] 本地识别结果生成预览失败', error && error.message)
      this.parsed = null
      this.localRecognized = false
      return false
    }
  },

  /* ------------------------------ 解析入口 ------------------------------ */

  async runImage(tempFilePath) {
    const session = await getApp().ensureSession()
    if (!session) return
    const ext = fileExt(tempFilePath, 'jpg')
    this.setData({ stage: 'parsing', progressText: '正在上传图片…', error: '' })
    try {
      const fs = wx.getFileSystemManager()
      const buffer = fs.readFileSync(tempFilePath)
      const contentType = contentTypeOf(ext)
      const uploaded = await store.uploadBuffer(
        session.user.id,
        'imports/' + Date.now() + '.' + ext,
        buffer,
        contentType
      )
      this.source = {
        fileName: '课表图片.' + ext,
        fileType: 'image',
        filePath: uploaded.key,
      }

      this.setData({ progressText: '正在准备识别…' })
      const models = await store.listModels()
      const model = store.pickModel(models, true)
      if (!model) {
        throw new Error('当前没有可用的图片识别模型，请改用课表文件（Excel / CSV）或粘贴文本导入')
      }

      let imageUrl = ''
      try {
        imageUrl = await store.createSignedUrl(uploaded.key, 900)
      } catch (e) {
        imageUrl = ''
      }
      if (!imageUrl) {
        const base64 = fs.readFileSync(tempFilePath, 'base64')
        imageUrl = 'data:' + contentType + ';base64,' + base64
      }

      await this.extract({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: '请识别这张课表图片，按要求提取全部课程并只输出 JSON。' },
              { type: 'image_url', image_url: { url: imageUrl } },
            ],
          },
        ],
      })
    } catch (error) {
      this.fail(error)
    }
  },

  async runFile(path, name, size) {
    if (size && size > 20 * 1024 * 1024) {
      this.setData({ error: '文件太大了，请拆分后再导入' })
      return
    }
    const ext = fileExt(name, 'txt')
    this.setData({ stage: 'parsing', progressText: '正在读取文件…', error: '' })
    try {
      const fs = wx.getFileSystemManager()
      let buffer
      try {
        buffer = fs.readFileSync(path)
      } catch (readError) {
        throw new Error('读不到这个文件，请重新选择一次；如果是从聊天记录里选的，先「保存到手机」再选。')
      }
      const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)

      this.setData({ progressText: '正在解析表格…' })
      let parsed
      try {
        parsed = sheet.extract(bytes)
      } catch (parseError) {
        throw new Error(sheet.friendlyParseError(parseError))
      }

      this.source = { fileName: name, fileType: ext, filePath: '' }

      // 一、先用本地规则还原：教务系统的网格课表结构规整，规则解析又快又准，还不用消耗额度
      this.setData({ progressText: '正在识别课表结构…' })
      let local = null
      try {
        local = rules.parseSheets(parsed.sheets)
      } catch (ruleError) {
        local = null
      }
      if (local && local.courses.length && this.tryLocal(local)) return

      // 二、规则认不出来（格式特殊、扫描件等），交给大模型
      this.localRecognized = false
      await this.runExtract({ text: parsed.text, label: name, mode: 'table' })
    } catch (error) {
      this.fail(error)
    }
  },

  async runExtract(payload) {
    this.localRecognized = false
    this.setData({
      stage: 'parsing',
      progressText: '正在分析课表内容…',
      error: '',
    })
    try {
      const models = await store.listModels()
      const model = store.pickModel(models, false)
      if (!model) throw new Error('当前没有可用的大模型，请稍后重试')
      const text = payload.text.slice(0, MAX_TEXT_CHARS)
      await this.extract({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              '下面是课表内容（' +
              payload.label +
              '），请按要求提取全部课程并只输出 JSON：\n' +
              text,
          },
        ],
      })
    } catch (error) {
      this.fail(error)
    }
  },

  async extract(options) {
    let received = 0
    const raw = await store.streamChat({
      model: options.model.id,
      messages: options.messages,
      temperature: 0.1,
      // 让模型直接产出 JSON 对象，别写解释文字，从源头上减少解析失败
      jsonMode: true,
      onDelta: chunk => {
        received += chunk.length
        this.setData({ progressText: '正在识别课表…已接收 ' + received + ' 字' })
      },
    })

    const parsed = normalizeParsed(extractJson(raw))
    if (!parsed.courses.length) {
      throw new Error('没有从这份内容里识别出课程，请确认文件里确实包含课表')
    }
    this.parsed = parsed
    this.buildPreview()
  },

  fail(error) {
    const message = store.friendlyError(error, '识别失败，请稍后重试')
    this.setData({ stage: 'idle', progressText: '', error: message })
    const canPaste = /粘贴|另存为|Excel|表格|乱码/.test(message)
    wx.showModal({
      title: '识别失败',
      content: message,
      showCancel: canPaste,
      cancelText: '知道了',
      confirmText: canPaste ? '改用粘贴' : '知道了',
      success: res => {
        if (canPaste && res.confirm) {
          this.setData({ showPaste: true })
          wx.pageScrollTo({ scrollTop: 0, duration: 200 })
        }
      },
    })
  },

  /* ------------------------------ 预览与确认 ------------------------------ */

  buildPreview() {
    const parsed = this.parsed
    const existingKeys = {}
    this.existingCourses.forEach(c => {
      existingKeys[
        String(c.name).trim() + '|' + Number(c.weekday) + '|' + Number(c.start_section)
      ] = true
    })

    const preview = parsed.courses.map((c, index) => {
      const key = String(c.name).trim() + '|' + c.weekday + '|' + c.start_section
      const duplicate = !!existingKeys[key]
      const range = tt.courseTimeRange(c, this.sections)
      return {
        key: 'row-' + index,
        index,
        selected: !duplicate,
        duplicate,
        name: c.name,
        teacher: c.teacher,
        location: c.location,
        weekday: c.weekday,
        weekdayText: tt.WEEKDAY_LABELS[c.weekday - 1],
        start_section: c.start_section,
        end_section: c.end_section,
        week_start: c.week_start,
        week_end: c.week_end,
        week_type: c.week_type,
        weeks_raw: c.weeks_raw,
        timeText: range.start + ' - ' + range.end,
        sectionText: tt.sectionLabel(c),
        weekText: tt.weekLabel(c),
      }
    })

    const hasMeta =
      parsed.sections.length > 0 ||
      !!parsed.semesterStart ||
      Number(parsed.totalWeeks) > 0 ||
      !!parsed.termText

    this.setData({
      stage: 'preview',
      preview,
      error: '',
      recognizeMode: this.localRecognized ? 'local' : 'ai',
      sourceLabel:
        (this.source ? this.source.fileName : '') + (this.localRecognized ? ' · 本地识别' : ''),
      meta: hasMeta
        ? {
            sections: parsed.sections,
            sectionsText: parsed.sections
              .map(s => '第' + s.index + '节 ' + s.start + '-' + s.end)
              .join('　'),
            semesterStart: parsed.semesterStart,
            totalWeeks: parsed.totalWeeks,
            hasSections: parsed.sections.length > 0,
            hasSemester: !!parsed.semesterStart,
            termText: parsed.termText || '',
            // 文件写了学期名称但没写开学日期：提示用户去补，否则按周提醒算不准
            hasTerm: !!parsed.termText && !parsed.semesterStart,
          }
        : null,
    })
    this.refreshSelection()
  },

  refreshSelection() {
    const list = this.data.preview
    const selectedCount = list.filter(x => x.selected).length
    this.setData({
      selectedCount,
      allSelected: list.length > 0 && selectedCount === list.length,
    })
  },

  onToggleRow(e) {
    const key = e.currentTarget.dataset.key
    const preview = this.data.preview.map(item =>
      item.key === key ? Object.assign({}, item, { selected: !item.selected }) : item
    )
    this.setData({ preview }, () => this.refreshSelection())
  },

  onToggleAll() {
    const next = !this.data.allSelected
    const preview = this.data.preview.map(item => Object.assign({}, item, { selected: next }))
    this.setData({ preview }, () => this.refreshSelection())
  },

  onRemoveRow(e) {
    const key = e.currentTarget.dataset.key
    const preview = this.data.preview.filter(item => item.key !== key)
    this.setData({ preview }, () => this.refreshSelection())
  },

  onToggleMeta() {
    this.setData({ saveMeta: !this.data.saveMeta })
  },

  onToggleRooms() {
    this.setData({ syncRooms: !this.data.syncRooms })
  },

  onReset() {
    this.parsed = null
    this.source = null
    this.localRecognized = false
    this.setData({
      stage: 'idle',
      preview: [],
      meta: null,
      progressText: '',
      error: '',
      pasteText: '',
      showPaste: false,
      sourceLabel: '',
      recognizeMode: '',
    })
  },

  async onConfirm() {
    const session = await getApp().ensureSession()
    if (!session) return
    const chosen = this.data.preview.filter(item => item.selected)
    if (!chosen.length) {
      ui.toast('请至少选择一门课程')
      return
    }

    ui.loading('正在写入课表')
    try {
      const rows = chosen.map(item => ({
        name: item.name,
        teacher: item.teacher,
        location: item.location,
        weekday: item.weekday,
        start_section: item.start_section,
        end_section: item.end_section,
        week_start: item.week_start,
        week_end: item.week_end,
        week_type: item.week_type,
        weeks_raw: item.weeks_raw,
        source: 'import',
      }))
      await store.createCourses(rows)

      if (this.data.syncRooms) {
        const existing = await store.listClassrooms()
        const seen = {}
        existing.forEach(r => {
          seen[String(r.room).replace(/\s+/g, '').toUpperCase()] = true
        })
        const pending = []
        rows.forEach(row => {
          const room = String(row.location || '').trim()
          const key = room.replace(/\s+/g, '').toUpperCase()
          if (!room || seen[key]) return
          seen[key] = true
          pending.push({ room, building: room.replace(/[\d\-—]+$/g, '') || '未分组', auto_added: true })
        })
        if (pending.length) {
          try {
            await store.addClassrooms(pending)
          } catch (e) {
            console.error('[智能课表] 教室同步失败', e && e.message)
          }
        }
      }

      const meta = this.data.meta
      if (meta && this.data.saveMeta) {
        const app = getApp()
        const profile = app.globalData.profile
        const patch = {}
        if (meta.hasSections) patch.sections = meta.sections
        if (meta.hasSemester) patch.semester_start = meta.semesterStart
        if (meta.totalWeeks) patch.total_weeks = meta.totalWeeks
        if (Object.keys(patch).length) {
          const saved = await store.saveProfile(patch, profile && profile.id)
          app.setProfile(saved)
        }
      }

      try {
        await store.addImportRecord({
          file_name: this.source ? this.source.fileName : '课表导入',
          file_type: this.source ? this.source.fileType : 'text',
          file_path: this.source ? this.source.filePath : '',
          course_count: rows.length,
        })
      } catch (e) {
        console.error('[智能课表] 导入记录写入失败', e && e.message)
      }

      const app = getApp()
      app.globalData.coursesDirty = true
      app.globalData.coursesLoaded = false

      ui.hideLoading()
      ui.toast('已导入 ' + rows.length + ' 条课程', 'success')
      setTimeout(() => {
        wx.switchTab({ url: '/pages/timetable/timetable' })
      }, 900)
    } catch (error) {
      ui.hideLoading()
      ui.toast(store.friendlyError(error, '导入失败，请重试'))
    }
  },
})
