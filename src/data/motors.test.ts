import { expect, it } from 'vitest'
import { motors } from './index'

// The gantry loads take the motor mass from the data: there is no input to stand in for a missing one.
it('every motor offered has a mass', () => {
  expect(motors.filter((m) => !(m.mass != null && m.mass > 0)).map((m) => m.model)).toEqual([])
})

// Torque-speed curves read from the data sheet charts: from standstill at the peak torque, never rising, up to the max. speed.
it('torque curves start at the peak torque, fall with speed and end at the max. speed', () => {
  const bad = motors
    .filter((m) => m.torqueCurve && !m.stepper)
    .filter((m) => {
      const c = m.torqueCurve!
      return (
        c[0][0] !== 0 ||
        Math.abs(c[0][1] / m.peakTorque - 1) > 0.01 ||
        c.some(([n, t], i) => i > 0 && (n < c[i - 1][0] || t > c[i - 1][1])) ||
        Math.abs(c.at(-1)![0] / (m.maxSpeed ?? m.ratedSpeed) - 1) > 0.01
      )
    })
  expect(bad.map((m) => m.model)).toEqual([])
})
