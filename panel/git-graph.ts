// The commit graph beside each commit row, copied from Commits Mini (src/panel/graph.ts) so the
// preview under a card draws the same lanes. Only layout and drawing: no lane names or hit tests.
// --topo-order`), so a lane is a promise to draw a commit further down.

export type GraphColor = 'ref' | 'l1' | 'l2' | 'l3' | 'l4' | 'l5'
const ROTATION: GraphColor[] = ['l1', 'l2', 'l3', 'l4', 'l5']

/**
 * `pass`: a lane that goes by, from column `from` at the top to `to` at the bottom.
 * `in`: a lane that ends in this row's dot. `out`: a parent's lane leaving the dot.
 * `id` names the lane the line belongs to, the same in every row it crosses.
 */
export type Segment =
  | { kind: 'pass'; from: number; to: number; color: GraphColor; id: number }
  | { kind: 'in'; from: number; color: GraphColor; id: number }
  | { kind: 'out'; to: number; color: GraphColor; id: number }

export type GraphRow = {
  lane: number
  /** The lane the dot sits in (see `Segment.id`). */
  id: number
  color: GraphColor
  merge: boolean
  segments: Segment[]
  /** The lanes that run on below the row, left to right: drawn through an expanded commit. */
  below: GraphColor[]
  /** Columns this row uses. */
  columns: number
}

type Lane = { sha: string; color: GraphColor; id: number }

export function layoutGraph(commits: readonly { sha: string; parents: readonly string[] }[]): GraphRow[] {
  const rows: GraphRow[] = []
  let lanes: Lane[] = []
  let used = 0
  let ids = 0
  // The first line drawn is the viewed branch's: Orca's ref color. Others take turns.
  const nextColor = (): GraphColor => (used++ === 0 ? 'ref' : ROTATION[(used - 2) % ROTATION.length])

  for (const commit of commits) {
    const [firstParent, ...otherParents] = commit.parents
    let lane = lanes.findIndex((l) => l.sha === commit.sha)
    const fresh = lane === -1
    if (fresh) lane = lanes.length
    const color = fresh ? nextColor() : lanes[lane].color
    const id = fresh ? ids++ : lanes[lane].id
    const segments: Segment[] = []
    const output: Lane[] = []

    lanes.forEach((l, index) => {
      if (l.sha !== commit.sha) {
        segments.push({ kind: 'pass', from: index, to: output.length, color: l.color, id: l.id })
        output.push(l)
        return
      }
      segments.push({ kind: 'in', from: index, color: l.color, id: l.id })
      // The first parent carries on in the commit's own lane; other lanes that waited for
      // this commit end here.
      if (index === lane && firstParent) output.push({ sha: firstParent, color, id })
    })
    if (fresh && firstParent) output.push({ sha: firstParent, color, id })
    if (firstParent) segments.push({ kind: 'out', to: lane, color, id })

    for (const parent of otherParents) {
      // A parent another lane already waits for joins that lane instead of opening one more.
      let at = output.findIndex((l) => l.sha === parent)
      if (at === -1) {
        at = output.length
        output.push({ sha: parent, color: nextColor(), id: ids++ })
      }
      segments.push({ kind: 'out', to: at, color: output[at].color, id: output[at].id })
    }

    rows.push({
      lane,
      id,
      color,
      merge: otherParents.length > 0,
      segments,
      below: output.map((l) => l.color),
      columns: Math.max(lanes.length, output.length, lane + 1)
    })
    lanes = output
  }
  return rows
}

// ---------------------------------------------------------------------------------------------
// Drawing. One row is ROW_HEIGHT tall; lane k's line runs at x = LEFT + k × LANE_WIDTH. How wide
// the graph shows and how close its lanes stand follow the commits listed (see `graphFit`), through
// two CSS variables, so scrolling never draws a row again: `--lane-scale` narrows the lanes (the
// lines keep their width, the dots their shape) and `--graph-w` is how much of the drawing shows.

export const ROW_HEIGHT = 24
export const LANE_WIDTH = 11
/** Up to this many lanes stand LANE_WIDTH apart; more share that width, closer together. */
const ROOMY = 6
/** Closer than this, lines would blur: the lanes past the widest graph are cut off instead. */
const MIN_STEP = 7
const LEFT = 6
const MID = ROW_HEIGHT / 2
const DOT = 3.5
/** The widest the graph gets: ROOMY lanes, LANE_WIDTH apart. */
export const MAX_GRAPH_WIDTH = LEFT * 2 + (ROOMY - 1) * LANE_WIDTH

const round = (n: number): number => Math.round(n * 100) / 100

export type GraphFit = {
  /** Pixels between two lanes. */
  step: number
  /** How much of the graph shows. */
  width: number
  /** Lanes past the right edge are cut off. */
  crowded: boolean
}

/** How the graph fits the rows in view, which use `columns` lanes. */
export function graphFit(columns: number): GraphFit {
  const lanes = Math.max(1, columns)
  const step = lanes <= ROOMY ? LANE_WIDTH : Math.max(MIN_STEP, (LANE_WIDTH * (ROOMY - 1)) / (lanes - 1))
  const natural = LEFT * 2 + (lanes - 1) * step
  return { step: round(step), width: Math.ceil(Math.min(natural, MAX_GRAPH_WIDTH)), crowded: natural > MAX_GRAPH_WIDTH + 1 }
}

/** Where lane k's line runs, before the panel narrows the lanes. */
export const laneX = (lane: number): number => LEFT + lane * LANE_WIDTH

const stroke = (color: GraphColor): string => `stroke:var(--cm-graph-${color})`
const fill = (color: GraphColor): string => `fill:var(--cm-graph-${color})`

function segmentPath(segment: Segment, lane: number): string {
  const xc = laneX(lane)
  if (segment.kind === 'pass') {
    const [x1, x2] = [laneX(segment.from), laneX(segment.to)]
    if (x1 === x2) return `M${x1} 0V${ROW_HEIGHT}`
    return `M${x1} 0C${x1} ${MID} ${x2} ${MID} ${x2} ${ROW_HEIGHT}`
  }
  if (segment.kind === 'in') {
    const x = laneX(segment.from)
    if (x === xc) return `M${x} 0V${MID}`
    // Down, round the corner, then across into the dot.
    const r = Math.min(MID, Math.abs(x - xc))
    const dir = x > xc ? -1 : 1
    return `M${x} 0V${round(MID - r)}Q${x} ${MID} ${round(x + dir * r)} ${MID}H${xc}`
  }
  const x = laneX(segment.to)
  if (x === xc) return `M${xc} ${MID}V${ROW_HEIGHT}`
  const r = Math.min(ROW_HEIGHT - MID, Math.abs(x - xc))
  const dir = x > xc ? 1 : -1
  return `M${xc} ${MID}H${round(x - dir * r)}Q${x} ${MID} ${x} ${round(MID + r)}V${ROW_HEIGHT}`
}

/** The row's graph as an inline SVG; the panel's CSS sets how much of it shows. */
export function graphSvg(row: GraphRow, options: { head: boolean }): string {
  const paths = row.segments
    .map((segment) => `<path d="${segmentPath(segment, row.lane)}" data-l="${segment.id}" style="${stroke(segment.color)}"/>`)
    .join('')
  const cx = LEFT
  let dot: string
  if (options.head) {
    // HEAD: a larger dot with a hole, as Orca marks the checked-out commit.
    dot =
      `<circle cx="${cx}" cy="${MID}" r="${DOT + 2}" data-l="${row.id}" style="${fill(row.color)};stroke:var(--cm-bg);stroke-width:1.5"/>` +
      `<circle cx="${cx}" cy="${MID}" r="1.5" style="fill:var(--cm-bg)"/>`
  } else if (row.merge) {
    dot =
      `<circle cx="${cx}" cy="${MID}" r="${DOT + 1}" data-l="${row.id}" style="${fill(row.color)}"/>` +
      `<circle cx="${cx}" cy="${MID}" r="${DOT - 1.5}" style="fill:var(--cm-bg)"/>`
  } else {
    dot = `<circle cx="${cx}" cy="${MID}" r="${DOT}" data-l="${row.id}" style="${fill(row.color)}"/>`
  }
  // The dot moves with its lane as the lanes narrow, and keeps its shape.
  const at = row.lane ? ` style="--at:${row.lane * LANE_WIDTH}px"` : ''
  return (
    `<svg class="gx-graph" height="${ROW_HEIGHT}" aria-hidden="true"><g class="gx-lanes" fill="none" stroke-width="1" stroke-linecap="round">${paths}</g>` +
    `<g class="gx-dot"${at}>${dot}</g></svg>`
  )
}

/** The lanes running on below a row, drawn the full height of what sits under it. */
export function continuationSvg(row: GraphRow): string {
  const lines = row.below
    .map((color, index) => `<line x1="${laneX(index)}" x2="${laneX(index)}" y1="0" y2="100%" style="${stroke(color)}"/>`)
    .join('')
  return `<svg class="gx-graph-through" height="100%" aria-hidden="true"><g class="gx-lanes" stroke-width="1">${lines}</g></svg>`
}

/** A lone dot, for a filtered list where neighbours are not parent and child. */
export function dotSvg(): string {
  return `<svg class="gx-graph" height="${ROW_HEIGHT}" aria-hidden="true"><circle cx="${LEFT}" cy="${MID}" r="${DOT}" style="${fill('ref')}"/></svg>`
}
