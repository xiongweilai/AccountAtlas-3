export interface ParsedSheet {
  headers: string[]
  rows: Record<string, string>[]
  format: 'xlsx' | 'csv' | 'json' | 'txt'
  filename: string
}

export async function parseWorkbook(file: File): Promise<ParsedSheet> {
  const name = file.name.toLowerCase()
  const format: ParsedSheet['format'] = name.endsWith('.json')
    ? 'json'
    : name.endsWith('.csv')
      ? 'csv'
      : name.endsWith('.txt')
        ? 'txt'
        : 'xlsx'

  if (format === 'json') {
    const text = await file.text()
    const parsed = JSON.parse(text)
    const rows: Record<string, unknown>[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : []
    const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))]
    return { headers, rows: rows.map((r) => Object.fromEntries(headers.map((h) => [h, String(r[h] ?? '')]))), format, filename: file.name }
  }

  if (format === 'csv' || format === 'txt') {
    const buf = await file.arrayBuffer()
    const text = decodeText(buf)
    const matrix = parseDelimited(text)
    const headerRow = (matrix[0] ?? []).map((h) => h.trim()).filter(Boolean)
    if (!headerRow.length) throw new Error('文件里没有表头')
    const rows = matrix
      .slice(1)
      .map((r) => {
        const obj: Record<string, string> = {}
        headerRow.forEach((h, i) => {
          obj[h] = (r[i] ?? '').trim()
        })
        return obj
      })
      .filter((r) => Object.values(r).some(Boolean))
    return { headers: headerRow, rows, format, filename: file.name }
  }

  const buf = await file.arrayBuffer()
  // xlsx 解析器约 350 kB，只有真的拖进 .xlsx 才值得下载；
  // CSV/JSON/TXT 走上面的自实现解析，不碰它。
  const xlsxMod = await import('xlsx')
  const XLSX = (xlsxMod as unknown as { default?: typeof xlsxMod }).default ?? xlsxMod
  const wb = XLSX.read(buf, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '' })
  const headerRow = (matrix[0] ?? []).map((h) => String(h).trim()).filter(Boolean)
  if (!headerRow.length) throw new Error('文件里没有表头')
  const rows = matrix.slice(1).map((r) => {
    const obj: Record<string, string> = {}
    headerRow.forEach((h, i) => {
      obj[h] = String((r as string[])[i] ?? '').trim()
    })
    return obj
  })
  return { headers: headerRow, rows: rows.filter((r) => Object.values(r).some(Boolean)), format, filename: file.name }
}

/** 优先 UTF-8；出现替换字符时回退 GBK（Excel 导出的中文 CSV 常见） */
function decodeText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('gbk').decode(bytes)
    } catch {
      return utf8
    }
  }
  return utf8
}

/** 极简 CSV/TSV 解析：支持双引号包裹、引号转义、CRLF */
export function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const delimiter = clean.split('\n')[0]?.includes('\t') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') {
      field += ch
    }
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

export interface ColumnMapping {
  email: string
  software: string
  nickname: string
  username: string
  loginMethod: string
  note: string
}

const RULES: { key: keyof ColumnMapping; words: string[] }[] = [
  { key: 'email', words: ['邮箱', 'email', 'mail', 'e-mail'] },
  { key: 'software', words: ['软件', '网站', '平台', '应用', 'app', 'site', 'service'] },
  { key: 'nickname', words: ['账号名称', '账号名', '名称', 'nickname', 'label'] },
  { key: 'username', words: ['用户名', '登录名', '账号', 'username', 'user', 'id'] },
  { key: 'loginMethod', words: ['登录方式', '登录', 'method', 'login'] },
  { key: 'note', words: ['备注', '说明', 'note', 'remark'] }
]

export function autoMap(headers: string[]): ColumnMapping {
  const used = new Set<string>()
  const map: ColumnMapping = { email: '', software: '', nickname: '', username: '', loginMethod: '', note: '' }
  for (const rule of RULES) {
    const hit = headers.find((h) => {
      if (used.has(h)) return false
      const lower = h.toLowerCase()
      return rule.words.some((w) => lower.includes(w.toLowerCase()))
    })
    if (hit) {
      map[rule.key] = hit
      used.add(hit)
    }
  }
  return map
}
