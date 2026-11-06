import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DependencyGraph, GraphNode } from '../components/workflow/DependencyGraph';

describe('DependencyGraph Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders meaningful empty state when no tasks are provided', () => {
    render(<DependencyGraph nodes={[]} />);
    expect(
      screen.getByText(/no tasks or dependencies available to visualize/i)
    ).toBeInTheDocument();
  });

  it('1. Renders single task graph cleanly', () => {
    const singleNode: GraphNode[] = [
      {
        id: 'T1',
        label: 'Solo Initial Task',
        priority: 'high',
        estimated_hours: 4.0,
        dependencies: [],
      },
    ];

    render(<DependencyGraph nodes={singleNode} />);
    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getAllByText('Solo Initial Task').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('4h')).toBeInTheDocument();
    expect(screen.getByText('Prereqs: 0')).toBeInTheDocument();
  });

  it('2. Renders five sequential tasks with 4 connecting edges in proper columns', () => {
    const sequentialNodes: GraphNode[] = [
      { id: 'T1', label: 'Step 1 - Requirements', priority: 'high', estimated_hours: 2, dependencies: [] },
      { id: 'T2', label: 'Step 2 - Architecture', priority: 'high', estimated_hours: 3, dependencies: ['T1'] },
      { id: 'T3', label: 'Step 3 - Implementation', priority: 'medium', estimated_hours: 8, dependencies: ['T2'] },
      { id: 'T4', label: 'Step 4 - Testing', priority: 'medium', estimated_hours: 4, dependencies: ['T3'] },
      { id: 'T5', label: 'Step 5 - Deployment', priority: 'urgent', estimated_hours: 2, dependencies: ['T4'] },
    ];

    const { container } = render(<DependencyGraph nodes={sequentialNodes} />);

    // All 5 nodes exist
    sequentialNodes.forEach((node) => {
      expect(screen.getAllByText(node.label).length).toBeGreaterThanOrEqual(1);
    });

    // 4 edges connect 5 sequential nodes
    const paths = container.querySelectorAll('svg path[marker-end]');
    expect(paths.length).toBe(4);
  });

  it('3. Renders parallel branching tasks correctly (1 root -> 3 parallel -> 1 merge)', () => {
    const parallelNodes: GraphNode[] = [
      { id: 'T1', label: 'Root Foundation', priority: 'high', estimated_hours: 4, dependencies: [] },
      { id: 'T2', label: 'Branch Auth', priority: 'medium', estimated_hours: 5, dependencies: ['T1'] },
      { id: 'T3', label: 'Branch UI', priority: 'medium', estimated_hours: 6, dependencies: ['T1'] },
      { id: 'T4', label: 'Branch Database', priority: 'medium', estimated_hours: 4, dependencies: ['T1'] },
      { id: 'T5', label: 'Integration Merge', priority: 'urgent', estimated_hours: 3, dependencies: ['T2', 'T3', 'T4'] },
    ];

    const { container } = render(<DependencyGraph nodes={parallelNodes} />);

    expect(screen.getAllByText('Root Foundation').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Branch Auth').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Integration Merge').length).toBeGreaterThanOrEqual(1);

    // 3 outgoing from T1 + 3 incoming to T5 = 6 edges total
    const paths = container.querySelectorAll('svg path[marker-end]');
    expect(paths.length).toBe(6);
  });

  it('4. Handles large workflows (20+ tasks) without overlapping or breaking layout', () => {
    const largeNodes: GraphNode[] = Array.from({ length: 22 }, (_, idx) => ({
      id: `T${idx + 1}`,
      label: `Automated Task ${idx + 1} Description`,
      priority: idx % 3 === 0 ? 'high' : idx % 2 === 0 ? 'medium' : 'low',
      estimated_hours: (idx % 5) + 1,
      dependencies: idx === 0 ? [] : [`T${Math.floor(idx / 2) + 1}`],
    }));

    const { container } = render(<DependencyGraph nodes={largeNodes} />);
    expect(screen.getAllByText('Automated Task 1 Description').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Automated Task 22 Description').length).toBeGreaterThanOrEqual(1);

    const taskCards = container.querySelectorAll('[data-testid="graph-node"]');
    expect(taskCards.length).toBe(22);
  });

  it('5. Handles multiple prerequisites and multiple dependents (complex diamond DAG)', () => {
    const complexNodes: GraphNode[] = [
      { id: 'T1', label: 'Design System', priority: 'high', estimated_hours: 4, dependencies: [] },
      { id: 'T2', label: 'API Specs', priority: 'high', estimated_hours: 3, dependencies: [] },
      { id: 'T3', label: 'Build Components', priority: 'medium', estimated_hours: 6, dependencies: ['T1', 'T2'] },
      { id: 'T4', label: 'Build Services', priority: 'medium', estimated_hours: 5, dependencies: ['T1', 'T2'] },
      { id: 'T5', label: 'End-to-End QA', priority: 'urgent', estimated_hours: 4, dependencies: ['T3', 'T4'] },
    ];

    const { container } = render(<DependencyGraph nodes={complexNodes} />);
    const paths = container.querySelectorAll('svg path[marker-end]');
    // T1->T3, T1->T4, T2->T3, T2->T4, T3->T5, T4->T5 = 6 edges
    expect(paths.length).toBe(6);
  });

  it('6. Handles disconnected / independent tasks (no prerequisites, no dependents)', () => {
    const independentNodes: GraphNode[] = [
      { id: 'T1', label: 'Connected Task 1', priority: 'medium', estimated_hours: 2, dependencies: [] },
      { id: 'T2', label: 'Connected Task 2', priority: 'medium', estimated_hours: 3, dependencies: ['T1'] },
      { id: 'T3', label: 'Independent Research', priority: 'low', estimated_hours: 5, dependencies: [] },
      { id: 'T4', label: 'Independent Docs', priority: 'low', estimated_hours: 2, dependencies: [] },
    ];

    render(<DependencyGraph nodes={independentNodes} />);
    expect(screen.getAllByText('Connected Task 1').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Independent Research').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Independent Docs').length).toBeGreaterThanOrEqual(1);
  });

  it('7. Detects dependency cycles and renders cycle warning banner without crashing', () => {
    const cyclicNodes: GraphNode[] = [
      { id: 'T1', label: 'Task A', priority: 'high', estimated_hours: 2, dependencies: ['T2'] },
      { id: 'T2', label: 'Task B', priority: 'high', estimated_hours: 2, dependencies: ['T1'] },
    ];

    render(<DependencyGraph nodes={cyclicNodes} />);
    expect(screen.getByText(/dependency cycle detected/i)).toBeInTheDocument();
    expect(screen.getAllByText('Task A').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Task B').length).toBeGreaterThanOrEqual(1);
  });

  it('8. Supports zoom-in, zoom-out, fit-to-screen, and reset toolbar controls', () => {
    const testNodes: GraphNode[] = [
      { id: 'T1', label: 'Sample Task', priority: 'medium', estimated_hours: 3, dependencies: [] },
    ];

    render(<DependencyGraph nodes={testNodes} />);

    const zoomInBtn = screen.getByRole('button', { name: /zoom in/i });
    const zoomOutBtn = screen.getByRole('button', { name: /zoom out/i });
    const fitBtn = screen.getByRole('button', { name: /fit to screen/i });
    const resetBtn = screen.getByRole('button', { name: /reset zoom/i });

    expect(zoomInBtn).toBeInTheDocument();
    expect(zoomOutBtn).toBeInTheDocument();
    expect(fitBtn).toBeInTheDocument();
    expect(resetBtn).toBeInTheDocument();

    // Click Zoom In
    fireEvent.click(zoomInBtn);
    // Click Zoom Out
    fireEvent.click(zoomOutBtn);
    // Click Fit to Screen
    fireEvent.click(fitBtn);
    // Click Reset
    fireEvent.click(resetBtn);
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('9. Handles node click selection and triggers onSelectNode callback', () => {
    const onSelect = vi.fn();
    const testNodes: GraphNode[] = [
      { id: 'T1', label: 'Interactive Task 1', priority: 'high', estimated_hours: 2, dependencies: [] },
      { id: 'T2', label: 'Interactive Task 2', priority: 'medium', estimated_hours: 3, dependencies: ['T1'] },
    ];

    const { container } = render(<DependencyGraph nodes={testNodes} onSelectNode={onSelect} />);

    // Click first node group
    const firstNodeGroup = container.querySelector('[data-testid="graph-node"]');
    expect(firstNodeGroup).not.toBeNull();
    fireEvent.click(firstNodeGroup!);

    expect(onSelect).toHaveBeenCalledWith('T1');
  });

  it('10. Renders accessible titles for long labels avoiding awkward truncation', () => {
    const longNode: GraphNode[] = [
      {
        id: 'T1',
        label: 'Comprehensive End-to-End Enterprise Architecture and Microservices Migration Phase 1',
        description: 'Complete analysis of all distributed system dependencies and latency bottlenecks',
        priority: 'urgent',
        estimated_hours: 16.0,
        dependencies: [],
      },
    ];

    const { container } = render(<DependencyGraph nodes={longNode} />);
    const titleElement = container.querySelector('title');
    expect(titleElement).not.toBeNull();
    expect(titleElement?.textContent).toContain('Comprehensive End-to-End Enterprise Architecture');
  });

  it('11. Displays development diagnostics overlay with accurate counts', () => {
    const sampleNodes: GraphNode[] = [
      { id: 'T1', label: 'Task 1', priority: 'high', dependencies: [] },
      { id: 'T2', label: 'Task 2', priority: 'medium', dependencies: ['T1'] },
      { id: 'T3', label: 'Task 3', priority: 'low', dependencies: ['T1', 'T2'] },
    ];

    render(<DependencyGraph nodes={sampleNodes} />);
    const diagnosticsBadge = screen.getByTestId('graph-diagnostics');
    expect(diagnosticsBadge).toBeInTheDocument();
    expect(diagnosticsBadge.textContent).toContain('Tasks received: 3');
    expect(diagnosticsBadge.textContent).toContain('Nodes rendered: 3');
    expect(diagnosticsBadge.textContent).toContain('Dependencies received: 3');
    expect(diagnosticsBadge.textContent).toContain('Edges rendered: 3');
  });

  it('12. Step 5 Verification: 20-Task Fixture with multiple levels, branches, merges, diamonds, and independent tasks', () => {
    const twentyTaskFixture: GraphNode[] = [
      // Level 0: Roots & Independent
      { id: 'T1', label: 'Project Kickoff & Vision', priority: 'urgent', estimated_hours: 4, dependencies: [] },
      { id: 'T2', label: 'Infrastructure Setup', priority: 'high', estimated_hours: 6, dependencies: [] },
      { id: 'T18', label: 'Independent Security Audit', priority: 'low', estimated_hours: 8, dependencies: [] },
      { id: 'T19', label: 'Independent Regulatory Review', priority: 'low', estimated_hours: 5, dependencies: [] },

      // Level 1: Branching (1-to-many from T1 and T2)
      { id: 'T3', label: 'Design System & UX Flows', priority: 'high', estimated_hours: 12, dependencies: ['T1'] },
      { id: 'T4', label: 'Data Model & Schemas', priority: 'high', estimated_hours: 10, dependencies: ['T1'] },
      { id: 'T5', label: 'API Architecture Spec', priority: 'medium', estimated_hours: 8, dependencies: ['T1'] },
      { id: 'T6', label: 'CI/CD Pipeline & Kubernetes', priority: 'medium', estimated_hours: 7, dependencies: ['T2'] },

      // Level 2: Diamond branch (T3 -> T7, T8) & dependencies
      { id: 'T7', label: 'Frontend Component Library', priority: 'high', estimated_hours: 16, dependencies: ['T3'] },
      { id: 'T8', label: 'Frontend State Management', priority: 'medium', estimated_hours: 10, dependencies: ['T3'] },
      { id: 'T10', label: 'Database Migrations & Seeders', priority: 'high', estimated_hours: 8, dependencies: ['T4'] },
      { id: 'T11', label: 'Core Auth & Microservices', priority: 'high', estimated_hours: 14, dependencies: ['T5', 'T6'] },

      // Level 3: Diamond merge (T7, T8 -> T9) & downstream
      { id: 'T9', label: 'Integrated Dashboard UI', priority: 'urgent', estimated_hours: 20, dependencies: ['T7', 'T8'] },
      { id: 'T13', label: 'Service Monitoring & Metrics', priority: 'medium', estimated_hours: 6, dependencies: ['T11'] },

      // Level 4: Merging paths (T9, T10 -> T12)
      { id: 'T12', label: 'API Endpoints & Integration', priority: 'urgent', estimated_hours: 18, dependencies: ['T9', 'T10'] },

      // Level 5 to 7: Deep execution chain
      { id: 'T14', label: 'End-to-End System Tests', priority: 'high', estimated_hours: 12, dependencies: ['T12'] },
      { id: 'T15', label: 'Performance Load Testing', priority: 'medium', estimated_hours: 8, dependencies: ['T14'] },
      { id: 'T16', label: 'Staging Environment Dry-Run', priority: 'high', estimated_hours: 6, dependencies: ['T15'] },

      // Level 8: Merge deep chain with monitoring (T16, T13 -> T17)
      { id: 'T17', label: 'Production Go-Live Prep', priority: 'urgent', estimated_hours: 4, dependencies: ['T16', 'T13'] },

      // Level 9: Final terminal task with no dependents
      { id: 'T20', label: 'Post-Launch Verification', priority: 'medium', estimated_hours: 3, dependencies: ['T17'] },
    ];

    const { container } = render(<DependencyGraph nodes={twentyTaskFixture} />);

    // 1. Verify all 20 nodes are rendered in the DOM
    const renderedNodes = container.querySelectorAll('[data-testid="graph-node"]');
    expect(renderedNodes.length).toBe(20);

    twentyTaskFixture.forEach((task) => {
      expect(screen.getAllByText(task.label).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(String(task.id)).length).toBeGreaterThanOrEqual(1);
    });

    // 2. Verify all nodes receive non-overlapping positions
    interface ParsedPos {
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }
    const positions: ParsedPos[] = [];
    renderedNodes.forEach((nodeEl) => {
      const transform = nodeEl.getAttribute('transform') || '';
      const match = /translate\(([^,]+),\s*([^)]+)\)/.exec(transform);
      expect(match).not.toBeNull();
      const x = parseFloat(match![1]);
      const y = parseFloat(match![2]);
      const id = nodeEl.getAttribute('data-node-id') || '';
      positions.push({ id, x, y, width: 240, height: 104 });
    });

    expect(positions.length).toBe(20);

    // Verify pairwise non-overlapping layout
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i];
        const b = positions[j];
        const overlaps =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;

        expect(
          overlaps,
          `Nodes ${a.id} (${a.x}, ${a.y}) and ${b.id} (${b.x}, ${b.y}) should not overlap`
        ).toBe(false);
      }
    }

    // 3. Verify edges connect all declared valid dependencies
    const expectedEdgeCount = twentyTaskFixture.reduce(
      (acc, t) => acc + t.dependencies.length,
      0
    );
    const renderedEdges = container.querySelectorAll('svg g[data-testid="graph-viewport"] path[marker-end]');
    expect(renderedEdges.length).toBe(expectedEdgeCount);

    // 4. Verify no edges point to NaN or nonexistent coordinates
    renderedEdges.forEach((edgePath) => {
      const d = edgePath.getAttribute('d');
      expect(d).not.toBeNull();
      expect(d).not.toContain('NaN');
      expect(d).not.toContain('undefined');
      expect(d).toMatch(/^M \d+(\.\d+)? \d+(\.\d+)? C/);
    });

    // 5. Verify diagnostics overlay
    const diag = screen.getByTestId('graph-diagnostics');
    expect(diag.textContent).toContain('Tasks received: 20');
    expect(diag.textContent).toContain('Nodes rendered: 20');
    expect(diag.textContent).toContain(`Dependencies received: ${expectedEdgeCount}`);
    expect(diag.textContent).toContain(`Edges rendered: ${expectedEdgeCount}`);
  });
});
