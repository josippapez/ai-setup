import type { ElementTable } from 'claude-code'

import type { Mark, Visual } from '../types'
import { MAX_ACROSS, drawDiagram, levelsOf } from './diagram'

const MARKS: Mark[] = ['new', 'changed', 'removed', 'problem']
const MARK_COLOR: Record<Mark, string> = { new: 'green', changed: 'yellow', removed: 'gray', problem: 'red' }

export const VISUAL_SCHEMA = {
  type: 'object',
  required: ['kind'],
  description:
    'What the section shows instead of telling. flow: steps in order. diagram: boxes and arrows, for what talks to what, branches and states. ' +
    'before-after: what changed for someone. table: the same fields of several things.',
  properties: {
    kind: { enum: ['flow', 'diagram', 'before-after', 'table'] },
    steps: {
      type: 'array',
      description: 'flow: two to six steps.',
      items: {
        type: 'object',
        required: ['label'],
        properties: {
          label: { type: 'string', description: 'Plain text, a few words.' },
          note: { type: 'string', description: 'Plain text, one short sentence.' },
          mark: { enum: MARKS, description: 'Only on the steps the change is about.' },
        },
      },
    },
    nodes: {
      type: 'array',
      description: `diagram: two to eight boxes, at most ${MAX_ACROSS} side by side.`,
      items: {
        type: 'object',
        required: ['id', 'label'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string', description: 'Plain text, one to four words.' },
          mark: { enum: MARKS, description: 'Only on the boxes the change is about.' },
        },
      },
    },
    edges: {
      type: 'array',
      description: 'diagram: the arrows, of one state (how it works now). One that goes back to an earlier box is listed under the drawing.',
      items: {
        type: 'object',
        required: ['from', 'to'],
        properties: {
          from: { type: 'string', description: 'A node id.' },
          to: { type: 'string', description: 'A node id.' },
          label: { type: 'string', description: 'One to three words: the condition or what is sent.' },
        },
      },
    },
    before: { type: 'array', items: { type: 'string' }, description: 'before-after: one to four one-line points, markdown.' },
    after: { type: 'array', items: { type: 'string' }, description: 'before-after: the same points after the change.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'table: two or three headers.' },
    rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'table: two to six rows, a few words a cell, markdown.' },
  },
}

// The model writes the visual, so check what the drawing relies on.
export function visualProblems(v: Visual): string[] {
  const between = (list: unknown, least: number, most: number) => Array.isArray(list) && list.length >= least && list.length <= most
  const badMark = (list: { mark?: Mark }[]) => list.some(one => one.mark !== undefined && !MARKS.includes(one.mark))

  if (v.kind === 'flow') {
    if (!between(v.steps, 2, 6)) return ['a flow needs two to six steps']
    if (v.steps.some(one => !one.label)) return ['a flow step needs a label']
    return badMark(v.steps) ? [`mark is one of ${MARKS.join(', ')}`] : []
  }
  if (v.kind === 'before-after') return between(v.before, 1, 4) && between(v.after, 1, 4) ? [] : ['a before-after needs one to four points in before and in after']
  if (v.kind === 'table') {
    if (!between(v.columns, 2, 3) || !between(v.rows, 1, 6)) return ['a table needs two or three columns and one to six rows']
    return v.rows.every(row => Array.isArray(row) && row.length === v.columns.length) ? [] : ['every table row needs one cell per column']
  }
  if (v.kind === 'diagram') {
    if (!between(v.nodes, 2, 8) || !between(v.edges, 1, 12)) return ['a diagram needs two to eight nodes and one to twelve edges']
    const ids = new Set(v.nodes.map(node => node.id))
    if (ids.size < v.nodes.length || v.nodes.some(node => !node.id || !node.label)) return ['a diagram node needs an id of its own and a label']
    const loose = v.edges.find(edge => !ids.has(edge.from) || !ids.has(edge.to))
    if (loose) return [`no node for the edge ${loose.from} → ${loose.to}`]
    if (badMark(v.nodes)) return [`mark is one of ${MARKS.join(', ')}`]
    const across = new Map<number, number>()
    for (const at of levelsOf(v).level.values()) across.set(at, (across.get(at) ?? 0) + 1)
    return Math.max(...across.values()) > MAX_ACROSS ? [`at most ${MAX_ACROSS} boxes fit side by side: group some, or use a table`] : []
  }

  return ['kind is flow, diagram, before-after or table']
}

const bullets = (points: string[]) => points.map(point => `- ${point}`).join('\n')
const cells = (row: string[]) => `| ${row.map(cell => cell.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`

export function drawVisual(ui: ElementTable, v: Visual, columns: number) {
  const { Box, Markdown, Text } = ui

  if (v.kind === 'flow') {
    return (
      <Box flexDirection="column">
        {v.steps.flatMap((one, i) => [
          i > 0 && <Text dimColor>{'  ↓'}</Text>,
          <Box flexDirection="column" borderStyle="round" borderColor={one.mark ? MARK_COLOR[one.mark] : 'gray'} paddingX={1}>
            <Text bold color={one.mark && MARK_COLOR[one.mark]} wrap="wrap">
              {`${i + 1}. ${one.label}${one.mark ? ` (${one.mark})` : ''}`}
            </Text>
            {one.note && <Text wrap="wrap">{one.note}</Text>}
          </Box>,
        ])}
      </Box>
    )
  }
  if (v.kind === 'before-after') {
    const side = (title: string, color: string, points: string[]) => (
      <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
        <Text bold color={color}>
          {title}
        </Text>
        <Markdown text={bullets(points)} />
      </Box>
    )
    return (
      <Box flexDirection="column">
        {side('Before', 'red', v.before)}
        {side('After', 'green', v.after)}
      </Box>
    )
  }
  if (v.kind === 'table' && v.columns.length > 2 && columns < 60) {
    // Wings gives a column at least 150 points, so a third one ends outside its sidebar.
    return (
      <Box flexDirection="column">
        {v.rows.map(([name, ...rest]) => (
          <Box flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1}>
            <Markdown text={`${name!.includes('**') ? name : `**${name}**`}\n\n${bullets(rest.map((cell, i) => `${v.columns[i + 1]}: ${cell}`))}`} />
          </Box>
        ))}
      </Box>
    )
  }
  if (v.kind === 'table') return <Markdown text={[cells(v.columns), cells(v.columns.map(() => '---')), ...v.rows.map(cells)].join('\n')} />

  const { text, notes } = drawDiagram(v, columns)

  // A fence, since Wings scrolls one sideways and wraps the lines of a Code.
  return <Markdown text={['```text', text, '```', ...(notes.length > 0 ? ['', 'Also:', '', bullets(notes)] : [])].join('\n')} />
}
