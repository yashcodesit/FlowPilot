import { apiClient } from './client';
import { localDate } from '../components/workflow/calendar';
import {
  Task,
  TaskCreateRequest,
  TaskDependency,
  TaskStatus,
  TaskStatusUpdateRequest,
  TaskUpdateRequest,
} from '../types/task';

export const tasksApi = {
  withDependencies: async (workflowId: number, signal?: AbortSignal): Promise<Task[]> => {
    const response = await apiClient.get<Task[]>(`/workflows/${workflowId}/tasks/with-dependencies`, { signal });
    return response.data;
  },

  listByWorkflow: async (workflowId: number, limit: number = 100, offset: number = 0): Promise<Task[]> => {
    const response = await apiClient.get<Task[]>(`/workflows/${workflowId}/tasks`, {
      params: { limit, offset },
    });
    return response.data;
  },

  create: async (workflowId: number, taskData: TaskCreateRequest, signal?: AbortSignal): Promise<Task> => {
    const response = await apiClient.post<Task>(`/workflows/${workflowId}/tasks`, taskData, { signal });
    return response.data;
  },

  update: async (workflowId: number, taskId: number, taskData: TaskUpdateRequest, signal?: AbortSignal): Promise<Task> => {
    const response = await apiClient.patch<Task>(`/workflows/${workflowId}/tasks/${taskId}`, taskData, { signal });
    return response.data;
  },

  updateStatus: async (workflowId: number, taskId: number, status: TaskStatus, signal?: AbortSignal): Promise<Task> => {
    const payload: TaskStatusUpdateRequest = { status, day: localDate() };
    const response = await apiClient.patch<Task>(`/workflows/${workflowId}/tasks/${taskId}/status`, payload, { signal });
    return response.data;
  },

  listDependencies: async (workflowId: number, taskId: number): Promise<TaskDependency[]> => {
    const response = await apiClient.get<TaskDependency[]>(`/workflows/${workflowId}/tasks/${taskId}/dependencies`);
    return response.data;
  },

  addDependency: async (workflowId: number, taskId: number, dependsOnTaskId: number, signal?: AbortSignal): Promise<{ message: string; task_id: number; depends_on_task_id: number }> => {
    const response = await apiClient.post(`/workflows/${workflowId}/tasks/${taskId}/dependencies`, {
      depends_on_task_id: dependsOnTaskId,
    }, { signal });
    return response.data;
  },

  removeDependency: async (workflowId: number, taskId: number, dependsOnTaskId: number): Promise<void> => {
    await apiClient.delete(`/workflows/${workflowId}/tasks/${taskId}/dependencies/${dependsOnTaskId}`);
  },

  delete: async (workflowId: number, taskId: number, signal?: AbortSignal): Promise<void> => {
    await apiClient.delete(`/workflows/${workflowId}/tasks/${taskId}`, { signal });
  },
};
