import { apiClient } from './client';
import { Workflow, WorkflowCreateRequest, WorkflowUpdateRequest } from '../types/workflow';

export const workflowsApi = {
  list: async (limit: number = 50, offset: number = 0): Promise<Workflow[]> => {
    const response = await apiClient.get<Workflow[]>('/workflows', {
      params: { limit, offset },
    });
    return response.data;
  },

  getById: async (workflowId: number): Promise<Workflow> => {
    const response = await apiClient.get<Workflow>(`/workflows/${workflowId}`);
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
