// The app's own Y-end clearance check (cad/clearance.ts yEndClashes, the warning in 조합축 도면) on the drawings
// export.test.ts wrote, to set beside gantry.py's exact result. Runs only when asked:
//   AXISPILOT_APPCHECK=tmp/interference npx vitest run scripts/interference/appcheck.test.ts
// Writes <scenario>.app.json: the pairs the app warns about (end, moving, fixed), or the skipped reason.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { driveClashes, yEndClashes } from '../../src/cad/clearance'
import type { ComboPart } from '../../src/cad/combo'
import { bodies } from '../audit/drawings.test'

const dir = process.env.AXISPILOT_APPCHECK

describe.skipIf(!dir)('app Y-end check on the exported gantry drawings', () => {
  it('writes <scenario>.app.json', async () => {
    for (const f of readdirSync(dir!).filter((f) => f.endsWith('.json') && !f.includes('.'+'app') && !f.includes('.clash'))) {
      const stem = join(dir!, f.replace(/\.json$/, ''))
      if (existsSync(`${stem}.app.json`)) continue
      const meta = JSON.parse(readFileSync(`${stem}.json`, 'utf8'))
      // a gantry kit counts with the axis whose slide it stands on, as in the app's parts
      const parts = meta.parts.map((p: { name: string; role: string; axis: string | null; base: string | null }) => ({ ...p, axis: p.axis ?? p.base })) as ComboPart[]
      const meshes = (await bodies(readFileSync(`${stem}.step`, 'utf8'), parts.length)).map((b) => ({ part: b.part, name: b.name, positions: b.p, index: b.t }))
      writeFileSync(`${stem}.app.json`, JSON.stringify({ unkitted: meta.unkitted, clashes: meta.ySlide ? yEndClashes(parts, meshes, meta.ySlide) : [], drives: driveClashes(parts, meshes) }))
    }
  }, 3_600_000)
})
