/** Public interface of the tasks module. Other modules import only from here. */
import type { Db } from '../../core/db.js';
import type { Router } from '../../core/http.js';
import { AgentItemService } from './agentItems.js';
import { agentItemRoutes, taskRoutes } from './routes.js';
import { TaskService } from './service.js';

export type { AgentItem, AgentItemInput, AgentItemRefusal, AgentItemStatus } from './agentItems.js';
export { AGENT_ITEM_LIMITS, AgentItemError, AgentItemService } from './agentItems.js';
export type { Task, TaskFilter, TaskInput, TaskSummary } from './service.js';
export { TASK_LIMITS, TaskService } from './service.js';

export interface TasksModule {
  service: TaskService;
  routes: Router;
  /** The agent's own follow-up list («Agent») and tasks it creates for the user. */
  agentItems: AgentItemService;
  agentItemRoutes: Router;
  /** Summary for the `Heute` cockpit. */
  cockpit: { id: string; summary(now: Date): unknown };
}

export function createTasksModule(db: Db, timeZone: string): TasksModule {
  const service = new TaskService(db, timeZone);
  const agentItems = new AgentItemService(db, timeZone, service);
  return {
    service,
    routes: taskRoutes(service),
    agentItems,
    agentItemRoutes: agentItemRoutes(agentItems),
    cockpit: { id: 'tasks', summary: (now) => service.summary(now) },
  };
}
