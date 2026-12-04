import { describe, expect, it } from 'vitest'
import { minifySql, runner, toLeadingCommas } from './sql-formatter'

type R = { output: string; error?: string; meta?: Record<string, unknown> }
const run = (input: string, mode?: string, options?: Record<string, unknown>) => runner.run(input, { mode, options }) as R

const Q = 'select id, name from users where id = 1'

describe('sql-formatter runner', () => {
  it('formats with upper-case keywords by default', () => {
    expect(run(Q)).toEqual({ output: 'SELECT\n  id,\n  name\nFROM\n  users\nWHERE\n  id = 1' })
  })

  it('honours keywordCase and commaPosition', () => {
    expect(run(Q, 'format', { keywordCase: 'lower' }).output).toBe('select\n  id,\n  name\nfrom\n  users\nwhere\n  id = 1')
    expect(run(Q, 'format', { keywordCase: 'preserve', commaPosition: 'before' }).output).toBe(
      'select\n  id\n  , name\nfrom\n  users\nwhere\n  id = 1',
    )
  })

  it('uses the dialect: PostgreSQL keeps ON CONFLICT ... DO UPDATE together', () => {
    const upsert = 'INSERT INTO "t" ("id", "plan") VALUES (1, \'pro\') ON CONFLICT ("id") DO UPDATE SET "plan" = EXCLUDED."plan";'
    expect(run(upsert, 'format', { dialect: 'postgresql' }).output).toBe(
      'INSERT INTO\n  "t" ("id", "plan")\nVALUES\n  (1, \'pro\')\nON CONFLICT ("id") DO UPDATE\nSET\n  "plan" = EXCLUDED."plan";',
    )
    expect(run('SELECT TOP 5 [Name] FROM [dbo].[Users]', 'format', { dialect: 'tsql' }).output).toBe(
      'SELECT\n  TOP 5 [Name]\nFROM\n  [dbo].[Users]',
    )
  })

  it('falls back to standard SQL for an unknown dialect', () => {
    expect(run(Q, 'format', { dialect: 'cobol' }).output).toBe(run(Q).output)
  })

  it('reports parse errors with a short message', () => {
    expect(run('select from where (')).toEqual({
      output: '',
      error: 'SQL Formatting failed: Parse error at token: «EOF» at line 1 column 20',
    })
  })

  it('minifies: drops comments, keeps strings and quoted identifiers', () => {
    expect(run('SELECT   id,   name\nFROM   users', 'minify').output).toBe('SELECT id, name FROM users')
    expect(run('SELECT a -- the a col\nFROM t\nWHERE x = 1', 'minify').output).toBe('SELECT a FROM t WHERE x = 1')
    expect(run('SELECT /* c */ a\n FROM t', 'minify').output).toBe('SELECT a FROM t')
    expect(run('SELECT "my   col", [a  b] FROM t WHERE n = \'x  y\'', 'minify').output).toBe(
      'SELECT "my   col", [a  b] FROM t WHERE n = \'x  y\'',
    )
  })

  it('returns nothing for blank input', () => {
    expect(run('  \n ')).toEqual({ output: '' })
    expect(run('', 'minify')).toEqual({ output: '' })
  })

  it('exports the helpers', () => {
    expect(minifySql("SELECT * FROM t WHERE name = 'hello   world'")).toBe("SELECT * FROM t WHERE name = 'hello   world'")
    expect(toLeadingCommas('SELECT\n  a,\n  b\nFROM t')).toBe('SELECT\n  a\n  , b\nFROM t')
  })
})
