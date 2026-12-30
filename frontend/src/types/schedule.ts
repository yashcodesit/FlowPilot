export interface CalendarSettings {
  start_date: string;
  deadline: string | null;
  working_days: number[];
  team_size: number;
  hours_per_day: number;
  deferred_tasks: string[];
}

export interface Timing {
  start_date?: string;
  finish_date?: string;
  slack_hours?: number;
  is_critical?: boolean;
  worker?: number;
  earliest_start_hour: number;
  earliest_finish_hour: number;
  task_id?: number;
  task_ref?: string;
}

export interface PlanSchedule {
  paused_task_ids?: number[];
  remaining_start?: string;
  schedule_settings?: CalendarSettings;
  schedule: Timing[];
  finish_date?: string | null;
  fits?: boolean | null;
  working_days_required?: number;
  total_work_hours?: number;
}

export interface WorkflowScheduleItem extends Timing {
  task_id: number;
  title: string;
  estimated_hours: number;
  depends_on: number[];
}

export interface WorkflowScheduleResponse extends PlanSchedule {
  workflow_id: number;
  workflow_title: string;
  schedule: WorkflowScheduleItem[];
  total_duration_hours: number;
}
