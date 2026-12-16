// driveClashes on real drawings: the parallel kits the audit found with the motor in the axis body
import { describe, expect, it } from 'vitest'
import { assemble } from '../../src/cad/assemble'
import { driveClashes } from '../../src/cad/clearance'
import { comboDrawings, comboParts } from '../../src/cad/combo'
import { writeStep } from '../../src/cad/step'
import { all, bodies, cases, load } from './drawings.test'

const run = process.env.AXISPILOT_DRIVECLASH ? it : it.skip
describe('drive clash on real drawings', () => {
  run('flags the ESBF parallel SA kit with AB090 + APM-FE15A, not with the small motor', async () => {
    const list = cases()
    const pick = (kit: RegExp, motor: RegExp, gearbox: RegExp | null) =>
      list.find((c) => kit.test(c.sel.kit.product) && motor.test(c.sel.motor.model) && (gearbox ? gearbox.test(c.sel.gearbox?.model ?? '') : !c.sel.gearbox))!
    const check = async (c: ReturnType<typeof pick>) => {
      const cp = await comboParts(c.sel, comboDrawings(c.sel, all), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, c.options)
      return driveClashes(cp.parts, (await bodies(writeStep(assemble(cp.name, cp.parts)), cp.parts.length)).map((b) => ({ part: b.part, name: b.name, positions: b.p, index: b.t })))
    }
    expect((await check(pick(/BF063U090G0D/, /APM-FE15A/, /AB090/))).length).toBeGreaterThan(0)
    const ok = pick(/EAMM-U-65-T42-60P-87/, /./, null)
    expect(await check(ok)).toEqual([])
  }, 600_000)
})
