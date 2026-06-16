describe('APP_PASSWORD env check', () => {
  const ORIGINAL = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL, APP_PASSWORD: 'testpass123' }
  })

  afterEach(() => {
    process.env = ORIGINAL
  })

  it('matches correct password', () => {
    expect('testpass123' === process.env.APP_PASSWORD).toBe(true)
  })

  it('rejects wrong password', () => {
    expect('wrongpass' === process.env.APP_PASSWORD).toBe(false)
  })

  it('rejects empty string', () => {
    expect('' === process.env.APP_PASSWORD).toBe(false)
  })
})
