import { apiClient } from './client';
import { WorkflowScheduleResponse } from '../types/schedule';

export const schedulingApi = {
  getSchedule: async (workflowId: number): Promise<WorkflowScheduleResponse> => {
    const response = await apiClient.post<WorkflowScheduleResponse>(`/workflows/${workflowId}/schedule`);
    return response.data;
  },
};
