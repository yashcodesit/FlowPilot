import { apiClient } from './client';
import { WorkflowGenerateRequest, WorkflowGenerationResponse } from '../types/proposal';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export const generationApi = {
  async chat(question: string, context: string, history: ChatTurn[], signal: AbortSignal): Promise<string> {
    const response = await apiClient.post<{ answer: string }>('/workflows/chat', { question, context, history }, {
      signal, timeout: 180000,
    });
    return response.data.answer;
  },
  generate: async (requestData: WorkflowGenerateRequest): Promise<WorkflowGenerationResponse> => {
    // 180s AI generation timeout (accommodates LLM reasoning and generation latency)
    const response = await apiClient.post<WorkflowGenerationResponse>('/workflows/generate', requestData, {
      timeout: 180000,
    });
    return response.data;
  },
};
