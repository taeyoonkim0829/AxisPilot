// node scripts/torque-curves/mitsubishi-map.cjs <charts.json> <out.json> <families, e.g. HK-KT,HK-ST> [check]
// The chart per Mitsubishi item (for apply.mjs): same amplifier class standard torque > same class torque increased > any standard
const fs = require('fs')
const [json, outFile, fams, check] = process.argv.slice(2)
const r = require(json); const out = {}; let n = 0; const ms = []
for (const f of fams.split(',')) ms.push(...require(process.cwd() + '/data/motors/Mitsubishi/' + f + '.json').items)
for (const m of ms) {
  const b = m.model.replace(/ \(brake\)$/, ''); const base = b.replace(/ \(.*$/, '').replace(/B$/, ''); const v = m.voltage >= 300 ? '400' : '200'
  const all = Object.entries(r[base] ?? {})
  const pick = all.find(([k]) => k.endsWith('|' + v)) ?? all.find(([k]) => k.endsWith('|' + v + '|inc')) ?? all.find(([k]) => !k.endsWith('|inc')) ?? all[0]
  if (!pick) { console.log('NO', m.model); continue }
  out[b] = { [pick[0]]: pick[1] }; n++
  const c = pick[1]; const pr = c.plateau / m.peakTorque, er = c.end / m.maxSpeed
  if (check && !m.brake && (Math.abs(pr - 1) > 0.03 || er > 1.03 || er < 0.97)) console.log(m.model, pick[0], 'plateau/peak', pr.toFixed(3), 'end/max', er.toFixed(3))
}
fs.writeFileSync(outFile, JSON.stringify(out)); console.log('mapped', n, 'of', ms.length)
