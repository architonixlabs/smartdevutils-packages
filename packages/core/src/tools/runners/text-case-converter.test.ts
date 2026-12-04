import { describe, expect, it } from 'vitest'
import { convertCase, runner } from './text-case-converter'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

describe('text-case-converter runner', () => {
  it('defaults to uppercase', () => {
    expect(run('hello world').output).toBe('HELLO WORLD')
  })

  it('converts to every mode (website vectors)', () => {
    expect(run('HELLO WORLD', 'lowercase').output).toBe('hello world')
    expect(run('hello world', 'titlecase').output).toBe('Hello World')
    expect(run("don't stop", 'titlecase').output).toBe("Don't Stop")
    expect(run('hello world', 'camelcase').output).toBe('helloWorld')
    expect(run('hello-world_foo', 'camelcase').output).toBe('helloWorldFoo')
    expect(run('hello world', 'pascalcase').output).toBe('HelloWorld')
    expect(run('hello-world_foo', 'pascalcase').output).toBe('HelloWorldFoo')
    expect(run('Hello World', 'snakecase').output).toBe('hello_world')
    expect(run('Hello World', 'kebabcase').output).toBe('hello-world')
  })

  it('splits SCREAMING_SNAKE, acronyms and non-ASCII words', () => {
    expect(run('MY_ENV_VARIABLE', 'camelcase').output).toBe('myEnvVariable')
    expect(run('MY_ENV_VARIABLE', 'pascalcase').output).toBe('MyEnvVariable')
    expect(run('MY_ENV_VARIABLE', 'snakecase').output).toBe('my_env_variable')
    expect(run('MY_ENV_VARIABLE', 'kebabcase').output).toBe('my-env-variable')
    expect(run('XMLHttpRequest', 'snakecase').output).toBe('xml_http_request')
    expect(run('élan vital', 'kebabcase').output).toBe('élan-vital')
    expect(run('élan vital', 'titlecase').output).toBe('Élan Vital')
    expect(run('getUserProfileDataFromDatabase', 'snakecase').output).toBe('get_user_profile_data_from_database')
    expect(run('my-css-class-name', 'pascalcase').output).toBe('MyCssClassName')
  })

  it('converts multi-line input line by line, keeping line endings', () => {
    expect(run('foo bar\r\nBaz Qux', 'snakecase').output).toBe('foo_bar\r\nbaz_qux')
  })

  it('returns nothing for blank input and rejects unknown modes', () => {
    expect(run('   ')).toEqual({ output: '' })
    expect(run('abc', 'spongecase').error).toMatch(/Unknown mode/)
    expect(convertCase('abc', 'other')).toBe('abc')
  })
})
