import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { drawDiagram } from '../hooks/diagram'
import { parseGrade, problemsOf } from '../hooks/register'
import type { Visual } from '../types'

const TOOL = 'mcp__teach-back__lesson'
const PANE = { title: 'Teach-back', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as const
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 60, scroll: { offset: 0, bodyRows: 5 }, view: {} } as const
const CHOICE = { kind: 'choice' as const, prompt: 'Where does the retry live?', options: ['In the job', 'In the API client', 'In the scheduler'], answer: 1, explain: 'The client, so every caller gets it.', section: 0 }
const EXPLAIN = { kind: 'explain' as const, prompt: 'Explain why the retry is capped.', modelAnswer: 'So a dead API fails fast.', rubric: 'Mentions the cap; mentions failing fast.', section: 0 }
const LESSON = {
  title: 'Retries for the sync job',
  ask: 'Make the nightly sync survive a flaky API',
  summary: 'The sync job now retries failed calls three times.',
  sections: [
    { heading: 'Where the retry lives', body: 'In the API client, not the job.', why: 'Every caller gets it; the job stays simple.', files: ['src/client.ts'] },
    { heading: 'How it is proven', body: 'A test fails the API twice and expects success.' },
  ],
  questions: [CHOICE, EXPLAIN],
}

let registered: { isDeferred?: boolean } | undefined

function engine(on: On) {
  mock.store(on)
  const clock = mock.clock(on, { now: Date.parse('2026-11-24T10:00:00Z') })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/x/ai-setup' }))
  on('tool.register', (_, e) => {
    registered = e
    return { value: { tool: TOOL } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))

  return clock
}

const start = ($: Engine) => $.session.start({ cwd: '/x/ai-setup', surface: 'desktop', isInteractive: true })
const mount = ($: Engine, surface: 'terminal' | 'desktop') =>
  $.ui.mount({ plugin: 'teach-back', component: 'Pane', requestId: 'teach-back', surface, props: PANE })

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a lesson walks from its parts to the quiz to the score, on ${surface}`, async ($, on) => {
    engine(on)
    on('model.complete', () => ({
      value: { isAnswered: true, text: '{"verdict":"partly","feedback":"Missed failing fast."}', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    }))
    await start($)

    const ran = await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON })
    expect(ran.result).toMatch(/is open in the Teach-back pane: 2 parts, 2 questions/)

    const ui = await mount($, surface)
    expect((await ui.find({ type: 'Text', text: 'Where the retry lives' }))?.text).toBe('Where the retry lives')
    expect(await ui.find({ type: 'Markdown', text: /Every caller gets it/ })).toBeDefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: 'How it is proven' })).toBeDefined()
    await ui.press({ key: 'next' })
    await ui.press({ key: 'pick-0-1' })
    expect(await ui.find({ type: 'Text', text: /✓ Right/ })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /every caller gets it/ })).toBeDefined()

    await ui.press({ key: 'next' })
    await ui.input({ key: 'explain-1', text: 'It stops after three tries.' })
    expect(await ui.find({ type: 'Text', text: /◐ Partly/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Missed failing fast.' })).toBeDefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /1\.5 of 2/ })).toBeDefined()
    await ui.press({ key: 'retry-missed' })
    expect(await ui.find({ type: 'Input', key: 'explain-1' })).toBeDefined()
    await ui.unmount()
  })
}

test('the lesson tool waits behind ToolSearch until a lesson is asked for', async ($, on) => {
  engine(on)
  await start($)

  expect(registered?.isDeferred).toBe(true)
})

test('with no grade from the model, the person marks the answer themselves', async ($, on) => {
  engine(on)
  on('model.complete', () => ({ value: { isAnswered: false, reason: 'empty-reply', usage: { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }))
  await start($)
  await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON, questions: [EXPLAIN] })

  const ui = await mount($, 'desktop')
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.input({ key: 'explain-0', text: 'No idea.' })
  expect(await ui.find({ type: 'Text', text: /Did you have it/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: 'So a dead API fails fast.' })).toBeDefined()

  await ui.press({ key: 'self-wrong-0' })
  expect(await ui.find({ type: 'Text', text: /✗ Not quite/ })).toBeDefined()
  await ui.unmount()
})

test('a lesson the pane cannot show is refused with what to fix', async ($, on) => {
  engine(on)
  await start($)

  const ran = await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON, questions: [{ ...CHOICE, answer: 3 }] })

  expect(ran.deny).toBe('Lesson not shown, fix and call again: questions[0]: answer is not an index into options')
})

test('the Teach me button counts files changed since the last lesson, and Later hides it', async ($, on) => {
  const clock = engine(on)
  let turn = 0
  on('process.run', (_, e) => {
    const [, sub] = e.argv
    const stdout =
      sub === 'rev-parse' ? 'aaa\n' : sub === 'diff' && turn > 0 ? '3\t1\tsrc/a.ts\n' : sub === 'status' && turn > 0 ? ' M src/a.ts\n?? src/new.ts\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await start($)

  await $.turn.start({ text: 'fix the sync', turnId: 'u1' })
  await clock.settle()
  turn = 1
  await $.turn.complete({ turnId: 'u1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.settle()

  const band = await $.ui.mount({ plugin: 'teach-back', component: 'AbovePrompt', requestId: 'band', surface: 'desktop', props: BAND })
  expect(await band.find({ type: 'Text', text: /2 files changed since your last lesson/ })).toBeDefined()
  await band.press({ key: 'offer-later' })
  expect(await band.find({ type: 'Text', text: /files changed/ })).toBeUndefined()
  await band.unmount()
})

test('a grade is read from the first JSON object in the reply, or not at all', () => {
  expect(parseGrade('Sure: {"verdict":"right","feedback":"All there."}')).toEqual({ verdict: 'right', feedback: 'All there.' })
  expect(parseGrade('{"verdict":"great","feedback":"x"}')).toBeNull()
  expect(parseGrade('no json')).toBeNull()
  expect(problemsOf({ ...LESSON, questions: [{ kind: 'explain', prompt: 'p', modelAnswer: '', rubric: 'r' }] } as never)).toEqual([
    'questions[0]: an explain question needs modelAnswer and rubric',
  ])
})

const VISUALS: Visual[] = [
  { kind: 'flow', steps: [{ label: 'Call the API' }, { label: 'Wait and retry', note: 'Three times at most.', mark: 'new' }] },
  { kind: 'before-after', before: ['One failed call ends the sync'], after: ['It retries **three** times'] },
  { kind: 'table', columns: ['Option', 'Why it lost'], rows: [['Retry in the job', 'Only one caller | gets it']] },
  { kind: 'diagram', nodes: [{ id: 'a', label: 'Job' }, { id: 'b', label: 'Client', mark: 'changed' }], edges: [{ from: 'a', to: 'b', label: 'sync' }, { from: 'b', to: 'a', label: 'gives up' }] },
]

for (const surface of ['terminal', 'desktop'] as const) {
  test(`each kind of visual is drawn in its part, on ${surface}`, async ($, on) => {
    engine(on)
    await start($)
    const ran = await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON, sections: VISUALS.map(visual => ({ heading: visual.kind, body: 'Look:', visual })) })
    expect(ran.deny).toBeUndefined()

    const ui = await mount($, surface)
    expect(await ui.find({ type: 'Text', text: '2. Wait and retry (new)' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Three times at most.' })).toBeDefined()
    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: 'Before' })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: '- It retries **three** times' })).toBeDefined()
    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Markdown', text: '| Option | Why it lost |\n| --- | --- |\n| Retry in the job | Only one caller \\| gets it |' })).toBeDefined()
    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Markdown', text: /```text[\s\S]*Client \(changed\)[\s\S]*```\n\nAlso:\n\n- Client → Job: gives up/ })).toBeDefined()
    await ui.unmount()
  })
}

test('a diagram draws branches, a join and a long edge with every line meeting', () => {
  const { text, notes } = drawDiagram(
    {
      kind: 'diagram',
      nodes: [
        { id: 'req', label: 'Request' },
        { id: 'check', label: 'Token valid?', mark: 'new' },
        { id: 'no', label: '401' },
        { id: 'load', label: 'Load order' },
        { id: 'log', label: 'Log' },
      ],
      edges: [
        { from: 'req', to: 'check' },
        { from: 'check', to: 'no', label: 'no' },
        { from: 'check', to: 'load', label: 'yes' },
        { from: 'no', to: 'log' },
        { from: 'load', to: 'log' },
        { from: 'req', to: 'log', label: 'timing' },
      ],
    },
    50,
  )
  expect(text.split('\n')).toEqual([
      '             ┌─────────┐',
      '             │ Request │',
      '             └────┬────┘',
      '           ┌──────┴───────┐',
      '           ▼              │',
      '┌─────────────────────┐   │',
      '│ Token valid? (new)  │   │',
      '└──────────┬──────────┘   │',
      '   ┌───────┴─────┐        │',
      '   │             │        └─┐',
      '   ▼ no          ▼ yes      │',
      '┌─────┐   ┌─────────────┐   │',
      '│ 401 │   │ Load order  │   │',
      '└──┬──┘   └──────┬──────┘   │',
      '   └────────────┬┴──────────┘',
      '                ▼',
      '             ┌─────┐',
      '             │ Log │',
      '             └─────┘',
  ])
  expect(notes).toEqual(['Request → Log: timing'])
})

test('a lesson that is a wall of text or has a visual that cannot be drawn is refused', () => {
  const part = LESSON.sections[1]!
  expect(problemsOf({ ...LESSON, sections: [part, part, part] })).toEqual(['sections: none has a visual, add one where a picture says it faster than text'])
  expect(problemsOf({ ...LESSON, sections: [{ ...part, body: 'x'.repeat(351), why: 'x'.repeat(261) }] })).toEqual([
    'sections[0]: body is 351 characters, at most 350: show part of it in a visual or cut it',
    'sections[0]: why is 261 characters, at most 260',
  ])
  const visual = (v: unknown) => problemsOf({ ...LESSON, questions: [], sections: [{ ...part, visual: v as Visual }] })
  const nodes = [1, 2, 3, 4, 5, 6].map(id => ({ id: String(id), label: `Box ${id}` }))
  expect(visual({ kind: 'flow', steps: [{ label: 'One' }] })).toEqual(['sections[0].visual: a flow needs two to six steps'])
  expect(visual({ kind: 'before-after', before: ['x'] })).toEqual(['sections[0].visual: a before-after needs one to four points in before and in after'])
  expect(visual({ kind: 'table', columns: ['a', 'b'], rows: [['1']] })).toEqual(['sections[0].visual: every table row needs one cell per column'])
  expect(visual({ kind: 'diagram', nodes, edges: [{ from: '1', to: '9' }] })).toEqual(['sections[0].visual: no node for the edge 1 → 9'])
  expect(visual({ kind: 'diagram', nodes, edges: nodes.slice(1).map(({ id }) => ({ from: '1', to: id })) })).toEqual([
    'sections[0].visual: at most 3 boxes fit side by side: group some, or use a table',
  ])
  expect(visual({ kind: 'svg' })).toEqual(['sections[0].visual: kind is flow, diagram, before-after or table'])
})

test('a pane asked for with no width still draws a diagram', async ($, on) => {
  engine(on)
  await start($)
  await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON, sections: VISUALS.slice(3).map(visual => ({ heading: 'Who calls whom', body: 'Look:', visual })) })

  const ui = await $.ui.mount({ plugin: 'teach-back', component: 'Pane', requestId: 'teach-back', surface: 'desktop', props: {} as never })
  expect(await ui.find({ type: 'Markdown', text: /┌─+┐\n *│ +Job/ })).toBeDefined()
  await ui.unmount()
})

test('a table of three columns is a card per row where the pane is narrow', async ($, on) => {
  engine(on)
  await start($)
  const visual: Visual = { kind: 'table', columns: ['Check', 'Old', 'New'], rows: [['Sweep', 'Crashes', 'Passes']] }
  await $.tool.run({ tool: TOOL, tool_use_id: 't1', ...LESSON, sections: [visual].map(one => ({ heading: 'Proof', body: 'Look:', visual: one })) })

  const narrow = await mount($, 'desktop')
  expect(await narrow.find({ type: 'Markdown', text: '**Sweep**\n\n- Old: Crashes\n- New: Passes' })).toBeDefined()
  await narrow.unmount()
  const wide = await $.ui.mount({ plugin: 'teach-back', component: 'Pane', requestId: 'teach-back', surface: 'terminal', props: { ...PANE, bodyColumns: 90 } })
  expect(await wide.find({ type: 'Markdown', text: /^\| Check \| Old \| New \|/ })).toBeDefined()
  await wide.unmount()
})
