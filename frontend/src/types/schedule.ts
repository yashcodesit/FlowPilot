export interface WorkflowScheduleItem {
  task_id: number;
  task_ref?: string; // present when schedule is from a committed workflow
  title: string;
  estimated_hours: number;
  depends_on: number[];
  earliest_start_hour: number;
  earliest_finish_hour: number;
}

export interface WorkflowScheduleResponse {
  workflow_id: number;
  workflow_title: string;
  schedule: WorkflowScheduleItem[];
  total_duration_hours: number;
}
