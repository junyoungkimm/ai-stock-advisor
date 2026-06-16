jest.mock('@upstash/redis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    set: jest.fn().mockResolvedValue('OK'),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(1),
  })),
}))

describe('redis singleton', () => {
  let redis: typeof import('@/lib/redis').default
  let RedisMock: jest.Mock

  beforeAll(() => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://test.upstash.io'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token'

    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      RedisMock = require('@upstash/redis').Redis
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      redis = require('@/lib/redis').default
    })
  })

  it('exports a set method', () => {
    expect(typeof redis.set).toBe('function')
  })

  it('exports a get method', () => {
    expect(typeof redis.get).toBe('function')
  })

  it('exports a del method', () => {
    expect(typeof redis.del).toBe('function')
  })

  it('constructs Redis with correct env var keys', () => {
    expect(RedisMock).toHaveBeenCalledTimes(1)
    expect(RedisMock).toHaveBeenCalledWith({
      url: 'https://test.upstash.io',
      token: 'test-token',
    })
  })
})
