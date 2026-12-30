import { useEffect, useMemo } from 'react'
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { newId, store } from '../store'
import { checkFor } from '../routines'
import { ACTION_LABEL, OUTPUT_LABEL } from '../stepRunner'
import type { RoutineItem, RoutineStep, StepInput } from '../types'

const GAP_X = 250
const Y = 40

const INPUT_ICON: Record<StepInput['kind'], string> = { step: '⬆', site: '🌐', search: '🔎', file: '📄', askFile: '📎', text: '🗒', contacts: '👤', taskNotes: '✎' }

type StepNodeData = {
  step: RoutineStep
  index: number
  done: boolean
  ran?: { ok: boolean; name?: string | null }
  readOnly?: boolean
  onRun: (id: string) => void
  onOpen: (id: string) => void
}
type StepNode = Node<StepNodeData, 'step'>

function StepBox({ data }: NodeProps<StepNode>) {
  const { step, index, done, ran, readOnly } = data
  const others = (step.auto?.inputs ?? []).filter((i) => i.kind !== 'step')
  return (
    <div className={`sdia__node ${done ? 'is-done' : ''} ${step.auto ? 'is-auto' : ''}`}>
      <Handle type="target" position={Position.Left} className="sdia__handle" title="Connect an earlier step’s result here" />
      <div className="sdia__top">
        <span className="sdia__num">{done ? '✓' : index + 1}</span>
        <button className="sdia__title nodrag" onClick={() => data.onOpen(step.id)} title="Show this step in the list">
          {step.title}
        </button>
      </div>
      {step.auto ? (
        <>
          {others.length > 0 && (
            <div className="sdia__ins" title={others.map((i) => i.url || i.query || i.file?.name || i.kind).join('\n')}>
              {others.map((i) => (
                <span key={i.id}>{INPUT_ICON[i.kind]}</span>
              ))}
            </div>
          )}
          <div className="sdia__act">{ACTION_LABEL[step.auto.action]}</div>
          <div className="sdia__out">→ {OUTPUT_LABEL[step.auto.output]}</div>
          {ran && <div className={`sdia__ran ${ran.ok ? '' : 'is-bad'}`}>{ran.ok ? `✓ ${ran.name ?? 'ran'}` : '⚠ last run failed'}</div>}
          {!readOnly && (
            <button className="btn btn--sm sdia__run nodrag" onClick={() => data.onRun(step.id)}>
              ▶ Run
            </button>
          )}
        </>
      ) : (
        <div className="sdia__manual small dim">Done by hand{step.deliverable ? ` · 📦 ${step.deliverable}` : ''}</div>
      )}
      <Handle type="source" position={Position.Right} className="sdia__handle" title="Drag to a later step to pass this result on" />
    </div>
  )
}

const nodeTypes = { step: StepBox }

function layout(item: RoutineItem, period: string, readOnly: boolean | undefined, onRun: (id: string) => void, onOpen: (id: string) => void): { nodes: StepNode[]; edges: Edge[] } {
  const steps = item.steps ?? []
  const ch = checkFor(item.id, period)
  const nodes: StepNode[] = steps.map((st, i) => {
    const s = ch?.stepState?.[st.id]
    const last = s?.runs?.[s.runs.length - 1]
    return {
      id: st.id,
      type: 'step',
      position: { x: i * GAP_X, y: Y + (i % 2) * 120 },
      data: { step: st, index: i, done: !!s?.doneAt, ran: last ? { ok: last.ok, name: last.outputName } : undefined, readOnly, onRun, onOpen },
      draggable: !readOnly,
      deletable: false,
    }
  })
  const edges: Edge[] = []
  steps.forEach((st, i) => {
    for (const inp of st.auto?.inputs ?? [])
      if (inp.kind === 'step' && inp.stepId && steps.some((x) => x.id === inp.stepId))
        edges.push({ id: `${inp.stepId}>${st.id}:${inp.id}`, source: inp.stepId, target: st.id, animated: true, markerEnd: { type: MarkerType.ArrowClosed }, data: { inputId: inp.id }, className: 'sdia__edge' })
    // A faint line shows the running order between steps that pass nothing on.
    if (i > 0 && !edges.some((e) => e.target === st.id && e.source === steps[i - 1].id))
      edges.push({ id: `order:${steps[i - 1].id}>${st.id}`, source: steps[i - 1].id, target: st.id, selectable: false, deletable: false, focusable: false, className: 'sdia__order' })
  })
  return { nodes, edges }
}

/**
 * The step builder's Diagram view: the routine's steps as connected boxes.
 * Drag a box to reorder; drag from a box's right dot to a later box to pass
 * its result on; select a link and press Delete (or Backspace) to remove it.
 */
export function StepDiagram(props: { item: RoutineItem; period: string; readOnly?: boolean; onRun: (id: string) => void; onOpen: (id: string) => void }) {
  return (
    <ReactFlowProvider>
      <Diagram {...props} />
    </ReactFlowProvider>
  )
}

function Diagram({ item, period, readOnly, onRun, onOpen }: { item: RoutineItem; period: string; readOnly?: boolean; onRun: (id: string) => void; onOpen: (id: string) => void }) {
  const steps = item.steps ?? []
  const ch = checkFor(item.id, period)
  const laid = useMemo(() => layout(item, period, readOnly, onRun, onOpen), [item, ch, period, readOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(laid.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(laid.edges)
  useEffect(() => {
    setNodes(laid.nodes)
    setEdges(laid.edges)
  }, [laid, setNodes, setEdges])

  const save = (next: RoutineStep[], label: string) => store.patch('routineItems', item.id, { steps: next }, label)
  const order = (id: string) => steps.findIndex((s) => s.id === id)

  const valid = (c: Connection | Edge) => !!c.source && !!c.target && c.source !== c.target && order(c.source) < order(c.target) && !steps[order(c.target)]?.auto?.inputs.some((i) => i.kind === 'step' && i.stepId === c.source)

  const connect = (c: Connection) => {
    if (!valid(c)) return
    const from = steps[order(c.source)]
    const input: StepInput = { id: newId(), kind: 'step', stepId: c.source }
    save(
      steps.map((s) => (s.id === c.target ? { ...s, auto: s.auto ? { ...s.auto, inputs: [...s.auto.inputs, input] } : { inputs: [input], action: 'summarise', output: 'text' } } : s)),
      `“${from.title}” now feeds “${steps[order(c.target)].title}”`,
    )
  }

  const unlink = (gone: Edge[]) => {
    const ids = new Set(gone.map((e) => (e.data as { inputId?: string } | undefined)?.inputId).filter(Boolean))
    if (!ids.size) return
    save(
      steps.map((s) => (s.auto && s.auto.inputs.some((i) => ids.has(i.id)) ? { ...s, auto: { ...s.auto, inputs: s.auto.inputs.filter((i) => !ids.has(i.id)) } } : s)),
      'Removed a link between steps',
    )
  }

  /** Dropped boxes take their place by how far right they are; links that would now run backwards are dropped. */
  const reorder = () => {
    const byX = [...nodes].sort((a, b) => a.position.x - b.position.x).map((n) => n.id)
    if (byX.every((id, i) => id === steps[i]?.id)) {
      setNodes(laid.nodes) // snap back into line
      return
    }
    const next = byX.map((id) => steps.find((s) => s.id === id)!).filter(Boolean)
    const pos = new Map(next.map((s, i) => [s.id, i]))
    let dropped = 0
    const fixed = next.map((s, i) => {
      if (!s.auto) return s
      const keep = s.auto.inputs.filter((inp) => inp.kind !== 'step' || !inp.stepId || (pos.get(inp.stepId) ?? -1) < i)
      dropped += s.auto.inputs.length - keep.length
      return keep.length === s.auto.inputs.length ? s : { ...s, auto: { ...s.auto, inputs: keep } }
    })
    save(fixed, dropped ? `Reordered steps (removed ${dropped} link${dropped > 1 ? 's' : ''} that would run backwards)` : 'Reordered steps')
  }

  if (!steps.length) return <p className="small dim">No steps yet. Add one below to see it here.</p>
  return (
    <div className="sdia" role="group" aria-label="Steps as a diagram">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={readOnly ? undefined : connect}
        isValidConnection={valid}
        onEdgesDelete={readOnly ? undefined : unlink}
        onNodeDragStop={readOnly ? undefined : reorder}
        nodesConnectable={!readOnly}
        deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} />
        <Controls showInteractive={false} position="bottom-right" orientation="horizontal" />
      </ReactFlow>
      {!readOnly && edges.some((e) => e.selected && (e.data as { inputId?: string } | undefined)?.inputId) && (
        <button className="btn btn--sm sdia__unlink" onClick={() => unlink(edges.filter((e) => e.selected))}>
          ✕ Remove this link
        </button>
      )}
      {!readOnly && <p className="sdia__hint small dim">Drag a box left or right to reorder. Drag from a box’s right dot to a later box to pass its result on. Click a link to remove it.</p>}
    </div>
  )
}
