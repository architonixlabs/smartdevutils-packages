import { describe, expect, it } from 'vitest'
import { loadYaml } from '../../yaml'
import { runner, splitShellCommands } from './docker-run-to-compose'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const run = (input: string, mode?: string) =>
  runner.run(input, { mode }) as { output: string; error?: string; meta?: Record<string, unknown> }
const compose = (cmd: string): Any => {
  const r = run(cmd)
  expect(r.error).toBeUndefined()
  return loadYaml(r.output)
}
const only = (cmd: string): Any => Object.values(compose(cmd).services)[0]

// The website's registry examples.
const EXAMPLE_RUN =
  'docker run -d --name web --restart unless-stopped \\\n  -p 8080:80 -v web-data:/usr/share/nginx/html:ro \\\n  -e TZ=Europe/Berlin --network frontend \\\n  nginx:1.27-alpine'
const EXAMPLE_MULTI =
  'docker run -d --name db -e POSTGRES_PASSWORD=example -v pgdata:/var/lib/postgresql/data --network backend --health-cmd "pg_isready -U postgres" --health-interval 10s --health-retries 5 postgres:16\n' +
  'docker run -d --name api -p 3000:3000 --env-file .env --network backend --memory 512m --cpus 1.5 ghcr.io/acme/api:2.4 node server.js --port 3000'
const EXAMPLE_COMPOSE =
  'services:\n  cache:\n    image: redis:7-alpine\n    restart: always\n    ports:\n      - "6379:6379"\n    volumes:\n      - redis-data:/data\n    command: ["redis-server", "--appendonly", "yes"]\n    healthcheck:\n      test: ["CMD", "redis-cli", "ping"]\n      interval: 5s\n      retries: 3\nvolumes:\n  redis-data: {}\n'

describe('splitShellCommands', () => {
  it('joins bash, PowerShell and cmd continuations and handles quotes', () => {
    expect(splitShellCommands('docker run \\\r\n  -d `\r\n nginx ^\n echo')).toEqual([['docker', 'run', '-d', 'nginx', 'echo']])
    expect(splitShellCommands(`a "b c" 'd "e"' f\\ g "h\\"i" '' # comment\nnext`)).toEqual([['a', 'b c', 'd "e"', 'f g', 'h"i', ''], ['next']])
  })
})

describe('docker-run-to-compose runner: run-to-compose', () => {
  it('converts the registry example to exact YAML', () => {
    expect(runner.spec.defaultMode).toBe('run-to-compose')
    const r = run(EXAMPLE_RUN)
    expect(r.output).toBe(
      [
        'services:',
        '  web:',
        '    image: nginx:1.27-alpine',
        '    container_name: web',
        '    restart: unless-stopped',
        '    ports:',
        '      - "8080:80"',
        '    environment:',
        '      - TZ=Europe/Berlin',
        '    volumes:',
        '      - web-data:/usr/share/nginx/html:ro',
        '    networks:',
        '      - frontend',
        'volumes:',
        '  web-data: {}',
        'networks:',
        '  frontend:',
        '    external: true',
        '# Notes:',
        '#   - docker run needs its networks to exist already, so they are declared "external: true". Remove that line to let Compose create them.',
        '',
      ].join('\n'),
    )
    expect(r.meta).toMatchObject({ services: 1, warnings: [] })
  })

  it('converts several commands into several services', () => {
    const doc = compose(EXAMPLE_MULTI)
    expect(Object.keys(doc.services)).toEqual(['db', 'api'])
    expect(doc.services.db.healthcheck).toEqual({ test: ['CMD-SHELL', 'pg_isready -U postgres'], interval: '10s', retries: 5 })
    expect(doc.services.api.deploy).toEqual({ resources: { limits: { memory: '512m', cpus: '1.5' } } })
    expect(doc.services.api.command).toEqual(['node', 'server.js', '--port', '3000'])
    expect(doc.volumes).toEqual({ pgdata: {} })
  })

  it('handles --flag=value, combined short flags and built-in networks', () => {
    expect(only('docker run -itd --name=app --hostname web1 -w /srv -u 1000:1000 -h box -p8080:80 -e=A=1 alpine sh')).toMatchObject({
      stdin_open: true, tty: true, container_name: 'app', hostname: 'box', working_dir: '/srv', user: '1000:1000',
      ports: ['8080:80'], environment: ['A=1'], command: ['sh'],
    })
    const doc = compose('docker run --network host nginx')
    expect(doc.services.nginx.network_mode).toBe('host')
    expect(doc.networks).toBeUndefined()
  })

  it('notes --rm and --gpus, and lists unknown flags as warnings', () => {
    const r = run('docker run --rm -d --gpus all pytorch/pytorch:latest')
    expect(r.output).toMatch(/--rm is ignored/)
    expect((loadYaml(r.output) as Any).services.pytorch.deploy.resources.reservations.devices).toEqual([
      { driver: 'nvidia', count: 'all', capabilities: ['gpu'] },
    ])
    const w = run('docker run --frobnicate=1 --wibble value -Z --cidfile /tmp/cid nginx:alpine echo hi')
    expect((w.meta?.warnings as string[]).join('\n')).toMatch(/--wibble \(assumed to take the value "value"\)/)
    expect(w.output).toContain('# Warnings (not converted):')
  })

  it('derives and de-duplicates service names, and escapes literal dollars', () => {
    const doc = compose('docker run registry.example.com:5000/team/My_App:1.2\ndocker run team/my_app@sha256:abc\nsudo podman run nginx')
    expect(Object.keys(doc.services)).toEqual(['my_app', 'my_app-2', 'nginx'])
    expect(only(`docker run -e 'PS1=$ ' -e "GREETING=héllo 🌍" alpine`).environment).toEqual(['PS1=$$ ', 'GREETING=héllo 🌍'])
  })

  it('reports errors with the website wording', () => {
    expect(run('  ')).toEqual({ output: '', error: 'Paste a docker run command.' })
    expect(run('docker run -d --name x').error).toBe('A docker run command has no image. Expected: docker run [options] IMAGE [command]')
    expect(run('ls -la').error).toBe('No docker run command found. The input should start with "docker run".')
  })
})

describe('docker-run-to-compose runner: compose-to-run', () => {
  it('converts the registry example', () => {
    expect(run(EXAMPLE_COMPOSE, 'compose-to-run').output).toBe(
      [
        'docker run -d \\',
        '  --name cache \\',
        '  --restart always \\',
        '  -p 6379:6379 \\',
        '  -v redis-data:/data \\',
        "  --health-cmd 'redis-cli ping' \\",
        '  --health-interval 5s \\',
        '  --health-retries 3 \\',
        '  redis:7-alpine redis-server --appendonly yes',
        '',
      ].join('\n'),
    )
  })

  it('creates networks, quotes values and warns about unconverted keys', () => {
    const o = run(
      'services:\n  app:\n    image: acme/app\n    environment:\n      MSG: "it\'s here"\n    networks:\n      back:\n        aliases: [app-alias]\n    depends_on: [db]\nnetworks:\n  back: {}\n',
      'compose-to-run',
    ).output
    expect(o.startsWith('docker network create back\n\ndocker run -d \\\n  --name app')).toBe(true)
    expect(o).toContain(`-e 'MSG=it'\\''s here'`)
    expect(o).toContain('--network back \\\n  --network-alias app-alias')
    expect(o).toContain('#   - services.app.depends_on')
  })

  it('skips build-only services and rejects non-compose input', () => {
    expect(run('services:\n  a:\n    build: .\n  b:\n    image: nginx\n', 'compose-to-run').output).toContain('docker run -d \\\n  --name b \\\n  nginx')
    expect(run('foo: bar', 'compose-to-run').error).toBe('This is not a Compose file: the top-level "services:" map is missing.')
    expect(run('a: [', 'compose-to-run').error).toMatch(/^Invalid YAML: /)
    expect(run('', 'compose-to-run').error).toBe('Paste a Compose file.')
    expect(run('services:\n  a:\n    build: .\n', 'compose-to-run').error).toMatch(/^No service could be converted\.\nservices\.a: no image/)
  })

  it('round-trips run -> compose -> run -> compose', () => {
    const first = run(EXAMPLE_MULTI).output
    const back = run(first, 'compose-to-run')
    expect(back.meta?.warnings).toEqual([])
    expect(loadYaml(run(back.output).output)).toEqual(loadYaml(first))
  })
})
