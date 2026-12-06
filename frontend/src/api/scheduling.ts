import { apiClient } from './client';
import { WorkflowScheduleResponse } from '../types/schedule';

export const schedulingApi = {
  getSchedule: async (workflowId: number, signal?: AbortSignal): Promise<WorkflowScheduleResponse> => {
    const response = await apiClient.post<WorkflowScheduleResponse>(`/workflows/${workflowId}/schedule`, undefined, { signal });
    return response.data;
  },
};
