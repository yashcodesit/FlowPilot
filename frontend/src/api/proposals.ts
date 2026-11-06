import { apiClient } from './client';
import { WorkflowProposal, WorkflowProposalCommitResponse } from '../types/proposal';

export const proposalsApi = {
  commit: async (proposal: WorkflowProposal): Promise<WorkflowProposalCommitResponse> => {
    const response = await apiClient.post<WorkflowProposalCommitResponse>('/workflows/proposals/commit', {
      proposal,
    });
    return response.data;
  },
};
