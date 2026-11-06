export type WorkflowStatus = 'draft' | 'active' | 'completed' | 'archived';

export interface Workflow {
  id: number;
  user_id?: number | null;
  title: string;
  description: string | null;
  status: string;
  created_at: string;
  // UI helper fields derived in client
  task_count?: number;
  completed_task_count?: number;
  progress_percentage?: number;
}

export interface WorkflowCreateRequest {
  title: string;
  description?: string | null;
}

export interface WorkflowUpdateRequest {
  title?: string;
  description?: string | null;
  status?: WorkflowStatus;
}
