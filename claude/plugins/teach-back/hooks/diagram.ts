import type { Diagram } from '../types'

// Draws boxes and arrows as text, since Wings shows only the description of an Svg. The model gives nodes and edges and
// the layout is done here, so the lines always meet.

export const MAX_ACROSS = 3
const GAP = 3
const MAX_BOX_TEXT = 24

const UP = 1
const DOWN = 2
const LEFT = 4
const RIGHT = 8
const LINES: Record<number, string> = {
  [UP]: '│', [DOWN]: '│', [UP | DOWN]: '│', [LEFT]: '─', [RIGHT]: '─', [LEFT | RIGHT]: '─',
  [DOWN | RIGHT]: '┌', [DOWN | LEFT]: '┐', [UP | RIGHT]: '└', [UP | LEFT]: '┘',
  [UP | DOWN | RIGHT]: '├', [UP | DOWN | LEFT]: '┤', [DOWN | LEFT | RIGHT]: '┬', [UP | LEFT | RIGHT]: '┴',
  [UP | DOWN | LEFT | RIGHT]: '┼',
}

/** A box, or with no node the spot where an edge passes a level it doesn't stop at. */
type Item = { node?: Diagram['nodes'][number]; lines: string[]; width: number; left: number; center: number }
type Segment = { from: Item; to: Item; edge: Diagram['edges'][number]; isFirst: boolean; isLast: boolean }

export function wrapLabel(label: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of label.split(/\s+/).filter(Boolean)) {
    let rest = word
    if (line && line.length + 1 + rest.length <= width) {
      line += ` ${rest}`
      continue
    }
    if (line) lines.push(line)
    while (rest.length > width) {
      lines.push(rest.slice(0, width))
      rest = rest.slice(width)
    }
    line = rest
  }
  if (line) lines.push(line)

  return lines.length > 0 ? lines : ['']
}

/** Which edges go back up, and the level each node is on: one under the lowest node that points to it. */
export function levelsOf({ nodes, edges }: Diagram) {
  const back = new Set<number>()
  const seen = new Map<string, 'open' | 'done'>()
  const order: string[] = []
  const visit = (id: string) => {
    seen.set(id, 'open')
    edges.forEach((edge, i) => {
      if (edge.from !== id) return
      if (seen.get(edge.to) === 'open') back.add(i)
      else if (!seen.has(edge.to)) visit(edge.to)
    })
    seen.set(id, 'done')
    order.unshift(id)
  }
  // What nothing points to starts the diagram, then the rest in the order given.
  const starts = nodes.filter(node => !edges.some(edge => edge.to === node.id && edge.from !== node.id))
  for (const node of [...starts, ...nodes]) if (!seen.has(node.id)) visit(node.id)

  const level = new Map(nodes.map(node => [node.id, 0]))
  for (const id of order) {
    edges.forEach((edge, i) => {
      if (edge.from === id && !back.has(i)) level.set(edge.to, Math.max(level.get(edge.to) ?? 0, (level.get(id) ?? 0) + 1))
    })
  }

  return { back, level }
}

/** The drawing, and the edges it could not say in full: the ones that go back, and labels with no room. */
export function drawDiagram(diagram: Diagram, columns: number): { text: string; notes: string[] } {
  const { back, level } = levelsOf(diagram)
  const named = new Map(diagram.nodes.map(node => [node.id, node.label]))
  const say = (edge: Diagram['edges'][number]) => `${named.get(edge.from)} → ${named.get(edge.to)}${edge.label ? `: ${edge.label}` : ''}`
  const notes = diagram.edges.filter((_, i) => back.has(i)).map(say)

  const levels: Item[][] = Array.from({ length: Math.max(...level.values()) + 1 }, () => [])
  const itemOf = new Map<string, Item>()
  for (const node of diagram.nodes) {
    const item: Item = { node, lines: [], width: 0, left: 0, center: 0 }
    itemOf.set(node.id, item)
    levels[level.get(node.id)!]!.push(item)
  }
  const segments: Segment[][] = levels.map(() => [])
  diagram.edges.forEach((edge, i) => {
    if (back.has(i)) return
    const first = level.get(edge.from)!
    const last = level.get(edge.to)!
    let from = itemOf.get(edge.from)!
    for (let at = first; at < last; at++) {
      let to = itemOf.get(edge.to)!
      if (at + 1 < last) {
        to = { lines: [], width: 1, left: 0, center: 0 }
        levels[at + 1]!.push(to)
      }
      segments[at]!.push({ from, to, edge, isFirst: at === first, isLast: at + 1 === last })
      from = to
    }
  })

  const totalOf = (items: Item[]) => items.reduce((sum, item) => sum + item.width, 0) + GAP * (items.length - 1)
  for (const items of levels) {
    const boxes = items.filter(item => item.node)
    const room = Math.floor((columns - GAP * (items.length - 1) - (items.length - boxes.length)) / boxes.length) - 4
    for (const item of boxes) {
      const { label, mark } = item.node!
      item.lines = wrapLabel(mark ? `${label} (${mark})` : label, Math.max(8, Math.min(MAX_BOX_TEXT, room)))
      const inner = Math.max(...item.lines.map(line => line.length))
      // Odd, so a box has a middle column and boxes under each other line up on it.
      item.width = inner + 4 + (inner % 2 ? 0 : 1)
    }
  }
  const width = Math.max(columns, ...levels.map(totalOf))

  levels.forEach((items, at) => {
    const wanted = new Map(
      items.map(item => {
        const above = at > 0 ? segments[at - 1]!.filter(one => one.to === item).map(one => one.from.center) : []
        return [item, above.length > 0 ? above.reduce((sum, x) => sum + x, 0) / above.length : Math.floor(width / 2)]
      }),
    )
    items.sort((a, b) => wanted.get(a)! - wanted.get(b)!)
    // Each item as near as it fits to the middle of what points at it: ones that would overlap share the average place.
    const total = totalOf(items)
    const groups: { items: Item[]; sum: number }[] = []
    let offset = 0
    const offsets = new Map<Item, number>()
    for (const item of items) {
      offsets.set(item, offset)
      let group = { items: [item], sum: wanted.get(item)! - Math.floor(item.width / 2) - offset }
      offset += item.width + GAP
      for (let last = groups.at(-1); last && last.sum / last.items.length > group.sum / group.items.length; last = groups.at(-1)) {
        groups.pop()
        group = { items: [...last.items, ...group.items], sum: last.sum + group.sum }
      }
      groups.push(group)
    }
    for (const group of groups) {
      const shift = Math.max(0, Math.min(width - total, Math.round(group.sum / group.items.length)))
      for (const item of group.items) {
        item.left = shift + offsets.get(item)!
        item.center = item.left + Math.floor(item.width / 2)
      }
    }
  })

  // The edges whose label is on the drawing.
  const said = new Set<Diagram['edges'][number]>()
  const rows: string[][] = []
  const blank = () => Array.from({ length: width }, () => ' ')
  const write = (row: string[], left: number, text: string) => [...text].forEach((char, i) => (row[left + i] = char))

  levels.forEach((items, at) => {
    const height = Math.max(...items.map(item => item.lines.length)) + 2
    const drawn = Array.from({ length: height }, blank)
    const leaving = (item: Item) => segments[at]!.some(one => one.from === item)
    for (const item of items) {
      if (!item.node) {
        for (const row of drawn) row[item.center] = '│'
        continue
      }
      const bar = '─'.repeat(item.width - 2)
      write(drawn[0]!, item.left, `┌${bar}┐`)
      item.lines.forEach((line, i) => {
        const before = Math.floor((item.width - 2 - line.length) / 2)
        write(drawn[i + 1]!, item.left, `│${' '.repeat(before)}${line}${' '.repeat(item.width - 2 - line.length - before)}│`)
      })
      const foot = item.lines.length + 1
      write(drawn[foot]!, item.left, `└${bar}┘`)
      if (leaving(item)) {
        drawn[foot]![item.center] = '┬'
        for (let y = foot + 1; y < height; y++) drawn[y]![item.center] = '│'
      }
    }
    rows.push(...drawn)
    if (segments[at]!.length > 0) rows.push(...between(segments[at]!, width, write, said))
  })

  notes.push(...diagram.edges.filter((edge, i) => edge.label && !back.has(i) && !said.has(edge)).map(say))

  // Flush left, so a narrow pane cuts as little as it can.
  const margin = Math.min(...rows.map(row => row.findIndex(char => char !== ' ')).filter(at => at >= 0))

  return { text: rows.map(row => row.slice(margin).join('').trimEnd()).join('\n'), notes }
}

/** `list` with every entry that `isBefore` another ahead of it, as far as they don't ask for a circle. */
function inOrder<T>(list: T[], isBefore: (first: T, then: T) => boolean): T[] {
  const left = [...list]
  const sorted: T[] = []
  while (left.length > 0) {
    const free = left.findIndex(one => !left.some(other => other !== one && isBefore(other, one)))
    sorted.push(...left.splice(Math.max(0, free), 1))
  }

  return sorted
}

/** The rows of lines from one level to the next: labels at the start, a row for each line that turns, labels at the end. */
function between(segments: Segment[], width: number, write: (row: string[], left: number, text: string) => void, said: Set<Diagram['edges'][number]>) {
  const sources = [...new Set(segments.map(one => one.from))]
  const targets = [...new Set(segments.map(one => one.to))]
  const turns = (source: Item) => segments.some(one => one.from === source && one.to.center !== source.center)
  // Boxes that point at the same boxes share a row, so a join is one line.
  const goal = (source: Item) => segments.filter(one => one.from === source).map(one => targets.indexOf(one.to)).sort().join()
  const turning = inOrder([...new Set(sources.filter(turns).map(goal))], (first, then) =>
    // A line that comes down where another one will has to turn off above it, or the two read as one.
    sources.some(source => goal(source) === first && then.split(',').some(t => targets[Number(t)]!.center === source.center && !first.split(',').includes(t))),
  )
  const labelled = segments.filter(one => one.edge.label && !said.has(one.edge))
  const atEnd = labelled.filter(one => one.isLast && segments.filter(other => other.to === one.to).length === 1)
  const atStart = labelled.filter(one => !atEnd.includes(one) && one.isFirst && segments.filter(other => other.from === one.from).length === 1)

  const top = atStart.length > 0 ? 1 : 0
  const height = top + turning.length + 1
  const cells = Array.from({ length: height }, () => new Array<number>(width).fill(0))
  const down = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++) {
      if (y > y0) cells[y]![x]! |= UP
      if (y < y1) cells[y]![x]! |= DOWN
    }
  }
  for (const source of sources) {
    const y = turns(source) ? top + turning.indexOf(goal(source)) : height - 1
    cells[0]![source.center]! |= UP
    down(source.center, 0, y)
    for (const { to } of segments.filter(one => one.from === source)) {
      for (let x = Math.min(source.center, to.center); x < Math.max(source.center, to.center); x++) {
        cells[y]![x]! |= RIGHT
        cells[y]![x + 1]! |= LEFT
      }
      down(to.center, y, height - 1)
    }
  }
  for (const target of targets) cells[height - 1]![target.center]! |= DOWN

  const rows = cells.map(row => row.map(mask => LINES[mask] ?? ' '))
  for (const target of targets) if (target.node) rows[height - 1]![target.center] = '▼'
  const place = (one: Segment, x: number, y: number) => {
    const row = rows[y]!
    const label = one.edge.label!
    const end = x + 2 + label.length
    if (end > width || row.slice(x + 1, end + 1).some(char => char !== ' ')) return
    write(row, x + 2, label)
    said.add(one.edge)
  }
  for (const one of atStart) place(one, one.from.center, 0)
  for (const one of atEnd) place(one, one.to.center, height - 1)

  return rows
}
