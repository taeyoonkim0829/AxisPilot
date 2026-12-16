// Second look at the drawing audit's clashes (no test: run on demand, after drawings.test.ts):
//   AXISPILOT_VERIFY=tmp/audit npx vitest run scripts/audit/verify.test.ts
// The audit tessellates coarsely; a chord of a curved face can reach a few tenths of a mm into its neighbour. Here the
// clashes are grouped (kit, the two bodies; gearbox ratios and motor bodies merged), the deepest case of each group is
// built again with only the two parts involved, tessellated finely (0.05 mm, 0.1 rad) and measured again. Writes
// <dir>/verify.jsonl: group, count, coarse and fine depth, the case.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { assemble } from '../../src/cad/assemble'
import { comboDrawings, comboParts } from '../../src/cad/combo'
import { writeStep } from '../../src/cad/step'
import { all, bodies, cases, deepestAt, load, penetration } from './drawings.test'
import { apply, invert } from '../../src/cad/geometry'

const dir = process.env.AXISPILOT_VERIFY
const HARDWARE = /ISO|DIN|M\d+x\d|GUK|NBR|\bM\d+\b|screw|schraube|nut\b|washer|scheibe|^M\d+_\d+L/i

const norm = (s: string) => {
  const [role, ...rest] = s.split(':')
  const name = rest.join(':').replace(/^\d{5,8} /, '').replace(/-G\d+-/, '-G*-')
  return `${role}:${role === 'motor' ? '' : name}`
}

describe.skipIf(!dir)('verify clashes', () => {
  it('finely', async () => {
    const rows = readFileSync(join(dir!, 'drawings.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const groups = new Map<string, { n: number; mm: number; key: string; a: string; b: string }>()
    for (const r of rows)
      for (const f of r.findings) {
        if (f.kind !== 'clash') continue
        const g = [r.kit, ...[norm(f.a), norm(f.b)].sort()].join('|')
        const o = groups.get(g)
        if (!o || f.mm > o.mm) groups.set(g, { n: (o?.n ?? 0) + 1, mm: f.mm, key: r.key, a: f.a, b: f.b })
        else o.n++
      }
    const file = join(dir!, 'verify.jsonl')
    const done = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).group) : [])
    const byKey = new Map(cases().map((c) => [c.key, c]))
    // AXISPILOT_GROUPS: a file of group names (one per line) to look at, else every group
    const only = process.env.AXISPILOT_GROUPS ? new Set(readFileSync(process.env.AXISPILOT_GROUPS, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)) : null
    let ran = 0
    for (const [group, g] of groups) {
      if (done.has(group) || (only && !only.has(group))) continue
      if (++ran > Number(process.env.AXISPILOT_MAX ?? Infinity)) break
      const c = byKey.get(g.key)
      let fine: number | string = 'no case'
      let where: Record<string, number[]> = {}
      if (c) {
        try {
          const found = comboDrawings(c.sel, all)
          const cp = await comboParts(c.sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, c.options)
          const roles = [g.a.split(':')[0], g.b.split(':')[0]]
          const parts = cp.parts.filter((p) => roles.includes(p.role))
          const step = writeStep(assemble(cp.name, parts))
          const bs = await bodies(step, parts.length, true)
          const name = (s: string) => s.split(':').slice(1).join(':')
          const of = (s: string) => bs.filter((b) => parts[b.part]?.role === s.split(':')[0] && b.name === name(s) && !HARDWARE.test(b.name))
          fine = 0
          for (const x of of(g.a))
            for (const y of of(g.b))
              for (const [u, v] of [[x, y], [y, x]]) {
                const d = penetration(u, v)
                if (d > fine) {
                  fine = d
                  // the deepest point in each part's own file coordinates
                  where = Object.fromEntries([u, v].map((b) => [`${parts[b.part].role}:${b.name}`, apply(invert(parts[b.part].transform), deepestAt.point!).map((t) => +t.toFixed(1))]))
                }
              }
          fine = +fine.toFixed(2)
        } catch (e) {
          fine = String((e as Error).message)
        }
      }
      appendFileSync(file, JSON.stringify({ group, n: g.n, coarse: g.mm, fine, where, a: g.a, b: g.b, key: g.key }) + '\n')
    }
  }, 24 * 3600 * 1000)
})
