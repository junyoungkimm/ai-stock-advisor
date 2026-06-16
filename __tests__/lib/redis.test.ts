jest.mock('@upstash/redis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    set: jest.fn().mockResolvedValue('OK'),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(1),
    exists: jest.fn().mockResolvedValue(0),
  })),
}))

import redis from '@/lib/redis'

describe('redis singleton', () => {
  it('exports a set method', () => {
    expect(typeof redis.set).toBe('function')
  })

  it('exports a get method', () => {
    expect(typeof redis.get).toBe('function')
  })

  it('exports a del method', () => {
    expect(typeof redis.del).toBe('function')
  })
})
