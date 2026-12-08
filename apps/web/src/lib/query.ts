import { QueryClient } from '@tanstack/svelte-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err: any) => count < 1 && !(err?.status >= 400 && err?.status < 500),
      refetchOnWindowFocus: false
    }
  }
});

export const qk = {
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  context: (id: string) => ['project-context', id] as const,
  evaluations: (projectId: string) => ['evaluations', projectId] as const,
  /** Unterschlüssel von evaluations: Invalidierung der Liste trifft die Übersicht mit */
  evaluationOverview: (projectId: string) => ['evaluations', projectId, 'overview'] as const,
  evaluation: (id: string) => ['evaluation', id] as const,
  members: (id: string) => ['members', id] as const,
  roles: ['roles'] as const,
  invitations: ['invitations'] as const,
  shareLinks: ['share-links'] as const,
  renders: (evalId: string) => ['renders', evalId] as const,
  renderQuota: () => ['renderQuota'] as const,
  sessions: ['sessions'] as const,
  plans: ['plans'] as const,
  subscriptions: ['subscriptions'] as const,
  layers: (projectId: string) => ['layers', projectId] as const,
  chat: (projectId: string) => ['chat', projectId] as const
};
