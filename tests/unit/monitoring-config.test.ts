import { expect, it } from 'vitest'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// The operational script is plain Node ESM, intentionally independent of Nuxt.
import { monitoringConfig, renderMonitoring } from '../../scripts/render-monitoring-config.mjs'
import { inspectArchitecture } from '../../scripts/architecture-rules.mjs'

const env = { ALERT_EMAIL_FROM: 'sender@example.invalid', ALERT_EMAIL_TO: 'recipient@example.invalid', ALERT_SMTP_ADDRESS: 'smtp.example.invalid:587', ALERT_SMTP_USERNAME: 'fixture', ALERT_SMTP_PASSWORD: 'fixture-smtp-password' }
it('requires explicit email configuration, enforces TLS, and never embeds a password', () => {
  expect(() => monitoringConfig({})).toThrow('ALERT_EMAIL_FROM')
  expect(() => monitoringConfig({ ...env, ALERT_EMAIL_TO: 'x\nInjected' })).toThrow()
  const config = monitoringConfig(env)
  expect(config.global).toMatchObject({ smtp_require_tls: true, smtp_auth_password_file: '/etc/alertmanager/smtp-password' })
  expect(config.global).not.toHaveProperty('smtp_auth_password')
})
it('removes the previous SMTP credentials and keeps both health probes when email is disabled', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ft-monitoring-'))
  const passwordFile = join(directory, 'smtp-password')
  const configFile = join(directory, 'alertmanager.yaml')
  const healthUrl = 'https://ft.example.invalid/api/health'
  try {
    await renderMonitoring({ ...env, ALERT_EMAIL_ENABLED: '1', ALERT_PUBLIC_HEALTH_URL: healthUrl }, directory)
    expect(await readFile(passwordFile, 'utf8')).toBe(env.ALERT_SMTP_PASSWORD)
    expect((await stat(passwordFile)).mode & 0o777).toBe(0o600)
    expect(await readFile(configFile, 'utf8')).not.toContain(env.ALERT_SMTP_PASSWORD)

    const disabled = { ALERT_EMAIL_ENABLED: '0', ALERT_PUBLIC_HEALTH_URL: healthUrl }
    await renderMonitoring(disabled, directory)
    await expect(stat(passwordFile)).rejects.toMatchObject({ code: 'ENOENT' })
    const config = JSON.parse(await readFile(configFile, 'utf8'))
    expect(config.receivers).toEqual([{ name: config.route.receiver }])
    expect(JSON.stringify(config)).not.toMatch(/smtp_|email_configs/)
    const targets = JSON.parse(await readFile(join(directory, 'external-targets.json'), 'utf8'))
    expect(targets).toEqual([{ targets: [healthUrl, healthUrl + '/monitoring'] }])
    await expect(renderMonitoring({ ...disabled, ALERT_PUBLIC_HEALTH_URL: undefined }, directory)).rejects.toThrow()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('prevents unstructured server console output from returning', () => {
  expect(inspectArchitecture('server/services/example.ts', 'console.error(error)')).toEqual([expect.stringContaining('structured-logging')])
  expect(inspectArchitecture('server/services/example.ts', "logEvent('error', 'operation.failed', {}, error)")).toEqual([])
})
