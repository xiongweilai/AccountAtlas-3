import fs from 'node:fs'
import { parseWorkbook, autoMap } from '../.tmp/sheet.mjs'
import * as XLSX from 'xlsx'

const results = []
const check = (name, ok, extra = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  → ' + extra : ''}`)
}

// CSV
const csv = '邮箱,软件,账号名称,用户名,登录方式,备注\nA@example.com,GitHub,主账号,alice,邮箱密码,工作用\nB@example.com,Cloudflare,备号,bob,Google 登录,\n'
const csvFile = new File([csv], 'demo.csv', { type: 'text/csv' })
const parsedCsv = await parseWorkbook(csvFile)
check('CSV 解析表头', parsedCsv.headers.join(',') === '邮箱,软件,账号名称,用户名,登录方式,备注', parsedCsv.headers.join(','))
check('CSV 解析行数', parsedCsv.rows.length === 2, String(parsedCsv.rows.length))
check('CSV 首行内容', parsedCsv.rows[0]['软件'] === 'GitHub', parsedCsv.rows[0]['软件'])

const map = autoMap(parsedCsv.headers)
check('自动映射邮箱列', map.email === '邮箱', map.email)
check('自动映射软件列', map.software === '软件', map.software)
check('自动映射账号名称列', map.nickname === '账号名称', map.nickname)
check('自动映射用户名列', map.username === '用户名', map.username)
check('自动映射登录方式列', map.loginMethod === '登录方式', map.loginMethod)

// JSON
const jsonFile = new File([JSON.stringify([{ 邮箱: 'c@example.com', 软件: 'Steam' }])], 'demo.json', { type: 'application/json' })
const parsedJson = await parseWorkbook(jsonFile)
check('JSON 解析', parsedJson.rows.length === 1 && parsedJson.rows[0]['软件'] === 'Steam')

// XLSX
const wb = XLSX.utils.book_new()
const ws = XLSX.utils.aoa_to_sheet([
  ['邮箱', '软件'],
  ['d@example.com', 'Discord']
])
XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
const xlsxFile = new File([buf], 'demo.xlsx')
const parsedXlsx = await parseWorkbook(xlsxFile)
check('XLSX 解析', parsedXlsx.rows.length === 1 && parsedXlsx.rows[0]['邮箱'] === 'd@example.com', JSON.stringify(parsedXlsx.rows[0] ?? {}))

const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} 通过`)
fs.writeFileSync(new URL('./sheet-last-run.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed }, null, 2))
process.exit(failed ? 1 : 0)
