import { describe, expect, it } from 'vitest'
import { runner } from './csv-markdown-table'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

describe('csv-markdown-table runner', () => {
  it('converts CSV to an aligned Markdown table by default', () => {
    expect(run('name,role,city\nAda,Dev|Lead,London\nBob,QA')).toEqual({
      output: [
        '| name | role      | city   |',
        '|------|-----------|--------|',
        '| Ada  | Dev\\|Lead | London |',
        '| Bob  | QA        |        |',
      ].join('\n'),
    })
  })

  it('handles quoted fields and auto-detects tab and semicolon delimiters', () => {
    expect(run('id,note\n1,"a, b ""quoted"""').output).toBe(
      ['| id  | note          |', '|-----|---------------|', '| 1   | a, b "quoted" |'].join('\n'),
    )
    expect(run('a\tb\n1\t2').output).toBe(['| a   | b   |', '|-----|-----|', '| 1   | 2   |'].join('\n'))
    expect(run('a;b\r\n1;2\r\n').output).toBe(['| a   | b   |', '|-----|-----|', '| 1   | 2   |'].join('\n'))
  })

  it('converts a Markdown table back to CSV', () => {
    const md = ['| name | note |', '| :--- | ---: |', '| Ada | Dev\\|Lead |', '| Bob | a, "b" |'].join('\n')
    expect(run(md, 'md-to-csv')).toEqual({ output: 'name,note\nAda,Dev|Lead\nBob,"a, ""b"""' })
  })

  it('round-trips', () => {
    const csv = 'id,name\n1,Ada\n2,Grace Hopper'
    expect(run(run(csv).output, 'md-to-csv').output).toBe(csv)
  })

  it('returns nothing for blank input', () => {
    expect(run('  \n ')).toEqual({ output: '' })
    expect(run('', 'md-to-csv')).toEqual({ output: '' })
  })
})
