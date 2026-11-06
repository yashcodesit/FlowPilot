import { apiClient } from './client';
import { WorkflowGenerateRequest, WorkflowGenerationResponse } from '../types/proposal';

export const generationApi = {
  generate: async (requestData: WorkflowGenerateRequest): Promise<WorkflowGenerationResponse> => {
    // 180s AI generation timeout (accommodates LLM reasoning and generation latency)
    const response = await apiClient.post<WorkflowGenerationResponse>('/workflows/generate', requestData, {
      timeout: 180000,
    });
    return response.data;
  },
};
