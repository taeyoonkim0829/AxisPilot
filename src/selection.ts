// One axis's selection chain (axis → motor → gearbox → kit) from its requirements and the user's picks, shared by
// the single-axis screen and each axis of the gantry screen.
import { selectAxes, type AxisEvaluation } from './calc/axisSelection'
import { attachController } from './calc/controllerSelection'
import { attachKit, evaluateKit, findKits, orderKits, withKitInertia, type KitEvaluation, type KitMatch } from './calc/kitSelection'
import { bestOption, evaluateDrive, gearboxOptionsFor, motorListed, selectMotors, type DriveEvaluation } from './calc/motorSelection'
import { baseParallel, gantryBase, gantryChain, gantryRequirements, provisionalMotorMass, stageOf, withBaseSpacing, type GantryAxis, type GantryInputs, type Stage } from './calc/gantry'
import type { Requirements, Settings } from './calc/types'
import { gantryJoint, jointMass, kitList, type GantryJoint } from './calc/gantryKits'
import { adapters, axes, brakingResistors, cables, controllers, guides, kits, motors, sensors, shafts } from './data'

/** The user's picks; null = the recommendation */
export interface Picks {
  axisId: string | null
  motorId: string | null
  /** gearbox picked in step 3; null = the motor step's recommendation (direct drive unless useGearbox) */
  gearboxId: string | null
  kitId: string | null
}

export const noPicks: Picks = { axisId: null, motorId: null, gearboxId: null, kitId: null }

export interface Selection {
  axisResults: AxisEvaluation[]
  selectedAxis: AxisEvaluation | null
  gearboxOptions: DriveEvaluation[]
  selectedDrive: DriveEvaluation | null
  kitMatch: KitMatch | null
  /** kits checked by attachKit, in list order */
  kitEvals: KitEvaluation[]
  selectedKitEval: KitEvaluation | null
  /** SA kits of the match, checked like the standard ones where they carry a standard kit's data (`dataSource`) */
  specialKitEvals: KitEvaluation[]
}

/** Mounting kit, then Festo drive package: both verdicts fold into the drive option's status. */
function attachParts(axisEval: AxisEvaluation, drive: DriveEvaluation, settings: Settings) {
  return attachController(axisEval, attachKit(axisEval, drive, kits, settings), settings, { controllers, resistors: brakingResistors, cables })
}

const byModel = new Intl.Collator(undefined, { numeric: true })

/**
 * The recommended axis: of those with the best verdict (not failing), the first by model name, the top row of the
 * axis table as it opens (sorted by model, sizes by value: ELGT-BS-90-…-10P before -20P and -120-…)
 */
export function recommendedAxis(results: AxisEvaluation[]): AxisEvaluation | null {
  const best = results.find((r) => r.status !== 'fail')
  if (!best) return null
  return results.filter((r) => r.status === best.status).reduce((a, r) => (byModel.compare(r.order.model, a.order.model) < 0 ? r : a))
}

export function computeSelection(req: Requirements, settings: Settings, picks: Picks): Selection {
  const axisResults = selectAxes(axes, req, settings, shafts, guides, sensors)
  // Keep the user's pick while it is still listed; otherwise fall back to the best candidate.
  const selectedAxis = axisResults.find((r) => r.axis.id === picks.axisId) ?? recommendedAxis(axisResults)
  // The picked motor while the motor step lists it (the list itself is `motorList`, built apart: the costly part)
  const selectedMotor = (selectedAxis && motors.find((m) => m.id === picks.motorId && motorListed(m, settings))) || null
  // Direct drive only, or each compatible gearbox when the motor step is set to use one; only a handful.
  const gearboxOptions =
    selectedAxis && selectedMotor
      ? (settings.useGearbox ? gearboxOptionsFor(selectedMotor) : [null]).map((g) =>
          attachParts(selectedAxis, evaluateDrive(selectedAxis, selectedMotor, g, settings), settings),
        )
      : []
  // The user's gearbox pick in step 3, else the one the motor step recommends (its list row's)
  const listedDrive = gearboxOptions.find((o) => o.gearbox && o.gearbox.id === picks.gearboxId) ?? bestOption(gearboxOptions)
  const kitMatch = selectedAxis && listedDrive ? findKits(selectedAxis.axis, listedDrive.motor, listedDrive.gearbox, kits, settings.kitType, selectedAxis.options) : null
  const kitEvals = listedDrive?.kits ?? []
  // The user's pick, else the drive's recommended kit
  const selectedKitEval = kitEvals.find((e) => e.kit.id === picks.kitId) ?? listedDrive?.kit ?? null
  // the motor's inertia ratio follows the kit picked
  const selectedDrive = listedDrive && withKitInertia(listedDrive, selectedKitEval)
  const specialKitEvals =
    selectedAxis && listedDrive && kitMatch ? orderKits(kitMatch.special).map((k) => evaluateKit(selectedAxis, listedDrive, k, settings)) : []
  return { axisResults, selectedAxis, gearboxOptions, selectedDrive, kitMatch, kitEvals, selectedKitEval, specialKitEvals }
}

/**
 * The motor step's list for the selected axis (`axisId`): one drive option per listed motor, kit and drive package
 * attached. The costly part of the selection (every motor, with 감속기 사용 every gearbox of each): the page builds it
 * in a worker (`ui/useMotorList.ts`) while the rest of the selection stays on the page.
 */
export function motorList(req: Requirements, settings: Settings, axisId: string): DriveEvaluation[] {
  const axisEval = selectAxes(axes, req, settings, shafts, guides, sensors).find((r) => r.axis.id === axisId)
  return axisEval ? selectMotors(axisEval, motors, settings, (d) => attachParts(axisEval, d, settings)) : []
}

/** kg of the drive on the axis: motor, gearbox and kit; a provisional motor mass until a motor is picked. */
export function driveMassOf(selection: Selection, axis: GantryAxis): { mass: number } {
  const drive = selection.selectedDrive
  if (!drive) return { mass: provisionalMotorMass[axis] }
  return { mass: (drive.motor.mass ?? provisionalMotorMass[axis]) + (drive.gearbox?.mass ?? 0) + (selection.selectedKitEval?.kit.mass ?? 0) }
}

/** One axis of the gantry: its derived requirements and selection, and what it hands to the axis carrying it. */
export interface GantryAxisResult {
  axis: GantryAxis
  /** null while an axis it carries has no selection */
  req: Requirements | null
  sel: Selection | null
  /** the selected axis with everything it carries; null without a selection */
  stage: Stage | null
  /** kg of the drive on this axis (provisional until a motor is picked) */
  drive: { mass: number } | null
  /** what this axis carries, kg each: payload, then each axis below it and its drive (labels with `{axis}`) */
  carried: { label: string; axis?: string; model?: string; mass: number }[]
  /** the gantry kit joining the axis below (the one this axis carries) to this axis's slide */
  joint: GantryJoint | null
  /** two base axes: the spacing set to fit the gantry kits (mm), when it differs from the entered one */
  spacing?: { entered: number; used: number }
}

/** mm, overall length of a selected gantry axis at its ordered stroke (as drawn); null without `baseLength` */
function carriedLength(r: GantryAxisResult): number | null {
  const e = r.sel?.selectedAxis
  return e && e.axis.baseLength != null ? (e.order.stroke ?? r.req!.stroke) + e.axis.baseLength : null
}

/**
 * The gantry's axes in selection order (tool first). Each axis carries the stage of the one before it; a moving
 * Z profile carries its own drive, so it is evaluated a second time with the mass of the drive selected the first
 * time.
 */
export function computeGantry(g: GantryInputs, settings: Record<GantryAxis, Settings>, picks: Record<GantryAxis, Picks>): GantryAxisResult[] {
  const out: GantryAxisResult[] = []
  const stages: Stage[] = []
  let carried: GantryAxisResult['carried'] = [{ label: '부하', mass: g.payload }]
  for (const a of gantryChain(g.config)) {
    const below = out.at(-1)
    if (below && !below.stage) {
      out.push({ axis: a, req: null, sel: null, stage: null, drive: null, carried: [], joint: null })
      continue
    }
    const evaluate = (g: GantryInputs) => {
      let req = gantryRequirements(g, a, below?.stage ?? null, stages)
      let sel = computeSelection(req, settings[a], picks[a])
      let drive = driveMassOf(sel, a)
      if (req.movingProfile) {
        req = { ...req, movingProfile: { driveMass: drive.mass } }
        sel = computeSelection(req, settings[a], picks[a])
        drive = driveMassOf(sel, a)
      }
      // The kit joining the axis below to this one depends on both; its mass moves with this axis: evaluated again
      const jointFor = (s: Selection) =>
        below?.sel?.selectedAxis && s.selectedAxis
          ? gantryJoint(g, a, below.axis, s.selectedAxis.axis, below.sel.selectedAxis.axis, below.req!.stroke, adapters, carriedLength(below))
          : null
      let joint = jointFor(sel)
      if (joint?.kit) {
        // a kit pinning the carried axis at its drive end on the −t side turns the carried stage
        if (below!.sel?.selectedAxis && below!.req && below!.drive) {
          below!.stage = stageOf(below!.axis, g, below!.sel.selectedAxis, below!.req, below!.drive.mass, joint.driveSign)
          stages[stages.length - 1] = below!.stage
        }
        req = gantryRequirements(g, a, below!.stage, stages, { mass: jointMass(joint), offset: joint.offset, at: joint.kitAt })
        if (req.movingProfile) req = { ...req, movingProfile: { driveMass: drive.mass } }
        sel = computeSelection(req, settings[a], picks[a])
        drive = driveMassOf(sel, a)
        joint = jointFor(sel)
      }
      return { req, sel, drive, joint }
    }
    let { req, sel, drive, joint } = evaluate(g)
    // two base axes (X, or Y in yz) carrying the next on gantry kits: their spacing set to the one that fits the kits
    // (clear of each other, the carried profile reaching the second kit's profile mountings or its far end at the bracket);
    // twice, as the base axis (and so its kit) may change with it. A custom cross beam (`joint.beam`) has no `span`: the
    // entered spacing stays
    let spacing: GantryAxisResult['spacing']
    for (let pass = 0; pass < 2; pass++) {
      const fit = joint?.span?.spacing
      const entered = baseParallel(g).spacing
      const used = spacing?.used ?? entered
      if (a !== gantryBase(g.config) || fit == null || Math.abs(fit - used) < 0.05) break
      spacing = { entered, used: fit }
      ;({ req, sel, drive, joint } = evaluate(withBaseSpacing(g, fit)))
    }
    const kitLoad = joint?.kit
      ? [
          { label: '조합 키트', model: kitList(joint.kits), mass: joint.kits.reduce((m, k) => m + k.mass, 0) },
          // the profile mountings clamping the carried axis on the second kit
          ...(joint.mountings ? [{ label: '프로파일 마운팅', model: `${joint.mountings.model} × ${joint.mountings.quantity}`, mass: joint.mountings.mass }] : []),
          // a custom cross beam at its length, with the Z plate on it
          ...(joint.beam
            ? [{ label: '크로스 빔 (주문 제작)', model: `${joint.beam.bracket.model} L ${Math.round(joint.beam.length)} mm`, mass: jointMass({ kits: [], beam: { ...joint.beam, plate: null } }) }]
            : []),
          ...(joint.beam?.plate ? [{ label: '조합 키트', model: kitList([joint.beam.plate]), mass: joint.beam.plate.mass }] : []),
        ]
      : []
    const stage = sel.selectedAxis ? stageOf(a, g, sel.selectedAxis, req, drive.mass) : null
    out.push({ axis: a, req, sel, stage, drive, carried: [...carried, ...kitLoad], joint, spacing })
    if (stage && sel.selectedAxis) {
      stages.push(stage)
      const name = a.toUpperCase()
      carried = [
        ...carried,
        ...kitLoad,
        { label: '{axis}축', axis: name, model: sel.selectedAxis.order.model, mass: sel.selectedAxis.axisMass },
        { label: '{axis}축 구동부', axis: name, mass: drive.mass },
      ]
    }
  }
  return out
}
