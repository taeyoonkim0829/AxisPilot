import { axisCog, optionDrawingCodes, type AxisEvaluation } from '../calc/axisSelection'
import type { DriveEvaluation } from '../calc/motorSelection'
import type { Requirements, Settings } from '../calc/types'
import { comboDrawings, type ComboDrawings, type ComboSelection, type TwinAxis } from '../cad/combo'
import { shaftDrawingFor } from '../cad/drawings'
import { axes } from '../data'
import type { Axis, Kit } from '../data/types'

/** An axis with a long main slide (ELGD …-L, EGC GV): the axis of the same module with the standard slide its
 *  additional slides are (same drive, main slide as long as the additional one); null when the slides are alike */
export function standardSlideAxis(axis: Axis): Axis | null {
  const extra = axis.additionalSlide
  if (!extra || axis.slideLength == null || axis.slideLength === extra.length) return null
  return axes.find((a) => a.moduleNumber === axis.moduleNumber && a.drive === axis.drive && a.slideLength === extra.length) ?? null
}

/**
 * What one axis's combination drawing is built from (step 5, and each axis of the gantry drawing): the selection,
 * its drawing files, the requirements with the COG relative to the first axis, and the second axis of a twin
 * arrangement (its own drive train under motor sync, else the KSK when it has a drawing; LM guides are not drawn).
 * `support`: how the axis is held (its profile mountings, `AxisEvaluation.profileMounting`, are drawn by it), null
 * where it sits on a gantry kit.
 */
export function comboInputs(
  axis: AxisEvaluation | null,
  drive: DriveEvaluation | null,
  kit: Kit | null,
  input: Requirements,
  support: Settings['support'] | null = null,
): { selection: ComboSelection | null; found: ComboDrawings | null; twin: TwinAxis | undefined; req: Requirements } {
  // The drawing is built from the first axis: the COG is placed relative to its slide centre.
  const req = { ...input, cog: axisCog(input, axis?.layout) }
  const selection: ComboSelection | null =
    axis && drive && kit
      ? {
          axis: axis.axis,
          axisModel: axis.order.model,
          stroke: axis.order.stroke ?? req.stroke,
          ...(axis.options?.slides.length
            ? {
                extraSlides: axis.options.slides.map((code, i) => ({
                  side: code === axis.axis.additionalSlide?.left ? ('left' as const) : ('right' as const),
                  pitch: axis.options!.pitches[i] * 1000,
                })),
                slideAxis: standardSlideAxis(axis.axis),
              }
            : {}),
          motor: drive.motor,
          gearbox: drive.gearbox,
          kit,
          ...(axis.guide
            ? {
                guide: {
                  guide: axis.guide.guide,
                  model: axis.guide.model,
                  stroke: axis.guide.stroke,
                  // guide axes beside the axis (mm from it along +y), from the arrangement
                  offsets:
                    axis.guide.guide.kind === 'axis'
                      ? axis.layout.positions
                          .map((p, i) => (axis.layout.isAxis[i] ? null : Math.round((p - axis.layout.positions[axis.layout.isAxis.indexOf(true)]) * 1000)))
                          .filter((o): o is number => o != null)
                      : [],
                },
              }
            : {}),
          ...(axis.sensing ? { sensing: axis.sensing } : {}),
          ...(axis.options?.mounting ? { mounting: axis.options.mounting } : {}),
          ...(optionDrawingCodes(axis.axis, axis.options).length ? { options: optionDrawingCodes(axis.axis, axis.options) } : {}),
          ...(axis.options?.clamping ? { clampLength: axis.options.extension } : {}),
          ...(axis.options?.encoderPosition ? { encoderPosition: axis.options.encoderPosition } : {}),
          ...(axis.options?.sa?.key ? { keyShaft: true } : {}),
          ...(support && axis.profileMounting ? { profileMounting: { mounting: axis.profileMounting, support } } : {}),
        }
      : null
  const found = selection ? comboDrawings(selection) : null
  const shaftDrawing = axis?.shaft ? shaftDrawingFor(axis.shaft.shaft) : null
  const twin: TwinAxis | undefined =
    axis && axis.layout.axes > 1 && input.parallel
      ? {
          spacing: input.parallel.spacing,
          drive: axis.layout.mode === 'twinMotor',
          ...(axis.shaft && shaftDrawing && !shaftTooShort(axis)
            ? { shaft: { model: axis.shaft.model, length: axis.shaft.length, drawing: shaftDrawing } }
            : {}),
        }
      : undefined
  return { selection, found, twin, req }
}

/**
 * The KSK is shorter than its order range (the axis spacing too short): it is left out of the drawing, as its model,
 * drawn at the shortest nominal length, cannot be shortened (the calc fails `연결축 공칭 길이 LN`)
 */
export const shaftTooShort = (axis: AxisEvaluation): boolean => !!axis.shaft && axis.shaft.length < axis.shaft.shaft.lengthRange[0]

/** The part of a rebuild key that a combination's inputs give */
export const comboKey = (selection: ComboSelection, req: Requirements, twin: TwinAxis | undefined) =>
  [
    selection.axis.id,
    selection.stroke,
    selection.extraSlides?.map((s) => `${s.side}@${s.pitch}`).join('+') ?? '',
    selection.options?.join('+') ?? '',
    selection.keyShaft ? 'DK' : '',
    selection.motor.id,
    selection.gearbox?.id,
    selection.kit.id,
    req.mounting,
    req.cog.x,
    req.cog.y,
    req.cog.z,
    twin ? `${twin.spacing}/${twin.drive}/${twin.shaft?.model ?? ''}` : '',
    selection.guide ? `${selection.guide.model}@${selection.guide.offsets.join(',')}` : '',
    selection.sensing ? selection.sensing.switches.map((s) => s.part.model).join(',') : '',
    selection.mounting ?? '',
  ].join('|')
