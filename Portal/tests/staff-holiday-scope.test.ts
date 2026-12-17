import { describe, it, expect } from 'vitest'
import { classCampus, holidayCampuses, staffCampusMap, campusesOfStaff, holidayAppliesToStaff } from '../../supabase/functions/staff-attendance-api/holiday-scope.ts'

const prim = holidayCampuses('Nursery,LKG,UKG,1,2,3,4,5')
const high = holidayCampuses('6,7,8,9,10')
const all = holidayCampuses('ALL')
const tt = [
  { class: 'UKG', teacher_name: 'Madhavi Latha' }, { class: '3', teacher_name: 'Madhavi Latha' },
  { class: '9', teacher_name: 'Naresh Goud' }, { class: '10', teacher_name: 'naresh  goud' },
  { class: '5', teacher_name: 'Divya Reddy' }, { class: '7', teacher_name: 'Divya Reddy' },
]
const map = staffCampusMap(tt)

describe('staff holiday scope (campus rule)', () => {
  it('classes map to campuses', () => {
    expect(['Nursery', 'LKG', 'UKG', '1', '5', 'Class 5'].map(classCampus)).toEqual(Array(6).fill('Primary'))
    expect(['6', '10', 'Class 8'].map(classCampus)).toEqual(['High', 'High', 'High'])
    expect(classCampus('weird')).toBeNull()
  })
  it('Nursery–5 is a Primary holiday, 6–10 a High School holiday, ALL or empty is everyone', () => {
    expect([...prim]).toEqual(['Primary']); expect([...high]).toEqual(['High'])
    expect(all.size).toBe(2); expect(holidayCampuses('').size).toBe(2); expect(holidayCampuses('???').size).toBe(2)
  })
  it('a Nursery–5 holiday gives the day off to primary teachers only', () => {
    expect(holidayAppliesToStaff(prim, campusesOfStaff(map, 'Madhavi Latha'))).toBe(true)
    expect(holidayAppliesToStaff(prim, campusesOfStaff(map, 'Naresh Goud'))).toBe(false)   // High School teacher works
  })
  it('a 6–10 holiday gives the day off to high school teachers only', () => {
    expect(holidayAppliesToStaff(high, campusesOfStaff(map, 'Naresh Goud'))).toBe(true)
    expect(holidayAppliesToStaff(high, campusesOfStaff(map, 'Madhavi Latha'))).toBe(false)
  })
  it('an all-classes holiday is off for everyone', () => {
    for (const n of ['Madhavi Latha', 'Naresh Goud', 'Divya Reddy']) expect(holidayAppliesToStaff(all, campusesOfStaff(map, n))).toBe(true)
  })
  it('a teacher who teaches both campuses works on a one-campus holiday', () => {
    expect(holidayAppliesToStaff(prim, campusesOfStaff(map, 'Divya Reddy'))).toBe(false)
    expect(holidayAppliesToStaff(high, campusesOfStaff(map, 'Divya Reddy'))).toBe(false)
  })
  it('staff not in the timetable follow every staff holiday', () => {
    expect(campusesOfStaff(map, 'Office Clerk')).toBeNull()
    expect(holidayAppliesToStaff(prim, null)).toBe(true)
  })
  it('names match ignoring case and extra spaces', () => { expect([...campusesOfStaff(map, 'NARESH GOUD')!]).toEqual(['High']) })
})
