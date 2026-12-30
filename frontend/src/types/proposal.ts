import type { CalendarSettings, Timing, PlanSchedule } from './schedule';
import { TaskPriority, TaskStatus } from './task';

export interface GeneratedTaskProposal {
  done_when?: string | null;
  ref: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  estimated_hours: number;
  depends_on: string[];
}

export interface WorkflowProposal {
  schedule_settings?: CalendarSettings;
  title: string;
  description: string | null;
  tasks: GeneratedTaskProposal[];
}

export interface ScheduledTaskItem extends Timing {
  task_ref: string;
  temporary_id: number;
  title: string;
  estimated_hours: number;
  depends_on: string[];
  earliest_start_hour: number;
  earliest_finish_hour: number;
}

export interface WorkflowGenerationResponse extends PlanSchedule {
  proposal: WorkflowProposal;
  schedule: ScheduledTaskItem[];
  total_duration_hours: number;
  deadline_warning: string | null;
  is_persisted: boolean;
  planning_assumptions: string[];
}

export interface WorkflowGenerateRequest {
  audience?: string;
  starting_point?: string;
  success_criteria?: string;
  goal: string;
  deadline?: string | null;
  start_date?: string;
  team_size?: number;
  working_days?: number[];
  hours_per_day?: number | null;
  experience_level?: 'beginner' | 'intermediate' | 'advanced';
  additional_context?: string | null;
}

export interface CommittedTaskResponse {
  done_when?: string | null;
  id: number;
  workflow_id: number;
  ref: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  estimated_hours: number | null;
  depends_on: number[];
  created_at: string;
}

export interface CommittedDependencyResponse {
  id: number;
  task_id: number;
  depends_on_task_id: number;
}

export interface CommittedScheduledTaskItem {
  task_id: number;
  task_ref: string;
  title: string;
  estimated_hours: number;
  depends_on: number[];
  earliest_start_hour: number;
  earliest_finish_hour: number;
}

export interface WorkflowProposalCommitRequest {
  proposal: WorkflowProposal;
}

export interface WorkflowProposalCommitResponse {
  workflow_id: number;
  title: string;
  description: string | null;
  status: string;
  user_id: number;
  created_at: string;
  tasks: CommittedTaskResponse[];
  dependencies: CommittedDependencyResponse[];
  schedule: CommittedScheduledTaskItem[];
  total_duration_hours: number;
  is_persisted: boolean;
}
