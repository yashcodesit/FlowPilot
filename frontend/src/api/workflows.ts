import { apiClient } from './client';
import { Workflow, WorkflowCreateRequest, WorkflowUpdateRequest } from '../types/workflow';

export interface DailyPlan {
  items: {
    task_id: number;
    title: string;
    workflow_id: number;
    workflow_title: string;
    due: string;
    overdue: boolean;
    paused: boolean;
  }[];
  unavailable: number;
}

export const workflowsApi = {
  async daily(day: string, signal: AbortSignal) {
    return (await apiClient.get<DailyPlan>('/workflows/daily', { params: { day }, signal })).data;
  },
  summary: async (limit: number, offset: number, signal?: AbortSignal) => {
    const response = await apiClient.get<{
      total: number;
      items: (Workflow & { task_count: number; completed_task_count: number })[];
    }>('/workflows/summary', { params: { limit, offset }, signal });
    return response.data;
  },

  list: async (limit: number = 50, offset: number = 0): Promise<Workflow[]> => {
    const response = await apiClient.get<Workflow[]>('/workflows', {
      params: { limit, offset },
    });
    return response.data;
  },

  getById: async (workflowId: number, signal?: AbortSignal): Promise<Workflow> => {
    const response = await apiClient.get<Workflow>(`/workflows/${workflowId}`, { signal });
    return response.data;
  },

  create: async (data: WorkflowCreateRequest): Promise<Workflow> => {
    const response = await apiClient.post<Workflow>('/workflows', data);
    return response.data;
  },

  update: async (workflowId: number, data: WorkflowUpdateRequest): Promise<Workflow> => {
    const response = await apiClient.patch<Workflow>(`/workflows/${workflowId}`, data);
    return response.data;
  },

  delete: async (workflowId: number): Promise<void> => {
    await apiClient.delete(`/workflows/${workflowId}`);
  },
};
