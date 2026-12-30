import { useState } from 'react';
import type { WorkflowGenerationResponse } from '../../types/proposal';
import type { CalendarSettings } from '../../types/schedule';
import { localDate } from './calendar';

interface Draft {
  answers?: Partial<Record<'audience' | 'starting_point' | 'success_criteria', string>>;
  goal: string;
  calendar: CalendarSettings;
  experienceLevel: 'beginner' | 'intermediate' | 'advanced';
  additionalContext: string;
  generationResponse: WorkflowGenerationResponse | null;
}

function readDraft(key: string): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (typeof value?.goal === 'string' && Array.isArray(value.calendar?.working_days) &&
      (!value.generationResponse || (Array.isArray(value.generationResponse.proposal?.tasks) &&
        Array.isArray(value.generationResponse.schedule)))) return value;
  } catch { /* Storage may be disabled. Editing still works in memory. */ }
  return {
    goal: '', experienceLevel: 'intermediate', additionalContext: '', generationResponse: null,
    calendar: { start_date: localDate(), deadline: null, team_size: 1, hours_per_day: 4,
      working_days: [0, 1, 2, 3, 4], deferred_tasks: [] },
  };
}

export function useDraft(userId: number) {
  const key = 'flowpilot:draft:v1:' + userId;
  const [draft, setDraft] = useState(() => readDraft(key));
  const [history, setHistory] = useState<Draft[]>([]);
  const [warning, setWarning] = useState('');

  function save(next: Draft) {
    setDraft(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setWarning('');
    } catch {
      setWarning('Autosave unavailable. Keep this tab open until you save the workflow.');
    }
  }

  function edit(change: Partial<Draft>) {
    setHistory(previous => [...previous.slice(-19), draft]);
    save({ ...draft, ...change });
  }

  function undo() {
    const previous = history[history.length - 1];
    if (!previous) return;
    save(previous);
    setHistory(history.slice(0, -1));
  }

  function clear() {
    try { localStorage.removeItem(key); }
    catch { /* A successful server commit must still navigate to the workflow. */ }
  }

  return { draft, edit, undo, canUndo: history.length > 0, clear, warning };
}
