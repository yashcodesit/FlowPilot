export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export interface Task {
  id: number;
  workflow_id: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  estimated_hours: number | null;
  due_at: string | null;
  created_at: string;
  depends_on?: number[]; // Populated when dependencies are joined or committed
}

export interface TaskCreateRequest {
  title: string;
  description?: string | null;
  priority?: TaskPriority;
  estimated_hours?: number | null;
}

export interface TaskUpdateRequest {
  title?: string;
  description?: string | null;
  priority?: TaskPriority;
  estimated_hours?: number | null;
  status?: TaskStatus;
}

export interface TaskStatusUpdateRequest {
  status: TaskStatus;
}

export interface TaskDependency {
  task_id: number;
  depends_on_task_id: number;
}
