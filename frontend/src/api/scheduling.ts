import { apiClient } from './client';
import type { WorkflowProposal, WorkflowGenerationResponse } from '../types/proposal';
import { CalendarSettings, WorkflowScheduleResponse } from '../types/schedule';

export const schedulingApi = {
  async sample(proposal: WorkflowProposal, signal?: AbortSignal) {
    const response = await apiClient.post<WorkflowGenerationResponse>('/workflows/sample', proposal, { signal });
    return response.data;
  },
  async preview(proposal: WorkflowProposal, signal?: AbortSignal) {
    const response = await apiClient.post<WorkflowGenerationResponse>('/workflows/proposals/preview', proposal, { signal });
    return response.data;
  },
  async adjust(id: number, settings: CalendarSettings, apply: boolean, signal: AbortSignal) {
    const response = await apiClient.post<WorkflowScheduleResponse>('/workflows/' + id + '/schedule', settings, {
      signal, params: { apply },
    });
    return response.data;
  },
  getSchedule: async (workflowId: number, signal?: AbortSignal): Promise<WorkflowScheduleResponse> => {
    const response = await apiClient.post<WorkflowScheduleResponse>(`/workflows/${workflowId}/schedule`, undefined, { signal });
    return response.data;
  },
};
