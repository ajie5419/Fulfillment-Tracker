import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { allowsInsecureHttp, productionConfigErrors } from '../../shared/production-config.mjs'
import { healthy, validateDeployment } from '../../scripts/production.mjs'

const env = {
  FT_DEPLOYMENT_MODE: 'production', DATABASE_URL: 'mysql://app:synthetic@db:3306/fulfillment',
  NUXT_DEV_TOOLS: '0', NUXT_ISOLATED_DEMO: '0', NUXT_SANDBOX: '0', NUXT_QMS_SYNC_ENABLED: '1',
  NUXT_QMS_CLIENT_ID: 'fulfillment', NUXT_QMS_CLIENT_SECRET: 'synthetic-credential-for-tests-only',
  NUXT_QMS_API_BASE: 'http://qms-backend:3000', NUXT_QMS_AUTHORIZE_URL: 'https://qms.example.invalid/#/identity/authorize',
  NUXT_QMS_CALLBACK_URL: 'https://ft.example.invalid/auth/callback', NUXT_ADMIN_USER_IDS: 'admin-1', NUXT_UPLOAD_DIR: '/app/data/uploads',
  GRAFANA_ADMIN_PASSWORD: 'synthetic-admin-password', ALERT_EMAIL_FROM: 'sender@example.invalid', ALERT_EMAIL_TO: 'recipient@example.invalid',
  ALERT_SMTP_ADDRESS: 'smtp.example.invalid:587', ALERT_SMTP_USERNAME: 'fixture', ALERT_SMTP_PASSWORD: 'synthetic-mail-password',
  ALERT_PUBLIC_HEALTH_URL: 'https://ft.example.invalid/api/health',
}
describe('first production deployment policy', () => {
  it('preserves the QMS authorization route when parsing the production template', () => {
    const template = readFileSync(new URL('../../deploy/production.env.example', import.meta.url), 'utf8')
    expect(parseEnv(template).NUXT_QMS_AUTHORIZE_URL).toContain('/#/identity/authorize')
  })
  it('accepts isolated production credentials and HTTPS identity callbacks', () => {
    expect(productionConfigErrors(env)).toEqual([])
    expect(() => validateDeployment(env)).not.toThrow()
  })
  it.each([undefined, '1'])('requires usable SMTP credentials with email switch %s', ALERT_EMAIL_ENABLED => {
    expect(() => validateDeployment({ ...env, ALERT_EMAIL_ENABLED })).not.toThrow()
    for (const password of [undefined, 'CHANGE_ME']) {
      expect(() => validateDeployment({ ...env, ALERT_EMAIL_ENABLED, ALERT_SMTP_PASSWORD: password })).toThrow()
    }
    expect(() => validateDeployment({ ...env, ALERT_EMAIL_ENABLED, ALERT_SMTP_USERNAME: 'CHANGE_ME' })).toThrow()
  })
  it('allows a deployment without mail settings only when email is explicitly disabled', () => {
    const noMail = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('ALERT_EMAIL_') && !key.startsWith('ALERT_SMTP_')))
    expect(() => validateDeployment(noMail)).toThrow()
    const disabled = { ...noMail, ALERT_EMAIL_ENABLED: '0' }
    expect(() => validateDeployment(disabled)).not.toThrow()
    expect(() => validateDeployment({ ...disabled, ALERT_SMTP_PASSWORD: 'CHANGE_ME' })).not.toThrow()
    expect(() => validateDeployment({ ...disabled, ALERT_PUBLIC_HEALTH_URL: undefined })).toThrow('ALERT_PUBLIC_HEALTH_URL')
    expect(() => validateDeployment({ ...disabled, GRAFANA_ADMIN_PASSWORD: '' })).toThrow('GRAFANA_ADMIN_PASSWORD')
  })
  it('rejects an unrecognized email switch even with complete SMTP settings', () => {
    expect(() => validateDeployment({ ...env, ALERT_EMAIL_ENABLED: 'typo' })).toThrow()
  })
  it.each(['NUXT_DEV_TOOLS', 'NUXT_ISOLATED_DEMO', 'NUXT_SANDBOX'])('rejects enabled or omitted %s', key => {
    expect(productionConfigErrors({ ...env, [key]: '1' })).toContain(key)
    expect(productionConfigErrors({ ...env, [key]: undefined })).toContain(key)
  })
  it.each(['mysql://root:password@db/fulfillment', 'mysql://app:password@db/fulfillment_demo', 'mysql://app@db/fulfillment', 'mysql://app:password@db/fulfillment_test'])('rejects unsafe database identity %s', DATABASE_URL => {
    expect(productionConfigErrors({ ...env, DATABASE_URL })).toContain('DATABASE_URL')
  })
  it('rejects missing admins, disabled sync and placeholder secrets without leaking values', () => {
    const errors = productionConfigErrors({ ...env, NUXT_ADMIN_USER_IDS: '', NUXT_QMS_SYNC_ENABLED: '0', NUXT_QMS_CLIENT_SECRET: 'CHANGE_ME' })
    expect(errors).toEqual(expect.arrayContaining(['NUXT_ADMIN_USER_IDS', 'NUXT_QMS_SYNC_ENABLED', 'NUXT_QMS_CLIENT_SECRET']))
    expect(errors.join(' ')).not.toContain('CHANGE_ME')
  })
  it('rejects monitoring for another application origin', () => {
    expect(() => validateDeployment({ ...env, ALERT_PUBLIC_HEALTH_URL: 'https://other.invalid/api/health' })).toThrow('ALERT_PUBLIC_HEALTH_URL')
  })
  it('rejects an ephemeral upload path outside the mounted volume', () => {
    expect(productionConfigErrors({ ...env, NUXT_UPLOAD_DIR: '/tmp/uploads' })).toContain('NUXT_UPLOAD_DIR')
  })
  it('does not mistake HTTP 200 HTML or a failed envelope for readiness', async () => {
    expect(await healthy('https://fixture.invalid', async () => new Response('<html>Error</html>'))).toBe(false)
    expect(await healthy('https://fixture.invalid', async () => Response.json({ code: 'FAILED', data: { ok: true } }))).toBe(false)
    expect(await healthy('https://fixture.invalid', async () => Response.json({ code: 0, data: { ok: true } }))).toBe(true)
  })
  it('allows HTTP IP+port identity URLs only when FT_ALLOW_INSECURE_HTTP is explicitly enabled', () => {
    const httpEnv = {
      ...env,
      NUXT_QMS_AUTHORIZE_URL: 'http://8.141.123.254/#/identity/authorize',
      NUXT_QMS_CALLBACK_URL: 'http://8.141.123.254:3100/auth/callback',
    }
    expect(allowsInsecureHttp(httpEnv)).toBe(false)
    expect(productionConfigErrors(httpEnv)).toEqual(expect.arrayContaining(['NUXT_QMS_AUTHORIZE_URL', 'NUXT_QMS_CALLBACK_URL']))

    const allowed = { ...httpEnv, FT_ALLOW_INSECURE_HTTP: '1' }
    expect(allowsInsecureHttp(allowed)).toBe(true)
    expect(productionConfigErrors(allowed)).toEqual([])
    expect(productionConfigErrors({ ...allowed, NUXT_QMS_CALLBACK_URL: 'http://127.0.0.1:3100/auth/callback' })).toContain('NUXT_QMS_CALLBACK_URL')
    expect(productionConfigErrors({ ...allowed, NUXT_QMS_CALLBACK_URL: 'http://8.141.123.254:3100/wrong' })).toContain('NUXT_QMS_CALLBACK_URL')
  })
  it('provides an ECS lite compose file without local build and with memory cap', () => {
    const lite = readFileSync(new URL('../../docker-compose.ecs-lite.yml', import.meta.url), 'utf8')
    expect(lite).not.toContain('build:')
    expect(lite).toContain('mem_limit: 512m')
    expect(lite).toContain('FT_ALLOW_INSECURE_HTTP')
  })
  it('enforces the same FT_ALLOW_INSECURE_HTTP rule inside the Nitro startup plugin', async () => {
    const saved = { ...process.env }
    vi.stubGlobal('defineNitroPlugin', (fn: () => void) => fn)
    vi.stubGlobal('useRuntimeConfig', () => ({
      devTools: false,
      isolatedDemo: false,
      adminUserIds: 'admin-1',
      uploadDir: '/app/data/uploads',
      qms: {
        apiBase: 'http://qms-backend:3000',
        authorizeUrl: 'http://8.141.123.254/#/identity/authorize',
        clientId: 'fulfillment',
        clientSecret: 'synthetic-credential-for-tests-only',
        callbackUrl: 'http://8.141.123.254:3100/auth/callback',
        syncEnabled: true,
      },
    }))
    try {
      const { assertValidStartupConfig } = await import('../../server/plugins/check-config')
      Object.assign(process.env, {
        FT_DEPLOYMENT_MODE: 'production',
        FT_ALLOW_INSECURE_HTTP: '0',
        DATABASE_URL: 'mysql://app:synthetic@db:3306/fulfillment',
        NUXT_SANDBOX: '0',
      })
      expect(() => assertValidStartupConfig()).toThrow('NUXT_QMS_CALLBACK_URL')

      process.env.FT_ALLOW_INSECURE_HTTP = '1'
      expect(() => assertValidStartupConfig()).not.toThrow()
    } finally {
      for (const k of Object.keys(process.env)) {
        if (!(k in saved)) delete process.env[k]
      }
      Object.assign(process.env, saved)
      vi.unstubAllGlobals()
    }
  })
})
