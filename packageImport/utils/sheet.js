// 表格文件解析：把 Excel / CSV / 网页表格统一转成「二维网格 + 文本」。
// 网格交给本地规则解析器直接还原课程；还原不出来时，再用文本交给大模型兜底。
//
// 内置 SheetJS 完整构建（自包含、无外部依赖），支持 xlsx / xls / xlsm / ods / csv，
// 也支持部分教务系统导出的「网页表格伪装成 .xls」，并内置 GBK(936) 等中文代码页。
const XLSX = require('../libs/xlsx.full.js')

const MAX_SHEETS = 4
const SNIFF_BYTES = 4096
// 课表只可能是「几十行 × 十几列」，给个上限，防止个别文件把整列区域标成有效范围
// 导致解析时遍历几百万个空单元格把小程序卡死。
const MAX_ROWS = 400
const MAX_COLS = 40

/* ------------------------------- 字节工具 ------------------------------- */

/** Uint8Array -> 二进制字符串（分块拼接，避免超长参数与 O(n²) 拼接） */
function toBinaryString(bytes) {
  const chunk = 4096
  const parts = []
  for (let i = 0; i < bytes.length; i += chunk) {
    const end = Math.min(i + chunk, bytes.length)
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, end)))
  }
  return parts.join('')
}

function bomOf(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf8'
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf16le'
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf16be'
  return ''
}

/** 字节流是否为合法 UTF-8。用来区分 UTF-8 与 GBK 的中文文件 */
function isValidUtf8(bytes) {
  const n = Math.min(bytes.length, 200000)
  let i = 0
  while (i < n) {
    const b = bytes[i]
    if (b < 0x80) {
      i += 1
      continue
    }
    let need = 0
    if (b >= 0xc2 && b <= 0xdf) need = 1
    else if (b >= 0xe0 && b <= 0xef) need = 2
    else if (b >= 0xf0 && b <= 0xf4) need = 3
    else return false
    if (i + need >= n) return true
    for (let k = 1; k <= need; k += 1) {
      if ((bytes[i + k] & 0xc0) !== 0x80) return false
    }
    i += need + 1
  }
  return true
}

function hasNonAscii(bytes) {
  const n = Math.min(bytes.length, SNIFF_BYTES)
  for (let i = 0; i < n; i += 1) {
    if (bytes[i] > 0x7f) return true
  }
  return false
}

/**
 * 猜字符集代码页。
 * 顺序：BOM > 真 UTF-8 > 文件里声明的 charset > 中文兜底(936)。
 * 先判 UTF-8 是为了兜住「内容是 UTF-8、但网页头里写着 gb2312」的导出文件。
 */
function sniffCodepage(bytes) {
  const bom = bomOf(bytes)
  if (bom === 'utf8') return 65001
  if (bom === 'utf16le' || bom === 'utf16be') return 1200
  if (hasNonAscii(bytes) && isValidUtf8(bytes)) return 65001
  const head = toBinaryString(bytes.subarray(0, SNIFF_BYTES)).toLowerCase()
  const m = head.match(/charset\s*=\s*["']?\s*([a-z0-9_-]+)/)
  if (m) {
    const cs = m[1]
    if (cs.indexOf('gb') === 0 || cs === 'cp936') return 936
    if (cs.indexOf('big5') === 0 || cs === 'cp950') return 950
    if (cs.indexOf('utf-16') === 0) return 1200
    if (cs.indexOf('utf') === 0) return 65001
    if (cs.indexOf('iso-8859') === 0 || cs.indexOf('windows-1252') === 0) return 1252
  }
  if (isValidUtf8(bytes)) return 65001
  return 936
}

/** 文件类型嗅探：zip(xlsx 系) / cfb(xls 系) / html / xml / text / binary */
function sniffKind(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip'
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf) return 'cfb'
  const bom = bomOf(bytes)
  let i = bom === 'utf8' ? 3 : 0
  while (i < bytes.length) {
    const c = bytes[i]
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i += 1
    else break
  }
  if (bytes[i] === 0x3c) {
    const head = toBinaryString(bytes.subarray(i, Math.min(i + 640, bytes.length))).toLowerCase()
    if (
      head.indexOf('<html') >= 0 ||
      head.indexOf('<table') >= 0 ||
      head.indexOf('<!doctype') >= 0 ||
      head.indexOf('<head') >= 0 ||
      head.indexOf('<body') >= 0
    ) {
      return 'html'
    }
    return 'xml'
  }
  // 纯文本里不会出现 NUL，出现就说明这其实是二进制文件（扩展名骗人）
  if (!bom) {
    const n = Math.min(bytes.length, 512)
    for (let k = 0; k < n; k += 1) {
      if (bytes[k] === 0x00) return 'binary'
    }
  }
  return 'text'
}

/**
 * 把 HTML/XML 表格按「字节」拆成制表符分隔的文本。
 * 只匹配 ASCII 标签，中文的多字节字符原样保留，之后统一按检测出的代码页解码。
 */
function htmlToDelimitedText(binary) {
  let s = binary
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/(td|th)>/gi, '\t')
  s = s.replace(/<\/tr>/gi, '\n')
  s = s.replace(/<\/(p|div|table|h[1-6])>/gi, '\n')
  s = s.replace(/<[^>]*>/g, '')
  s = s.replace(/&nbsp;/gi, ' ')
  s = s.replace(/&lt;/gi, '<')
  s = s.replace(/&gt;/gi, '>')
  s = s.replace(/&quot;/gi, '"')
  s = s.replace(/&amp;/gi, '&')
  return s
}

/* ------------------------------ 工作簿 -> 网格 ------------------------------ */

function pad2(n) {
  return (n < 10 ? '0' : '') + n
}

/** 单元格显示文本：优先取格式化结果，日期单独处理 */
function cellText(cell) {
  if (!cell) return ''
  if (cell.w !== undefined && cell.w !== null && cell.w !== '') return String(cell.w)
  const v = cell.v
  if (v === undefined || v === null) return ''
  if (v instanceof Date) {
    return (
      v.getFullYear() +
      '-' +
      pad2(v.getMonth() + 1) +
      '-' +
      pad2(v.getDate()) +
      ' ' +
      pad2(v.getHours()) +
      ':' +
      pad2(v.getMinutes())
    )
  }
  return String(v)
}

/**
 * 清洗单元格文本。
 * 换行原样保留——课表里一个格子塞两门课时，换行就是课程之间的分隔；
 * 制表符必须压掉，否则会破坏制表符分隔的文本结构。
 */
function cleanCellText(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(function (line) {
      return line.trim()
    })
    .join('\n')
    .trim()
}

/**
 * 把单元格压成单行（用于生成给大模型看的文本）。
 * 顺便去掉中文之间的空格：那些空格是「单元格内换行」压平留下的，
 * 「上 午」「第 一 二 节」贴回「上午」「第一二节」更接近原文。
 */
function flatten(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/\s+/g, ' ')
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
    .trim()
}

/** 把工作表范围收敛到合理大小（有些文件会把整列标成有效区域） */
function clampSheet(sheet) {
  const ref = sheet && sheet['!ref']
  if (!ref) return
  try {
    const range = XLSX.utils.decode_range(ref)
    const lastRow = Math.min(range.e.r, range.s.r + MAX_ROWS)
    const lastCol = Math.min(range.e.c, range.s.c + MAX_COLS)
    if (lastRow !== range.e.r || lastCol !== range.e.c) {
      range.e.r = lastRow
      range.e.c = lastCol
      sheet['!ref'] = XLSX.utils.encode_range(range)
    }
  } catch (e) {
    // 范围字符串异常时交给下游兜底
  }
}

/**
 * 展开合并单元格：把合并区域每一格都填成左上角的值。
 * 课表里「上午」常常是纵向合并、日期是横向合并，
 * 不填充的话下游只看到左上角一格有值，行列关系就丢了。
 */
function fillMerges(sheet, range) {
  const merges = sheet['!merges']
  if (!merges || !merges.length) return
  for (let i = 0; i < merges.length; i += 1) {
    const m = merges[i]
    if (!m || !m.s || !m.e) continue
    const src = sheet[XLSX.utils.encode_cell({ r: m.s.r, c: m.s.c })]
    if (!src) continue
    const lastRow = Math.min(m.e.r, range.e.r)
    const lastCol = Math.min(m.e.c, range.e.c)
    for (let r = Math.max(m.s.r, range.s.r); r <= lastRow; r += 1) {
      for (let c = Math.max(m.s.c, range.s.c); c <= lastCol; c += 1) {
        if (r === m.s.r && c === m.s.c) continue
        const addr = XLSX.utils.encode_cell({ r: r, c: c })
        if (!sheet[addr]) sheet[addr] = { t: src.t, v: src.v, w: src.w }
      }
    }
  }
}

/**
 * 工作表 -> 二维数组。
 * - 合并单元格展开
 * - 单元格内换行压平
 * - 整列全空的列去掉；行尾空单元格裁掉；整行全空的跳过
 */
function sheetToGrid(sheet) {
  if (!sheet) return []
  clampSheet(sheet)
  const ref = sheet['!ref']
  if (!ref) return []
  let range
  try {
    range = XLSX.utils.decode_range(ref)
  } catch (e) {
    return []
  }
  fillMerges(sheet, range)

  const height = range.e.r - range.s.r + 1
  const width = range.e.c - range.s.c + 1
  if (height <= 0 || width <= 0) return []

  const raw = []
  const colUsed = []
  for (let r = 0; r < height; r += 1) {
    const row = []
    for (let c = 0; c < width; c += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c })]
      const text = cleanCellText(cellText(cell))
      if (text) colUsed[c] = true
      row.push(text)
    }
    raw.push(row)
  }

  const grid = []
  for (let r = 0; r < raw.length; r += 1) {
    const row = []
    let hasValue = false
    for (let c = 0; c < width; c += 1) {
      if (!colUsed[c]) continue
      const text = raw[r][c]
      if (text) hasValue = true
      row.push(text)
    }
    if (!hasValue) continue
    // 只裁行尾空单元格，不影响前面各列的对齐关系
    while (row.length && !row[row.length - 1]) row.pop()
    if (row.length) grid.push(row)
  }
  return grid
}

/**
 * 网格 -> 制表符分隔文本。
 * 单元格内的换行一律压成空格：教务系统爱把「上/午」「第/一/二/节」拆成多行写在一个格子里，
 * 保留换行会让整份文本变成一堆碎片行，模型读不出行列关系。
 */
function gridToText(grid) {
  return (grid || [])
    .map(function (row) {
      return row
        .map(function (cell) {
          return flatten(cell)
        })
        .join('\t')
    })
    .join('\n')
}

function workbookToSheets(workbook) {
  const names = (workbook && workbook.SheetNames) || []
  const sheets = (workbook && workbook.Sheets) || {}
  const out = []
  for (let i = 0; i < names.length && out.length < MAX_SHEETS; i += 1) {
    const sheet = sheets[names[i]]
    if (!sheet) continue // 图表页等在 SheetNames 里但没有单元格数据
    const grid = sheetToGrid(sheet)
    if (!grid.length) continue
    out.push({ index: i + 1, name: names[i], grid: grid, text: gridToText(grid) })
  }
  return { sheets: out, sheetCount: names.length }
}

/** 乱码比例，用于拦住「把二进制文件当文本读」这种情况 */
function garbageRatio(text) {
  if (!text.length) return 0
  const win = 1500
  const starts = [0, Math.max(0, Math.floor(text.length / 2) - win / 2), Math.max(0, text.length - win)]
  let total = 0
  let bad = 0
  starts.forEach(function (start) {
    const sample = text.slice(start, start + win)
    total += sample.length
    for (let i = 0; i < sample.length; i += 1) {
      const c = sample.charCodeAt(i)
      if (c === 9 || c === 10 || c === 13) continue
      if (c < 32 || (c >= 0x7f && c <= 0xa0) || c === 0xfffd) bad += 1
    }
  })
  return total ? bad / total : 0
}

/* --------------------------------- 对外接口 --------------------------------- */

/**
 * 解析一份表格文件。
 * @param {Uint8Array|ArrayBuffer} input 文件字节
 * @returns {{ text: string, sheets: Array, kind: string, codepage: number, sheetCount: number }}
 */
function extract(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (!bytes.length) throw new Error('EMPTYFILE')

  const kind = sniffKind(bytes)
  const codepage = sniffCodepage(bytes)

  if (kind === 'binary') throw new Error('GARBAGE')

  const readOpts = {
    type: 'binary',
    codepage: codepage,
    cellDates: true,
    cellNF: false,
    cellText: true,
    sheetRows: MAX_ROWS + 1,
  }

  let workbook
  if (kind === 'zip' || kind === 'cfb') {
    // xlsx / xlsm / xls / ods：二进制格式，直接按字节交给解析器
    workbook = XLSX.read(bytes, { type: 'array', cellDates: true, cellNF: false, cellText: true, sheetRows: MAX_ROWS + 1 })
  } else if (kind === 'html' || kind === 'xml') {
    const binary = toBinaryString(bytes)
    if (codepage === 65001) {
      workbook = XLSX.read(binary, readOpts)
    } else {
      // 非 UTF-8 的中文网页表格：解析器不会按代码页解，先按字节拆标签再解码
      workbook = XLSX.read(htmlToDelimitedText(binary), readOpts)
    }
  } else {
    workbook = XLSX.read(toBinaryString(bytes), readOpts)
  }

  const result = workbookToSheets(workbook)
  const sheets = result.sheets
  const parts = sheets.map(function (s) {
    return sheets.length > 1 ? '【工作表 ' + s.index + '：' + s.name + '】\n' + s.text : s.text
  })
  const text = parts.join('\n\n')

  if (!text || !text.trim()) {
    throw new Error('EMPTY')
  }
  if (garbageRatio(text) > 0.08) {
    throw new Error('GARBAGE')
  }

  return { text: text, sheets: sheets, kind: kind, codepage: codepage, sheetCount: result.sheetCount }
}

/** 把底层异常翻译成用户能看懂、能照做的提示 */
function friendlyParseError(error) {
  const msg = String((error && error.message) || '')
  if (msg === 'EMPTYFILE') {
    return '这个文件是空的（0 字节），请重新选择一份课表文件。'
  }
  if (msg === 'EMPTY') {
    return '这个表格里没有读到内容。如果表格是空的、或有密码保护，请先在 Excel / WPS 里另存为 .xlsx 再导入。'
  }
  if (msg === 'GARBAGE') {
    return '这个文件读出来是乱码，可能不是真正的表格文件。请在 Excel / WPS 里打开后「另存为 .xlsx」，或直接把表格内容复制粘贴进来。'
  }
  if (/not defined|not a function/i.test(msg)) {
    return '这种格式暂时解析不了，请在 Excel / WPS 里「另存为 .xlsx」后重新导入。'
  }
  if (/unsupported zip|corrupt|central directory|too short/i.test(msg)) {
    return '文件可能没传完整或已经损坏，请重新选择一次；也可以先另存为 .xlsx 再导入。'
  }
  if (/password|encrypt/i.test(msg)) {
    return '这个文件有密码保护，请先取消密码保护或另存为 .xlsx 再导入。'
  }
  if (/not a spreadsheet|not a valid/i.test(msg)) {
    return '这看起来不是表格文件，请确认选的是课表的 Excel / CSV 文件。'
  }
  if (/cannot read propert|undefined|null is not an object/i.test(msg)) {
    // 解析器内部的边界异常（例如文件结构特殊）
    return '这个表格的结构比较特殊，暂时没解析成功。可以在 Excel / WPS 里「另存为 .xlsx」，或直接把表格内容复制粘贴进来。'
  }
  if (/out of memory|too large|maximum/i.test(msg)) {
    return '文件太大，请把课表拆成几份分别导入。'
  }
  return '文件读取失败：' + (msg || '未知错误') + '（可以试试另存为 .xlsx，或直接复制粘贴表格内容）'
}

module.exports = {
  extract,
  friendlyParseError,
  gridToText,
}
