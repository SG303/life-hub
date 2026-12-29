import type { AgentItem, BatzenSummary, ChatThread, Cockpit, ScioSummary, Task } from './api';

/**
 * What Heute, Aufgaben and Chat showed last. Coming back to a view starts with this instead of
 * an empty page while the current state loads. Lives only as long as the page.
 */
export const lastSeen: {
  cockpit?: Cockpit;
  agentStatus?: { configured: boolean; model: string | null; reachable: boolean | null };
  scio?: ScioSummary;
  batzen?: BatzenSummary;
  /** The unfiltered list of open tasks. */
  tasks?: { items: Task[]; categories: string[]; agentItems: AgentItem[]; today: string };
  threads?: ChatThread[];
} = {};
