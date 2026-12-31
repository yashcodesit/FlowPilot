import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Maximize2, Clock, AlertTriangle } from 'lucide-react';
import { Badge } from '../common/Badge';

export interface GraphNode {
  done_when?: string | null;
  id: string | number; // e.g. 'T1' or 123
  label: string;
  description?: string | null;
  priority: string;
  status?: string;
  estimated_hours?: number | null;
  dependencies: Array<string | number>; // prerequisites that must finish before this task
}

interface DependencyGraphProps {
  nodes: GraphNode[];
  onSelectNode?: (nodeId: string | number) => void;
  selectedNodeId?: string | number | null;
}

interface NodePosition {
  x: number;
  y: number;
  width: number;
  height: number;
  level: number;
  node: GraphNode;
  incomingCount: number;
  outgoingCount: number;
}

interface EdgePath {
  fromId: string | number;
  toId: string | number;
  path: string;
  sourceLevel: number;
  targetLevel: number;
}

interface GraphLayout {
  nodePositions: Map<string, NodePosition>;
  edges: EdgePath[];
  width: number;
  height: number;
  hasCycle: boolean;
  levelCount: number;
}

export const DependencyGraph: React.FC<DependencyGraphProps> = ({
  nodes,
  onSelectNode,
  selectedNodeId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | number | null>(null);
  const [internalSelectedId, setInternalSelectedId] = useState<string | number | null>(null);

  const activeSelectedId = selectedNodeId !== undefined ? selectedNodeId : internalSelectedId;

  // Development diagnostics tracking
  const totalDependenciesReceived = useMemo(() => {
    return nodes.reduce(
      (acc, n) => acc + (Array.isArray(n.dependencies) ? n.dependencies.length : 0),
      0
    );
  }, [nodes]);

  const dragStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number }>({
    clientX: 0,
    clientY: 0,
    panX: 0,
    panY: 0,
  });
  const hasMovedRef = useRef<boolean>(false);
  const touchStartRef = useRef<{ dist: number; panX: number; panY: number; clientX: number; clientY: number }>({
    dist: 0,
    panX: 0,
    panY: 0,
    clientX: 0,
    clientY: 0,
  });

  // ============================================================================
  // PHASE 1 & 3: Topological Layering & Intelligent Multi-Port Layout
  // ============================================================================
  const layout = useMemo<GraphLayout>(() => {
    if (!nodes.length) {
      return { nodePositions: new Map(), edges: [], width: 600, height: 360, hasCycle: false, levelCount: 0 };
    }

    const nodeMap = new Map<string, GraphNode>();
    nodes.forEach((n) => nodeMap.set(String(n.id), n));

    // 1. Build adjacency structures
    const incoming = new Map<string, Set<string>>(); // target -> Set of prerequisites
    const outgoing = new Map<string, Set<string>>(); // source -> Set of dependents

    nodes.forEach((n) => {
      const nid = String(n.id);
      incoming.set(nid, new Set());
      outgoing.set(nid, new Set());
    });

    nodes.forEach((n) => {
      const targetId = String(n.id);
      if (Array.isArray(n.dependencies)) {
        n.dependencies.forEach((dep) => {
          const sourceId = String(dep);
          if (nodeMap.has(sourceId)) {
            incoming.get(targetId)!.add(sourceId);
            outgoing.get(sourceId)!.add(targetId);
          }
        });
      }
    });

    // 2. Cycle Detection and Longest-Path Layering
    const state = new Map<string, number>(); // 0=unvisited, 1=visiting (gray), 2=visited (black)
    let hasCycle = false;
    const levels = new Map<string, number>();

    const computeLevel = (id: string): number => {
      const s = state.get(id) || 0;
      if (s === 1) {
        hasCycle = true;
        return 0; // Break back-edge in cycle
      }
      if (s === 2) {
        return levels.get(id) || 0;
      }

      state.set(id, 1);
      let maxPrereqLevel = -1;

      const prereqs = incoming.get(id);
      if (prereqs) {
        prereqs.forEach((pid) => {
          const pLevel = computeLevel(pid);
          if (pLevel > maxPrereqLevel) {
            maxPrereqLevel = pLevel;
          }
        });
      }

      state.set(id, 2);
      const myLevel = maxPrereqLevel + 1;
      levels.set(id, myLevel);
      return myLevel;
    };

    nodes.forEach((n) => computeLevel(String(n.id)));

    // 3. Group nodes by level
    const layers = new Map<number, GraphNode[]>();
    let maxLevel = 0;
    nodes.forEach((n) => {
      const lvl = levels.get(String(n.id)) || 0;
      if (lvl > maxLevel) maxLevel = lvl;
      if (!layers.has(lvl)) layers.set(lvl, []);
      layers.get(lvl)!.push(n);
    });

    // 4. Crossing Minimization (Barycenter Ordering within layers)
    for (let lvl = 1; lvl <= maxLevel; lvl++) {
      const currentLayer = layers.get(lvl);
      if (!currentLayer || currentLayer.length <= 1) continue;

      const prevLayer = layers.get(lvl - 1) || [];
      const prevOrder = new Map<string, number>();
      prevLayer.forEach((n, idx) => prevOrder.set(String(n.id), idx));

      currentLayer.sort((a, b) => {
        const aPrereqs = Array.from(incoming.get(String(a.id)) || []);
        const bPrereqs = Array.from(incoming.get(String(b.id)) || []);

        const aWeight =
          aPrereqs.length > 0
            ? aPrereqs.reduce((acc, pid) => acc + (prevOrder.get(pid) ?? prevLayer.length / 2), 0) /
              aPrereqs.length
            : currentLayer.indexOf(a);

        const bWeight =
          bPrereqs.length > 0
            ? bPrereqs.reduce((acc, pid) => acc + (prevOrder.get(pid) ?? prevLayer.length / 2), 0) /
              bPrereqs.length
            : currentLayer.indexOf(b);

        return aWeight - bWeight;
      });
    }

    // 5. Layout Geometry & Dynamic Dimension Calculations
    const NODE_WIDTH = 240;
    const NODE_HEIGHT = 104;
    const LAYER_GAP_X = 130;
    const NODE_GAP_Y = 32;
    const PADDING_X = 60;
    const PADDING_Y = 60;

    let maxNodesInLayer = 0;
    layers.forEach((layerNodes) => {
      if (layerNodes.length > maxNodesInLayer) {
        maxNodesInLayer = layerNodes.length;
      }
    });

    const maxLayerHeight = Math.max(1, maxNodesInLayer) * (NODE_HEIGHT + NODE_GAP_Y) - NODE_GAP_Y;
    const nodePositions = new Map<string, NodePosition>();

    // Position nodes with vertical centering per column
    layers.forEach((layerNodes, lvl) => {
      const layerHeight = layerNodes.length * (NODE_HEIGHT + NODE_GAP_Y) - NODE_GAP_Y;
      const layerOffsetY = (maxLayerHeight - layerHeight) / 2;

      layerNodes.forEach((node, idx) => {
        const nid = String(node.id);
        const x = PADDING_X + lvl * (NODE_WIDTH + LAYER_GAP_X);
        const y = PADDING_Y + layerOffsetY + idx * (NODE_HEIGHT + NODE_GAP_Y);

        nodePositions.set(nid, {
          x,
          y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          level: lvl,
          node,
          incomingCount: incoming.get(nid)?.size || 0,
          outgoingCount: outgoing.get(nid)?.size || 0,
        });
      });
    });

    // 6. Multi-Port Edge Routing (prevents edge overlapping & card penetration)
    const outgoingEdgeIndices = new Map<string, number>();
    const incomingEdgeIndices = new Map<string, number>();

    nodes.forEach((sourceNode) => {
      const sId = String(sourceNode.id);
      const targets = Array.from(outgoing.get(sId) || [])
        .map((tId) => nodePositions.get(tId)!)
        .filter(Boolean);
      targets.sort((a, b) => a.y - b.y);
      targets.forEach((targetPos, idx) => {
        outgoingEdgeIndices.set(`${sId}->${String(targetPos.node.id)}`, idx);
      });
    });

    nodes.forEach((targetNode) => {
      const tId = String(targetNode.id);
      const sources = Array.from(incoming.get(tId) || [])
        .map((sId) => nodePositions.get(sId)!)
        .filter(Boolean);
      sources.sort((a, b) => a.y - b.y);
      sources.forEach((sourcePos, idx) => {
        incomingEdgeIndices.set(`${String(sourcePos.node.id)}->${tId}`, idx);
      });
    });

    const edges: EdgePath[] = [];

    nodes.forEach((targetNode) => {
      const targetId = String(targetNode.id);
      const targetPos = nodePositions.get(targetId);
      if (!targetPos) return;

      const prereqs = incoming.get(targetId);
      if (!prereqs) return;

      prereqs.forEach((prereqId) => {
        const sourcePos = nodePositions.get(prereqId);
        if (!sourcePos) return;

        const edgeKey = `${prereqId}->${targetId}`;
        const outIdx = outgoingEdgeIndices.get(edgeKey) ?? 0;
        const inIdx = incomingEdgeIndices.get(edgeKey) ?? 0;

        const totalOut = Math.max(1, sourcePos.outgoingCount);
        const totalIn = Math.max(1, targetPos.incomingCount);

        const startX = sourcePos.x + sourcePos.width;
        const startY = sourcePos.y + (sourcePos.height * (outIdx + 1)) / (totalOut + 1);

        const endX = targetPos.x;
        const endY = targetPos.y + (targetPos.height * (inIdx + 1)) / (totalIn + 1);

        const dx = endX - startX;
        const levelDiff = targetPos.level - sourcePos.level;

        let path: string;
        if (levelDiff <= 1) {
          // Direct smooth cubic bezier between adjacent columns
          const c1x = startX + dx * 0.45;
          const c1y = startY;
          const c2x = endX - dx * 0.45;
          const c2y = endY;
          path = `M ${startX} ${startY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`;
        } else {
          // Long-span connection jumping over intermediate columns
          const c1x = startX + Math.min(dx * 0.35, 120);
          const c1y = startY;
          const c2x = endX - Math.min(dx * 0.35, 120);
          const c2y = endY;
          path = `M ${startX} ${startY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`;
        }

        edges.push({
          fromId: prereqId,
          toId: targetId,
          path,
          sourceLevel: sourcePos.level,
          targetLevel: targetPos.level,
        });
      });
    });

    const totalWidth = PADDING_X * 2 + (maxLevel + 1) * NODE_WIDTH + Math.max(0, maxLevel) * LAYER_GAP_X;
    const totalHeight = PADDING_Y * 2 + maxLayerHeight;

    return {
      nodePositions,
      edges,
      width: totalWidth,
      height: totalHeight,
      hasCycle,
      levelCount: maxLevel + 1,
    };
  }, [nodes]);

  // ============================================================================
  // PHASE 2: Viewport Centering, Auto-Fit, and Responsive Resizing
  // ============================================================================
  const fitToScreen = useCallback((readable = false) => {
    const container = containerRef.current;
    if (!container || !layout.width || !layout.height) return;

    const cWidth = container.clientWidth || 800;
    const cHeight = container.clientHeight || 480;

    const pad = 40;
    const availW = Math.max(100, cWidth - pad * 2);
    const availH = Math.max(100, cHeight - pad * 2);

    const scaleX = availW / layout.width;
    const scaleY = availH / layout.height;
    // Allow zooming down to 0.08 so deep multi-level workflows (10-20 tasks) fit entirely within container
    const fitZoom = Math.min(1.15, Math.max(readable ? 0.95 : 0.08, Math.min(scaleX, scaleY)));

    const centeredX = (cWidth - layout.width * fitZoom) / 2;
    const centeredY = (cHeight - layout.height * fitZoom) / 2;

    setZoom(Number(fitZoom.toFixed(3)));
    setPan({ x: Math.round(readable ? Math.max(0, centeredX) : centeredX), y: Math.round(readable ? Math.max(48, centeredY) : centeredY) });
  }, [layout.width, layout.height]);

  // Auto-fit on initial load and node changes
  useEffect(() => {
    fitToScreen(true);
  }, [fitToScreen]);

  // Re-fit on container resize
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        fitToScreen(true);
      }
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, [fitToScreen]);

  // ============================================================================
  // Mouse & Touch Pan / Zoom Handlers
  // ============================================================================
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    hasMovedRef.current = false;
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      hasMovedRef.current = true;
    }
    setPan({
      x: Math.round(dragStartRef.current.panX + dx),
      y: Math.round(dragStartRef.current.panY + dy),
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const zoomFactor = e.deltaY < 0 ? 1.12 : 0.88;
    const newZoom = Math.min(2.5, Math.max(0.08, zoom * zoomFactor));

    // Zoom centered around cursor position
    const newPanX = mouseX - (mouseX - pan.x) * (newZoom / zoom);
    const newPanY = mouseY - (mouseY - pan.y) * (newZoom / zoom);

    setZoom(Number(newZoom.toFixed(3)));
    setPan({ x: Math.round(newPanX), y: Math.round(newPanY) });
  };

  // Touch Support (Single-finger drag, Two-finger pinch-zoom)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      setIsDragging(true);
      hasMovedRef.current = false;
      touchStartRef.current = {
        dist: 0,
        clientX: e.touches[0].clientX,
        clientY: e.touches[0].clientY,
        panX: pan.x,
        panY: pan.y,
      };
    } else if (e.touches.length === 2) {
      setIsDragging(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStartRef.current.dist = Math.sqrt(dx * dx + dy * dy);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && isDragging) {
      const dx = e.touches[0].clientX - touchStartRef.current.clientX;
      const dy = e.touches[0].clientY - touchStartRef.current.clientY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        hasMovedRef.current = true;
      }
      setPan({
        x: Math.round(touchStartRef.current.panX + dx),
        y: Math.round(touchStartRef.current.panY + dy),
      });
    } else if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (touchStartRef.current.dist > 0) {
        const factor = dist / touchStartRef.current.dist;
        setZoom((z) => Math.min(2.5, Math.max(0.08, z * factor)));
      }
      touchStartRef.current.dist = dist;
    }
  };

  const handleTouchEnd = () => {
    setIsDragging(false);
  };

  const resetView = () => {
    const container = containerRef.current;
    if (!container || !layout.width || !layout.height) return;
    const cWidth = container.clientWidth || 800;
    const cHeight = container.clientHeight || 480;
    const resetZoom = 1.0;
    const centeredX = (cWidth - layout.width * resetZoom) / 2;
    const centeredY = (cHeight - layout.height * resetZoom) / 2;
    setZoom(resetZoom);
    setPan({ x: Math.round(centeredX), y: Math.round(centeredY) });
  };

  if (!nodes.length) {
    return (
      <div
        className="card"
        style={{
          height: '280px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-tertiary)',
        }}
      >
        No tasks or dependencies available to visualize.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        height: 'clamp(300px, 65dvh, 520px)',
        width: '100%',
        backgroundColor: 'var(--bg-secondary)',
        border: '1px solid var(--border-medium)',
        borderRadius: 'var(--radius-lg)',
        overflow: 'hidden',
        cursor: isDragging ? 'grabbing' : 'grab',
        userSelect: 'none',
        touchAction: 'none',
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Zoom / Pan / Fit Controls Toolbar */}
      <div
        style={{
          position: 'absolute',
          top: '1rem',
          right: '1rem',
          zIndex: 10,
          display: 'flex',
          alignItems: 'center',
          gap: '0.375rem',
          backgroundColor: 'rgba(22, 22, 22, 0.90)',
          backdropFilter: 'blur(10px)',
          padding: '0.375rem 0.5rem',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-medium)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
        }}
      >
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => setZoom((z) => Math.min(Number((z * 1.2).toFixed(3)), 2.5))}
          title="Zoom In"
          aria-label="Zoom In"
        >
          <ZoomIn size={16} />
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => setZoom((z) => Math.max(Number((z / 1.2).toFixed(3)), 0.08))}
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          <ZoomOut size={16} />
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => fitToScreen()}
          title="Fit to Screen"
          aria-label="Fit to Screen"
        >
          <Maximize2 size={16} />
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={resetView}
          title="Reset to 100%"
          aria-label="Reset Zoom"
        >
          <RotateCcw size={16} />
        </button>
        <span
          style={{
            fontSize: '0.75rem',
            color: 'var(--text-secondary)',
            alignSelf: 'center',
            padding: '0 0.5rem',
            fontFamily: 'var(--font-mono)',
            borderLeft: '1px solid var(--border-subtle)',
          }}
        >
          {Math.round(zoom * 100)}%
        </span>
      </div>

      {/* Cycle Warning Banner */}
      {layout.hasCycle && (
        <div
          style={{
            position: 'absolute',
            top: '1rem',
            left: '1rem',
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            backgroundColor: 'rgba(111, 111, 111, 0.18)',
            border: '1px solid rgba(111, 111, 111, 0.45)',
            color: '#bbbbbb',
            padding: '0.5rem 0.875rem',
            borderRadius: 'var(--radius-md)',
            fontSize: '0.8125rem',
            backdropFilter: 'blur(8px)',
          }}
        >
          <AlertTriangle size={16} color="#6f6f6f" />
          <span>Dependency cycle detected! Review task dependencies.</span>
        </div>
      )}

      {import.meta.env.DEV && <div
        data-testid="graph-diagnostics"
        style={{
          position: 'absolute',
          bottom: '0.75rem',
          left: '0.75rem',
          zIndex: 10,
          backgroundColor: 'rgba(25, 25, 25, 0.88)',
          border: '1px solid var(--border-medium)',
          borderRadius: 'var(--radius-sm)',
          padding: '0.25rem 0.625rem',
          fontSize: '0.7rem',
          fontFamily: 'var(--font-mono)',
          color: 'var(--text-secondary)',
          display: 'flex',
          gap: '0.75rem',
          backdropFilter: 'blur(8px)',
          pointerEvents: 'none',
        }}
      >
        <span>Tasks received: <strong style={{ color: 'var(--text-primary)' }}>{nodes.length}</strong></span>
        <span>Nodes rendered: <strong style={{ color: 'var(--text-primary)' }}>{layout.nodePositions.size}</strong></span>
        <span>Dependencies received: <strong style={{ color: 'var(--text-primary)' }}>{totalDependenciesReceived}</strong></span>
        <span>Edges rendered: <strong style={{ color: 'var(--text-primary)' }}>{layout.edges.length}</strong></span>
      </div>}

      {/* SVG Canvas for Edges & Nodes */}
      <svg
        width="100%"
        height="100%"
        style={{
          display: 'block',
          overflow: 'hidden',
        }}
      >
        <defs>
          <marker
            id="arrowhead"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#818181" />
          </marker>
          <marker
            id="arrowhead-selected"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#a8a8a8" />
          </marker>
        </defs>

        {/* Viewport Transform Group: Applies pan and zoom within SVG user space without clipping */}
        <g
          data-testid="graph-viewport"
          transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
          style={{
            transformOrigin: '0 0',
            transition: isDragging ? 'none' : 'transform 0.08s ease-out',
          }}
        >
          {/* Dependency Connectors (Edges) */}
          {layout.edges.map((edge, idx) => {
            const isHighlighted =
              (activeSelectedId != null &&
                (String(edge.fromId) === String(activeSelectedId) ||
                  String(edge.toId) === String(activeSelectedId))) ||
              (hoveredNodeId != null &&
                (String(edge.fromId) === String(hoveredNodeId) ||
                  String(edge.toId) === String(hoveredNodeId)));

            return (
              <path
                key={`edge-${edge.fromId}-${edge.toId}-${idx}`}
                d={edge.path}
                fill="none"
                stroke={isHighlighted ? '#a8a8a8' : 'rgba(129, 129, 129, 0.45)'}
                strokeWidth={isHighlighted ? 2.5 : 1.5}
                strokeOpacity={isHighlighted ? 1 : 0.85}
                markerEnd={isHighlighted ? 'url(#arrowhead-selected)' : 'url(#arrowhead)'}
                style={{
                  transition: 'stroke 0.15s ease, stroke-width 0.15s ease',
                }}
              />
            );
          })}

          {/* Task Cards (Nodes) */}
          {Array.from(layout.nodePositions.values()).map(({ x, y, width, height, node }) => {
            const isSelected = activeSelectedId != null && String(node.id) === String(activeSelectedId);
            const isHovered = hoveredNodeId != null && String(node.id) === String(hoveredNodeId);

            return (
              <g
                key={`node-${node.id}`}
                className="graph-node"
                role={onSelectNode ? 'button' : undefined}
                tabIndex={onSelectNode ? 0 : undefined}
                aria-label={onSelectNode ? 'Edit ' + node.label : undefined}
                onKeyDown={event => {
                  if (onSelectNode && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    onSelectNode(node.id);
                  }
                }}
                onFocus={event => {
                  const box = containerRef.current;
                  if (box && event.currentTarget.matches(':focus-visible')) {
                    setPan({ x: box.clientWidth / 2 - (x + width / 2) * zoom,
                      y: box.clientHeight / 2 - (y + height / 2) * zoom + 24 });
                  }
                }}
                data-node-id={node.id}
                data-testid="graph-node"
                transform={`translate(${x}, ${y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!hasMovedRef.current) {
                    const newId = activeSelectedId === node.id ? null : node.id;
                    setInternalSelectedId(newId);
                    if (onSelectNode) onSelectNode(node.id);
                  }
                }}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId(null)}
                style={{ cursor: 'pointer' }}
              >
                <title>{`${node.label}${node.description ? ` — ${node.description}` : ''}`}</title>

                {/* Background Card */}
                <rect
                  width={width}
                  height={height}
                  rx={10}
                  fill={isSelected ? 'var(--bg-elevated)' : isHovered ? 'var(--bg-glass-hover)' : 'var(--bg-glass)'}
                  stroke={isSelected ? '#a8a8a8' : isHovered ? 'var(--border-focus)' : 'var(--border-medium)'}
                  strokeWidth={isSelected ? 2 : 1}
                  filter={isSelected ? 'drop-shadow(0 0 10px rgba(168, 168, 168, 0.35))' : 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))'}
                  style={{
                    transition: 'stroke 0.15s ease, fill 0.15s ease, filter 0.15s ease',
                  }}
                />

                {/* Task Reference / ID Badge */}
                <rect x={12} y={12} width={38} height={20} rx={4} fill="var(--bg-tertiary)" />
                <text
                  x={31}
                  y={26}
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  fontSize="11"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {node.id}
                </text>

                {/* Priority Badge */}
                <foreignObject x={width - 76} y={10} width={64} height={24}>
                  <Badge type="priority" value={node.priority} style={{ fontSize: '10px', padding: '2px 6px' }} />
                </foreignObject>

                {/* Task Title (2-line support with ellipsis and clean typography) */}
                <foreignObject x={12} y={36} width={width - 24} height={36}>
                  <div
                    title={node.label}
                    style={{
                      fontSize: '12.5px',
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                      lineHeight: '1.25',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      userSelect: 'none',
                    }}
                  >
                    {node.label}
                  </div>
                </foreignObject>

                {/* Status and Duration Footer */}
                <foreignObject x={12} y={74} width={width - 24} height={22}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '11px',
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    {node.status ? (
                      <Badge type="status" value={node.status} style={{ fontSize: '9.5px', padding: '1px 5px' }} />
                    ) : (
                      <span>Prereqs: {node.dependencies?.length || 0}</span>
                    )}
                    {node.estimated_hours != null && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <Clock size={11} /> {node.estimated_hours}h
                      </span>
                    )}
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
};
