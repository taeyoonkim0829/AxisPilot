import { expect, it } from 'vitest'
import { motors } from './index'

// The gantry loads take the motor mass from the data: there is no input to stand in for a missing one.
it('every motor offered has a mass', () => {
  expect(motors.filter((m) => !(m.mass != null && m.mass > 0)).map((m) => m.model)).toEqual([])
})

// Torque-speed curves read from the data sheet charts: from standstill at the peak torque, never rising, not beyond the max. speed.
it('torque curves start at the peak torque and fall with speed up to the max. speed at most', () => {
  const bad = motors
    .filter((m) => !m.stepper)
    .flatMap((m) => [m.torqueCurve, m.torqueCurve1P].filter((c) => c != null).map((c) => ({ m, c })))
    .filter(({ m, c }) => {
      return (
        c[0][0] !== 0 ||
        Math.abs(c[0][1] / m.peakTorque - 1) > 0.01 ||
        c.some(([n, t], i) => i > 0 && (n < c[i - 1][0] || t > c[i - 1][1])) ||
        // it may end below the max. speed (Festo HS at 565 V DC: the data's max. speed is at 680 V DC)
        c.at(-1)![0] > (m.maxSpeed ?? m.ratedSpeed) * 1.01
      )
    })
  expect(bad.map(({ m }) => m.model)).toEqual([])
})
