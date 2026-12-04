import { describe, expect, it } from 'vitest'
import { runner } from './text-cleaner'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

describe('text-cleaner runner', () => {
  it('collapses extra spaces (website vectors)', () => {
    expect(run('hello   world').output).toBe('hello world')
    expect(run('a\n\n\n\nb').output).toBe('a\nb')
    expect(run('  hello  \n  world  ').output).toBe('hello\nworld')
  })

  it('collapses tabs and whitespace-only lines', () => {
    expect(run('Name:\t\tAda   Lovelace\n   \n\t\nCity:  London  ', 'clean').output).toBe('Name: Ada Lovelace\nCity: London')
  })

  it('returns nothing for blank input', () => {
    expect(run(' \t ')).toEqual({ output: '' })
  })
})
