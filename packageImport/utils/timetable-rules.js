// 本地课表规则解析：直接在表格网格上还原课程，不调用大模型。
//
// 高校教务系统导出的课表虽然长得五花八门，但骨架高度一致：
//   行 = 节次（第一二节 / 3-4 节…），列 = 星期（星期一…星期日），
//   格子里是「课程名◇周次(节次)◇教室◇教师」这样带分隔符的复合字段。
// 这种结构完全可以用规则精准还原，比大模型更快、更准、且零成本。
// 一旦规则解析不出结果，就返回 null，由调用方回退到大模型。

/* ------------------------------- 中文数字 ------------------------------- */

const CN_DIGIT = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
}

const WEEKDAY_OF_CHAR = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
  七: 7,
}

function toInt(value, fallback) {
  const n = parseInt(value, 10)
  return isNaN(n) ? fallback : n
}

function clampInt(value, min, max, fallback) {
  const n = toInt(value, fallback)
  if (isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/* ------------------------------- 字段识别 ------------------------------- */

/** 识别「星期一 / 周一 / 礼拜天」 */
function weekdayOf(text) {
  const s = String(text || '').replace(/[\s\u3000]+/g, '')
  const m = s.match(/(?:星期|周|礼拜)([一二三四五六日天七])/)
  if (!m) return 0
  return WEEKDAY_OF_CHAR[m[1]] || 0
}

/** 看起来像不像上课地点 */
const LOCATION_RE = /(楼|室|馆|区|号|场|厅|中心|机房|实验室|基地|教室|阶梯|栋|座|苑|院|校区|分校区)/
function looksLikeLocation(text) {
  return LOCATION_RE.test(String(text || ''))
}

/**
 * 中文数字串 -> 节次列表。
 * 「一二」-> [1,2]、「九十」-> [9,10]、「十一」-> [11]。
 * 「九十」这种写法有歧义（90 还是 9、10），用课表常识兜：节次不会超过 20，
 * 换算出来超出范围就按「逐字列表」理解。
 */
function cnNumberToSections(str) {
  if (str === '十') return [10]
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(str)) {
    const shiIdx = str.indexOf('十')
    const tens = shiIdx === 0 ? 1 : CN_DIGIT[str[0]] || 0
    const ones = shiIdx === str.length - 1 ? 0 : CN_DIGIT[str[shiIdx + 1]] || 0
    const total = tens * 10 + ones
    if (total >= 1 && total <= 20) return [total]
  }
  return str
    .split('')
    .map(function (ch) {
      return CN_DIGIT[ch] || 0
    })
    .filter(function (n) {
      return n > 0
    })
}

/**
 * 解析「第X节 / X-Y节」这种节次描述。
 * 支持阿拉伯数字（3-4节、第3、4节）和中文数字（第一二节、第九十节）。
 */
function parseSectionLabel(text) {
  const s = String(text || '').replace(/[\s\u3000]+/g, '')
  if (!s || s.indexOf('节') < 0) return null

  let m = s.match(/(\d+)\s*[-~—－至、,，]\s*(\d+)/)
  if (m) {
    const from = toInt(m[1], 0)
    const to = toInt(m[2], 0)
    if (from > 0 && to > 0) return [from, to]
  }
  m = s.match(/(\d+)/)
  if (m) {
    const n = toInt(m[1], 0)
    if (n > 0) return [n, n]
  }
  const cn = s.match(/第?([一二三四五六七八九十]+)\s*节/)
  if (cn) {
    const nums = cnNumberToSections(cn[1])
    if (nums.length === 1) return [nums[0], nums[0]]
    if (nums.length >= 2) return [nums[0], nums[nums.length - 1]]
  }
  return null
}

/** 判断某个字段是不是「周次(节次)」这种描述 */
function looksLikeWeekField(text) {
  const t = String(text || '')
  if (/周/.test(t)) return true
  if (/\d+\s*[-~—－至]\s*\d+/.test(t)) return true
  if (/^\s*\(?\s*\d+\s*[,，、]\s*\d+\s*节/.test(t)) return true
  return false
}

/**
 * 解析「4-17(1,2节)」「1-16周」「3-15单周」「(9,10节)」这类字段。
 * 同时取出周次范围、单双周、以及格子里写明的具体节次。
 */
function parseWeekField(text) {
  const s = String(text || '')
  const out = { weekStart: 1, weekEnd: 18, weekType: 'all', from: 0, to: 0, weeksRaw: '' }

  const bracketless = s.replace(/[（(][^）)]*[）)]/g, '')
  const range = bracketless.match(/(\d+)\s*[-~—－至]\s*(\d+)/)
  if (range) {
    out.weekStart = clampInt(range[1], 1, 30, 1)
    out.weekEnd = Math.max(out.weekStart, clampInt(range[2], 1, 30, out.weekStart))
  } else {
    const single = bracketless.match(/(\d+)/)
    if (single) {
      out.weekStart = clampInt(single[1], 1, 30, 1)
      out.weekEnd = out.weekStart
    }
  }

  if (/单周/.test(s)) out.weekType = 'odd'
  else if (/双周/.test(s)) out.weekType = 'even'

  const pair = s.match(/\(?\s*(\d+)\s*[,，、]\s*(\d+)\s*节\s*\)?/)
  if (pair) {
    out.from = clampInt(pair[1], 1, 20, 0)
    out.to = clampInt(pair[2], 1, 20, 0)
  } else {
    const one = s.match(/\(?\s*(\d+)\s*节\s*\)?/)
    if (one) {
      out.from = clampInt(one[1], 1, 20, 0)
      out.to = out.from
    }
  }

  // 形如「1-4,6-8周」的离散周次，保留原始描述
  if (/[,，、]/.test(bracketless.replace(/\d+\s*[-~—－至]\s*\d+/g, ''))) {
    out.weeksRaw = bracketless.trim()
  } else if (/(\d+\s*[-~—－至]\s*\d+\s*[,，、]\s*)+\d+/.test(bracketless)) {
    out.weeksRaw = bracketless.trim()
  }

  return out
}

/** 复合字段分隔符：教务系统最常用 ◇，其次是竖线 */
const STRONG_SEP_RE = /[◇◆◈❖✦✧★☆※]/
function splitFields(raw) {
  let parts
  if (STRONG_SEP_RE.test(raw)) {
    parts = raw.split(/\s*[◇◆◈❖✦✧★☆※]\s*/)
  } else if (/[|｜]/.test(raw)) {
    parts = raw.split(/\s*[|｜]\s*/)
  } else {
    parts = [raw]
  }
  return parts
    .map(function (s) {
      return s.trim()
    })
    .filter(function (s) {
      return !!s
    })
}

const NOT_COURSE_RE = /^(无|空|暂无|无课|没课|休息|备注|节次|课程|课程名称|课程名|合计|总计)[:：]?$/

/* ------------------------------- 网格解析 ------------------------------- */

/**
 * 找到表头行：一行里出现 >= 2 个不同的星期，且按列从左到右递增（周一在左、周日在右）。
 * 多个候选时取星期最多的那行，避免把说明行误当表头。
 */
function findHeaderRow(grid) {
  let best = null
  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r] || []
    const map = {}
    const used = {}
    let count = 0
    let lastWd = 0
    let ascending = true
    for (let c = 0; c < row.length; c += 1) {
      const wd = weekdayOf(row[c])
      if (!wd || used[wd]) continue
      used[wd] = true
      if (wd <= lastWd) ascending = false
      lastWd = wd
      map[c] = wd
      count += 1
    }
    if (count < 2 || !ascending) continue
    if (!best || count > best.count) best = { row: r, map: map, count: count }
    if (count >= 7) break
  }
  return best ? { row: best.row, map: best.map } : null
}

/** 解析单个格子里的所有课程（一个格子可能挤了两门课） */
function parseCell(rawText, weekday, rowSections) {
  const raw = String(rawText || '').trim()
  if (!raw || raw.length < 2) return []
  const lines = raw.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    const course = parseSingleCourse(line, weekday, rowSections)
    if (course) out.push(course)
  }
  return out
}

function parseSingleCourse(raw, weekday, rowSections) {
  if (!raw || raw.length < 2) return null
  if (NOT_COURSE_RE.test(raw)) return null
  if (weekdayOf(raw)) return null

  const fields = splitFields(raw)
  if (!fields.length) return null

  const name = fields[0]
  if (!name || name.length < 2) return null
  if (NOT_COURSE_RE.test(name)) return null

  let cursor = 1
  let spec = { weekStart: 1, weekEnd: 18, weekType: 'all', from: 0, to: 0, weeksRaw: '' }
  if (fields.length > 1 && looksLikeWeekField(fields[1])) {
    spec = parseWeekField(fields[1])
    cursor = 2
  }

  const rest = fields.slice(cursor)
  let location = ''
  let teacher = ''
  if (rest.length === 1) {
    if (looksLikeLocation(rest[0])) location = rest[0]
    else teacher = rest[0]
  } else if (rest.length >= 2) {
    if (looksLikeLocation(rest[0]) || !looksLikeLocation(rest[1])) {
      location = rest[0]
      teacher = rest[1]
    } else {
      teacher = rest[0]
      location = rest[1]
    }
  }

  let start = spec.from
  let end = spec.to
  if (!start && rowSections) {
    start = rowSections[0]
    end = rowSections[1]
  }
  if (!start) start = 1
  if (!end || end < start) end = start

  return {
    name: name,
    teacher: teacher,
    location: location,
    weekday: weekday,
    start_section: clampInt(start, 1, 20, 1),
    end_section: clampInt(end, 1, 20, 1),
    week_start: spec.weekStart,
    week_end: spec.weekEnd,
    week_type: spec.weekType,
    weeks_raw: spec.weeksRaw,
    source: 'import',
  }
}

/** 从表头行以上的说明文字里提取学期信息（总周数、开学日期、学期名称） */
function scanMeta(grid, headerRow) {
  const meta = { totalWeeks: 0, semesterStart: '', termText: '' }
  for (let r = 0; r < headerRow; r += 1) {
    const line = (grid[r] || []).join(' ')
    if (!meta.totalWeeks) {
      const w = line.match(/(?:共|合计|总计|全学期)\s*(\d{1,2})\s*周/)
      if (w) meta.totalWeeks = clampInt(w[1], 0, 30, 0)
    }
    if (!meta.semesterStart) {
      const d = line.match(/(20\d{2})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})\s*日?/)
      if (d) {
        const mo = toInt(d[2], 0)
        const day = toInt(d[3], 0)
        if (mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
          meta.semesterStart =
            d[1] + '-' + (mo < 10 ? '0' : '') + mo + '-' + (day < 10 ? '0' : '') + day
        }
      }
    }
    // 「2026-2027学年第1学期」这类学期名称：文件里没写具体开学日期，但能提醒用户去补，
    // 因为按周次过滤（防误课）必须有开学日期才算得准。
    if (!meta.termText) {
      const t = line.match(/(20\d{2})\s*[-–—~至]\s*(20\d{2})\s*学年\s*第?\s*([一二1-2])\s*学期/)
      if (t) {
        meta.termText = t[1] + '-' + t[2] + '学年第' + (/^[一1]$/.test(t[3]) ? '1' : '2') + '学期'
      }
    }
  }
  return meta
}

/** 在单张表的网格上还原课程 */
function parseGrid(grid) {
  if (!Array.isArray(grid) || grid.length < 2) return null
  const header = findHeaderRow(grid)
  if (!header) return null

  const cols = Object.keys(header.map).map(Number)
  const firstWeekdayCol = Math.min.apply(null, cols)
  const courses = []

  for (let r = header.row + 1; r < grid.length; r += 1) {
    const row = grid[r]
    if (!row || !row.length) continue

    // 行左侧找节次描述（如「第一二节」「3-4节」）
    let rowSections = null
    for (let c = 0; c < firstWeekdayCol && c < row.length; c += 1) {
      const sec = parseSectionLabel(row[c])
      if (sec) {
        rowSections = sec
        break
      }
    }

    // 横向合并的说明行（标题、「备注：」这类）被填充后会在每列出现同一个值，
    // 这种行不是课表数据，跳过。
    let firstVal = null
    let nonEmpty = 0
    let allSame = true
    for (let i = 0; i < cols.length; i += 1) {
      const v = row[cols[i]]
      if (!v) continue
      nonEmpty += 1
      if (firstVal === null) firstVal = v
      else if (v !== firstVal) allSame = false
    }
    if (nonEmpty >= 2 && allSame) continue

    for (let i = 0; i < cols.length; i += 1) {
      const col = cols[i]
      const cell = row[col]
      if (!cell) continue
      const list = parseCell(cell, header.map[col], rowSections)
      for (let k = 0; k < list.length; k += 1) courses.push(list[k])
    }
  }

  if (!courses.length) return null
  const meta = scanMeta(grid, header.row)
  return {
    courses: courses,
    sections: [],
    semesterStart: meta.semesterStart,
    totalWeeks: meta.totalWeeks,
    termText: meta.termText,
  }
}

/**
 * 入口：在多张工作表里挑出课程最多的一张，返回结构化结果。
 * 解析不出课程时返回 null（交给大模型兜底）。
 */
function parseSheets(sheets) {
  if (!Array.isArray(sheets) || !sheets.length) return null
  let best = null
  for (let i = 0; i < sheets.length; i += 1) {
    const sheet = sheets[i]
    if (!sheet || !sheet.grid) continue
    let res = null
    try {
      res = parseGrid(sheet.grid)
    } catch (e) {
      res = null
    }
    if (res && res.courses.length && (!best || res.courses.length > best.courses.length)) {
      best = res
    }
  }
  return best
}

module.exports = {
  parseSheets,
  // 导出内部函数，便于回归测试
  parseSectionLabel: parseSectionLabel,
  parseWeekField: parseWeekField,
  weekdayOf: weekdayOf,
}
