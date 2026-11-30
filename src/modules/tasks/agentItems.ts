import { transaction, type Db } from '../../core/db.js';
import { civilToday, isCivilDate, nowIso } from '../../core/time.js';
import type { Task, TaskInput, TaskService } from './service.js';

export const AGENT_ITEM_STATUSES = ['open', 'done', 'dropped', 'taken_over'] as const;
export type AgentItemStatus = (typeof AGENT_ITEM_STATUSES)[number];

/** One entry on the agent's own follow-up list («Agent»). */
export interface AgentItem {
  id: number;
  title: string;
  note: string | null;
  followUpDate: string | null;
  status: AgentItemStatus;
  /** The agent's short reason when it closed the entry as done or dropped. */
  closeReason: string | null;
  /** The user task the entry became («Von dir übernommen»), while that task exists. */
  taskId: number | null;
  /** The chat the entry was created in, while that chat exists. */
  chatId: number | null;
  chatTitle: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

/** Fixed limits against runaway agents; not configurable. */
export const AGENT_ITEM_LIMITS = {
  open: 30,
  perDay: 20,
  tasksPerDay: 10,
  title: 200,
  note: 2000,
  reason: 300,
  keepClosedDays: 30,
};

/** Why the service refused a request; the MCP layer and the routes turn it into a message. */
export type AgentItemRefusal = 'not_found' | 'closed' | 'open_limit' | 'daily_limit' | 'task_daily_limit' | 'invalid_date';

export class AgentItemError extends Error {
  readonly reason: AgentItemRefusal;

  constructor(reason: AgentItemRefusal) {
    super(reason);
    this.reason = reason;
  }
}

export interface AgentItemInput {
  title?: string;
  note?: string | null;
  followUpDate?: string | null;
}

interface AgentItemRow {
  id: number;
  title: string;
  note: string | null;
  follow_up_date: string | null;
  status: AgentItemStatus;
  close_reason: string | null;
  task_id: number | null;
  chat_thread_id: number | null;
  chat_title: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const SELECT = `SELECT a.*, c.title AS chat_title FROM agent_items a LEFT JOIN chat_threads c ON c.id = a.chat_thread_id`;
// Open entries by follow-up date (undated last), then closed ones, most recently closed first.
const ORDER = `ORDER BY a.status != 'open' ASC,
  CASE WHEN a.status = 'open' THEN a.follow_up_date IS NULL END ASC,
  CASE WHEN a.status = 'open' THEN a.follow_up_date END ASC,
  a.closed_at DESC, a.id ASC`;

function toItem(row: AgentItemRow): AgentItem {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    followUpDate: row.follow_up_date,
    status: row.status,
    closeReason: row.close_reason,
    taskId: row.task_id,
    chatId: row.chat_thread_id,
    chatTitle: row.chat_thread_id === null ? null : row.chat_title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
  };
}

function clean(text: string, max: number): string {
  const flat = text.trim();
  return flat.length <= max ? flat : flat.slice(0, max - 1).trimEnd() + '…';
}

/**
 * The agent's follow-up list: the agent creates, updates and closes its entries over MCP;
 * the user strikes them or converts them into tasks. Also creates tasks on the agent's
 * behalf (create only, marked «Vom Agenten»).
 */
export class AgentItemService {
  private readonly db: Db;
  private readonly timeZone: string;
  private readonly tasks: TaskService;

  constructor(db: Db, timeZone: string, tasks: TaskService) {
    this.db = db;
    this.timeZone = timeZone;
    this.tasks = tasks;
  }

  list(filter: { status?: 'open' | 'closed' | 'all'; limit?: number; offset?: number } = {}, now: Date = new Date()): {
    items: AgentItem[];
    total: number;
  } {
    this.purge(now);
    const clause = filter.status === 'open' ? "WHERE a.status = 'open'" : filter.status === 'closed' ? "WHERE a.status != 'open'" : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM agent_items a ${clause}`).get() as { n: number }).n;
    const rows = this.db
      .prepare(`${SELECT} ${clause} ${ORDER} LIMIT ? OFFSET ?`)
      .all(filter.limit ?? 500, filter.offset ?? 0) as unknown as AgentItemRow[];
    return { items: rows.map(toItem), total };
  }

  get(id: number): AgentItem | undefined {
    const row = this.db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as AgentItemRow | undefined;
    return row ? toItem(row) : undefined;
  }

  private require(id: number): AgentItem {
    const item = this.get(id);
    if (!item) throw new AgentItemError('not_found');
    return item;
  }

  private requireOpen(id: number): AgentItem {
    const item = this.require(id);
    if (item.status !== 'open') throw new AgentItemError('closed');
    return item;
  }

  /** Agent: a new entry. `chatId` is the chat whose turn was running, if Life Hub could tell. */
  add(input: { title: string; note?: string | null; followUpDate?: string | null }, chatId?: number, now: Date = new Date()): AgentItem {
    checkDate(input.followUpDate);
    return transaction(this.db, () => {
      this.purge(now);
      const open = (this.db.prepare("SELECT COUNT(*) AS n FROM agent_items WHERE status = 'open'").get() as { n: number }).n;
      if (open >= AGENT_ITEM_LIMITS.open) throw new AgentItemError('open_limit');
      if (this.createdToday('agent_items', '', now) >= AGENT_ITEM_LIMITS.perDay) throw new AgentItemError('daily_limit');
      const at = nowIso(now);
      const chat = chatId !== undefined && this.db.prepare('SELECT id FROM chat_threads WHERE id = ?').get(chatId) ? chatId : null;
      const result = this.db
        .prepare(
          `INSERT INTO agent_items (title, note, follow_up_date, chat_thread_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          clean(input.title, AGENT_ITEM_LIMITS.title),
          input.note?.trim() ? clean(input.note, AGENT_ITEM_LIMITS.note) : null,
          input.followUpDate || null,
          chat,
          at,
          at,
        );
      return this.require(Number(result.lastInsertRowid));
    });
  }

  /** Agent: changes title, note or follow-up date of an open entry. */
  update(id: number, input: AgentItemInput, now: Date = new Date()): AgentItem {
    const item = this.requireOpen(id);
    checkDate(input.followUpDate);
    const title = input.title?.trim() ? clean(input.title, AGENT_ITEM_LIMITS.title) : item.title;
    const note = input.note === undefined ? item.note : input.note?.trim() ? clean(input.note, AGENT_ITEM_LIMITS.note) : null;
    const date = input.followUpDate === undefined ? item.followUpDate : input.followUpDate || null;
    this.db
      .prepare('UPDATE agent_items SET title = ?, note = ?, follow_up_date = ?, updated_at = ? WHERE id = ?')
      .run(title, note, date, nowIso(now), id);
    return this.require(id);
  }

  /** Agent: closes an open entry as done or dropped, with a short reason. */
  close(id: number, status: 'done' | 'dropped', reason: string, now: Date = new Date()): AgentItem {
    this.requireOpen(id);
    const at = nowIso(now);
    this.db
      .prepare('UPDATE agent_items SET status = ?, close_reason = ?, closed_at = ?, updated_at = ? WHERE id = ?')
      .run(status, clean(reason, AGENT_ITEM_LIMITS.reason) || null, at, at, id);
    return this.require(id);
  }

  /** User: strikes an entry for good; the agent sees no trace of it. */
  remove(id: number): void {
    this.require(id);
    this.db.prepare('DELETE FROM agent_items WHERE id = ?').run(id);
  }

  /** User: turns an open entry into a regular task and marks the entry «Von dir übernommen». */
  convert(id: number, input: TaskInput, now: Date = new Date()): { task: Task; item: AgentItem } {
    return transaction(this.db, () => {
      this.requireOpen(id);
      const task = this.tasks.create(input, { now });
      const at = nowIso(now);
      this.db
        .prepare("UPDATE agent_items SET status = 'taken_over', task_id = ?, closed_at = ?, updated_at = ? WHERE id = ?")
        .run(task.id, at, at, id);
      return { task, item: this.require(id) };
    });
  }

  /** Agent: creates a task for the user (create only), marked «Vom Agenten». */
  createTask(input: TaskInput, now: Date = new Date()): Task {
    if (input.dueDate) checkDate(input.dueDate);
    return transaction(this.db, () => {
      if (this.createdToday('tasks', 'AND created_by_agent = 1', now) >= AGENT_ITEM_LIMITS.tasksPerDay) {
        throw new AgentItemError('task_daily_limit');
      }
      return this.tasks.create(input, { byAgent: true, now });
    });
  }

  remainingToday(now: Date = new Date()): { items: number; tasks: number } {
    return {
      items: Math.max(0, AGENT_ITEM_LIMITS.perDay - this.createdToday('agent_items', '', now)),
      tasks: Math.max(0, AGENT_ITEM_LIMITS.tasksPerDay - this.createdToday('tasks', 'AND created_by_agent = 1', now)),
    };
  }

  today(now: Date = new Date()): string {
    return civilToday(this.timeZone, now);
  }

  /** Closed entries disappear 30 days after closing. */
  private purge(now: Date): void {
    const cutoff = new Date(now.getTime() - AGENT_ITEM_LIMITS.keepClosedDays * DAY_MS).toISOString();
    this.db.prepare("DELETE FROM agent_items WHERE status != 'open' AND closed_at < ?").run(cutoff);
  }

  /** Rows created on the current calendar day in the configured time zone. */
  private createdToday(table: 'agent_items' | 'tasks', extra: string, now: Date): number {
    const today = civilToday(this.timeZone, now);
    const since = new Date(now.getTime() - 2 * DAY_MS).toISOString();
    const rows = this.db.prepare(`SELECT created_at FROM ${table} WHERE created_at >= ? ${extra}`).all(since) as unknown as {
      created_at: string;
    }[];
    return rows.filter((row) => civilToday(this.timeZone, new Date(row.created_at)) === today).length;
  }
}

function checkDate(value: string | null | undefined): void {
  if (value && !isCivilDate(value)) throw new AgentItemError('invalid_date');
}
