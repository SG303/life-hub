/** Public interface of the chat module. Other modules import only from here. */
import type { AgentConfig } from '../../config.js';
import type { Db } from '../../core/db.js';
import type { Router } from '../../core/http.js';
import { AgentClient, type FetchLike } from './agent.js';
import { AttachmentStore } from './attachments.js';
import { chatRoutes } from './routes.js';
import { ChatService, type ChatContextProvider } from './service.js';

export type {
  AgentChatHit,
  AgentChatMessage,
  AgentChatSummary,
  AgentPostRefusal,
  ApprovalOutcome,
  ChatApproval,
  ChatContextProvider,
  ChatMessage,
  ChatThread,
  McpToolUpdate,
  ThreadPatch,
  ThreadState,
  ToolTraceStep,
  TurnEvent,
} from './service.js';
export { AGENT_POST_LIMITS, APPROVAL_RECONCILE_MS, MAX_OPEN_APPROVALS, AGENT_READ_LIMITS, AgentPostError, AUTO_SETTLE_DAYS, CHAT_LIMITS, ChatService, THREAD_STATES } from './service.js';
export {
  AgentClient,
  AgentError,
  APPROVAL_CHOICES,
  APPROVAL_LIMITS,
  parseApprovalRequest,
  type AgentContentPart,
  type AgentStreamCallbacks,
  type ApprovalChoice,
} from './agent.js';
export { ATTACHMENT_LIMITS, AttachmentStore, type ChatAttachment } from './attachments.js';
export { CHART_INSTRUCTIONS } from './charts.js';
export { PDF_TEXT_LIMITS, pdfAsText } from './pdf.js';

export interface ChatModule {
  service: ChatService;
  agent: AgentClient;
  routes: Router;
}

export function createChatModule(
  db: Db,
  config: AgentConfig,
  context: ChatContextProvider,
  timeZone: string,
  dataDir: string,
  fetchImpl?: FetchLike,
): ChatModule {
  const agent = new AgentClient(config, fetchImpl);
  const service = new ChatService(db, agent, config, context, timeZone, new AttachmentStore(db, dataDir));
  return { service, agent, routes: chatRoutes(service, agent) };
}
