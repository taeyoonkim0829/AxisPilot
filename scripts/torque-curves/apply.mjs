// Writes the max. torque curves read from the makers' charts (scripts/torque-curves/<maker>.py → JSON of
// { model: { chart: { points: [[rpm / max. speed, torque / peak torque], …] } } }; `absolute`: the rpm as read) into
// the motor files as `torqueCurve` [[rpm, Nm], …], scaled by each item's maxSpeed and peakTorque: inserted after its "maxSpeed" line
// (the files are hand-formatted, so they are edited as text), replacing an earlier curve.
// node scripts/torque-curves/apply.mjs [--field=torqueCurve1P --points=points1P] <charts.json> <chart priority, '|' separated; * = any other chart, !name = never> <motor JSON files…>
// (--field / --points: write another curve of the charts, e.g. Mitsubishi's 1-phase one; items whose chart has none get none)
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const flag = (name, def) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def
const field = flag('field', 'torqueCurve')
const key = flag('points', 'points')
const [charts, priority, ...files] = args.filter((a) => !a.startsWith('--'))
const res = JSON.parse(readFileSync(charts, 'utf8'))
const order = priority.split('|')
const rank = (k) => (order.includes(`!${k}`) ? Infinity : order.includes(k) ? order.indexOf(k) : order.includes('*') ? order.indexOf('*') : Infinity)
const round = (v) => Number(v.toPrecision(3))
let written = 0
const missing = []
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n')
  const out = []
  let item = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.trimStart().startsWith(`"${field}": [`)) {
      while (!/^\s*\],?$/.test(lines[i])) i++ // drop the old curve
      continue
    }
    const id = line.match(/^\s*"model": "(.+)",$/)
    if (id) item = { model: id[1].replace(/ \(brake\)$/, ''), peak: null }
    const peak = line.match(/^\s*"peakTorque": ([\d.]+),$/)
    if (peak && item) item.peak = Number(peak[1])
    out.push(line)
    const max = line.match(/^(\s*)"maxSpeed": ([\d.]+),$/)
    if (!max || !item) continue
    const chart = Object.entries(res[item.model] ?? {}).filter(([k]) => rank(k) < Infinity).sort(([a], [b]) => rank(a) - rank(b))[0]
    if (!chart || item.peak == null) { missing.push(item.model); continue }
    if (!chart[1][key]) continue
    const maxSpeed = Number(max[2])
    let curve = chart[1][key].map(([u, t]) => [chart[1].absolute ? u : u * maxSpeed, t * item.peak])
    // a chart read a little past the item's max. speed ends there, at the torque the curve has at it
    const over = curve.findIndex(([n]) => n > maxSpeed)
    if (over > 0) {
      const [[n0, t0], [n1, t1]] = [curve[over - 1], curve[over]]
      curve = [...curve.slice(0, over), ...(n0 < maxSpeed ? [[maxSpeed, t0 + ((maxSpeed - n0) / (n1 - n0)) * (t1 - t0)]] : [])]
    }
    const pts = curve.map(([n, t]) => `[${Math.round(n)}, ${round(t)}]`)
    out.push(`${max[1]}"${field}": [`, ...pts.map((p, j) => `${max[1]}  ${p}${j < pts.length - 1 ? ',' : ''}`), `${max[1]}],`)
    written++
  }
  writeFileSync(file, out.join('\n'))
}
console.log(`${written} curves written; without a chart: ${[...new Set(missing)].join(' ') || '-'}`)
