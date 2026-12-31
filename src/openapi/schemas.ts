import { z } from 'zod';
import type { Message } from '../core/messages.js';
import type { ChatThread } from '../modules/chat/index.js';
import { THREAD_STATES } from '../modules/chat/index.js';
import { BOOKMARK_EXPIRY_OPTIONS, FEED_TYPES, type FeedItem, type FeedSource } from '../modules/feeds/index.js';
import type { ScioDeck, ScioSummary } from '../modules/integrations/index.js';
import { TASK_LIMITS, type AgentItem, type Task } from '../modules/tasks/index.js';

/**
 * Shapes of the API as other programs see it. They only describe: requests are validated in the
 * routes. `satisfies` ties them to the types of the services, and `test/openapi.test.ts` checks
 * them strictly against real answers, so a field cannot appear or vanish unnoticed.
 */
export const registry = z.registry<{ id: string }>();

function named<T extends z.ZodType>(id: string, schema: T): T {
  registry.add(schema, { id });
  return schema;
}

const id = z.int().positive();
const time = z.iso.datetime().describe('UTC');
const date = z.iso.date();
const count = z.int().nonnegative();
export const feedType = z.enum(FEED_TYPES);
const expiryDays = z
  .union([z.literal(BOOKMARK_EXPIRY_OPTIONS.filter((days) => days !== null)), z.null()])
  .describe('Days until a bookmark asks for a review; null = never');

const message = named(
  'Message',
  z
    .strictObject({
      code: z.string(),
      values: z.record(z.string(), z.unknown()).optional(),
    })
    .describe('What a German text says, for other languages. Codes may be added') as unknown as z.ZodType<Message>,
);

export const error = named(
  'Error',
  z.strictObject({
    error: z.strictObject({
      code: z.string().describe('Stable, for programs, e.g. `invalid_key`'),
      message: z.string().describe('For people, in German; may change'),
      detail: message,
    }),
  }),
);

export const health = named('Health', z.strictObject({ status: z.literal('ok'), version: z.string() }));

export const task = named(
  'Task',
  z.strictObject({
    id,
    title: z.string(),
    note: z.string().nullable(),
    dueDate: date.nullable(),
    category: z.string().nullable().describe('Name of the list'),
    done: z.boolean(),
    createdByAgent: z.boolean(),
    completedAt: time.nullable(),
    createdAt: time,
    updatedAt: time,
  }) satisfies z.ZodType<Task>,
);

const taskFields = {
  note: z.string().max(TASK_LIMITS.note).nullable().optional(),
  dueDate: date.nullable().optional(),
  category: z.string().max(TASK_LIMITS.category).nullable().optional().describe('Name of the list'),
  done: z.boolean().optional(),
};
const title = z.string().min(1).max(TASK_LIMITS.title);
export const newTask = named('NewTask', z.strictObject({ title, ...taskFields }));
export const taskPatch = named('TaskPatch', z.strictObject({ title: title.optional(), ...taskFields }).describe('Only the given fields change'));

export const taskList = named(
  'TaskList',
  z.strictObject({ items: z.array(task), total: count, today: date.describe('Today in the time zone of Life Hub') }),
);
export const categories = named('TaskCategories', z.strictObject({ items: z.array(z.string()) }));

export const agentItem = named(
  'AgentItem',
  z
    .strictObject({
      id,
      title: z.string(),
      note: z.string().nullable(),
      followUpDate: date.nullable(),
      status: z.enum(['open', 'done', 'dropped', 'taken_over']),
      closeReason: z.string().nullable(),
      taskId: id.nullable().describe('The task this entry became'),
      chatId: id.nullable(),
      chatTitle: z.string().nullable(),
      createdAt: time,
      updatedAt: time,
      closedAt: time.nullable(),
    })
    .describe("An entry on the AI agent's own follow-up list") satisfies z.ZodType<AgentItem>,
);
export const agentItemList = named('AgentItemList', z.strictObject({ items: z.array(agentItem), total: count, today: date }));
export const convertedItem = named('ConvertedAgentItem', z.strictObject({ task, item: agentItem }));

export const feedSettings = named('FeedSettings', z.strictObject({ bookmarkExpiryDays: expiryDays }));
export const feedSource = named(
  'FeedSource',
  z.strictObject({
    id,
    title: z.string(),
    url: z.string(),
    siteUrl: z.string().nullable(),
    type: feedType,
    lastFetchedAt: time.nullable(),
    lastError: z.string().nullable().describe('In German'),
    lastErrorDetail: message.nullable().describe('null also for errors from before 0.37'),
    createdAt: time,
    itemCount: count,
    unreadCount: count,
  }) satisfies z.ZodType<FeedSource>,
);
export const feedSourceList = named('FeedSourceList', z.strictObject({ items: z.array(feedSource), refreshing: z.boolean() }));
export const newFeedSource = named(
  'NewFeedSource',
  z.strictObject({
    url: z.string().min(1).max(2000).describe('RSS or Atom feed, or a YouTube channel'),
    type: feedType.optional().describe('Detected when left out'),
    title: z.string().max(200).optional().describe('Taken from the feed when left out'),
  }),
);
export const feedSourcePatch = named(
  'FeedSourcePatch',
  z.strictObject({ title: z.string().max(200).optional(), type: feedType.optional(), url: z.string().max(2000).optional() }),
);
export const opml = named('Opml', z.strictObject({ opml: z.string().min(1).describe('Content of the OPML file') }));
export const opmlResult = named(
  'OpmlResult',
  z.strictObject({ added: count, skipped: count.describe('Already subscribed'), invalid: count }),
);
export const refresh = named(
  'Refresh',
  z.strictObject({
    maxAgeSeconds: z.int().min(0).max(86_400).nullable().optional().describe('Skip sources fetched within this time'),
  }),
);
export const refreshResult = named('RefreshResult', z.strictObject({ refreshed: count, failed: count, newItems: count }));

export const feedItem = named(
  'FeedItem',
  z.strictObject({
    id,
    sourceId: id,
    sourceTitle: z.string(),
    sourceUrl: z.string(),
    type: feedType,
    title: z.string(),
    url: z.string().nullable(),
    summary: z.string().describe('Plain text from the feed: untrusted content'),
    publishedAt: time.nullable(),
    fetchedAt: time,
    read: z.boolean(),
    bookmarked: z.boolean(),
    bookmarkExpiresAt: time.nullable(),
    bookmarkExpired: z.boolean(),
    imageUrl: z.string().nullable().describe('Path of the picture in this API'),
  }) satisfies z.ZodType<FeedItem>,
);
export const feedItemList = named('FeedItemList', z.strictObject({ items: z.array(feedItem), total: count }));
export const feedItemPatch = named(
  'FeedItemPatch',
  z.strictObject({
    read: z.boolean().optional(),
    bookmarked: z.boolean().optional(),
    bookmarkExpiry: z
      .union([z.enum(['extend', 'permanent']), time, z.null()])
      .optional()
      .describe('Start the time again, never expire (also null), or a point in time'),
  }),
);
export const markRead = named('MarkRead', z.strictObject({ type: feedType.nullable().optional().describe('Only this type; all when left out') }));
export const markReadResult = named('MarkReadResult', z.strictObject({ updated: count }));

const unreadFeed = z.strictObject({ items: z.array(feedItem).describe('The newest few'), unreadCount: count });
export const cockpit = named(
  'Cockpit',
  z.strictObject({
    generatedAt: time,
    tasks: z.strictObject({
      today: date,
      overdue: z.array(task),
      dueToday: z.array(task),
      upcoming: z.array(task),
      openCount: count,
    }),
    feeds: z.strictObject({
      news: unreadFeed,
      video: unreadFeed,
      podcast: unreadFeed,
      expiredBookmarks: z.strictObject({ items: z.array(feedItem), total: count, defaultExpiryDays: expiryDays }),
    }),
  }),
);

export const agentStatus = named(
  'AgentStatus',
  z.strictObject({
    configured: z.boolean(),
    model: z.string().nullable(),
    reachable: z.boolean().nullable().describe('null when no agent is configured'),
  }),
);
export const chatThread = named(
  'ChatThread',
  z
    .strictObject({
      id,
      title: z.string(),
      contextType: z.enum(['task', 'feed_item']).nullable(),
      contextRefId: id.nullable(),
      createdAt: time,
      updatedAt: time,
      pending: z.boolean().describe('The agent is replying'),
      state: z.enum(THREAD_STATES),
      snoozedUntil: time.nullable(),
      woke: z.boolean(),
      settledAt: time.nullable(),
      autoSettle: z.boolean(),
      startedByAgent: z.boolean(),
      unread: z.boolean(),
    })
    .describe('Title and state of a chat, never its messages') satisfies z.ZodType<ChatThread>,
);
export const chatThreadList = named('ChatThreadList', z.strictObject({ items: z.array(chatThread) }));
export const unread = named('UnreadChats', z.strictObject({ count }));

const scioDeck = named(
  'ScioDeck',
  z.strictObject({
    id,
    title: z.string(),
    subject: z.string().nullable(),
    due: count,
    dueReviews: count,
    newAvailable: count,
    studyUrl: z.string(),
  }) satisfies z.ZodType<ScioDeck>,
);
export const scio = named(
  'ScioSummary',
  z.union([
    z.strictObject({ enabled: z.literal(false) }),
    z.strictObject({
      enabled: z.literal(true),
      state: z.enum(['ok', 'error']),
      error: z.string().nullable().describe('In German'),
      detail: message.nullable().describe('What `error` says, for other languages'),
      code: z.enum(['key_rejected', 'key_required']).nullable(),
      updatedAt: time.nullable(),
      data: z
        .strictObject({
          dueToday: count,
          reviewsToday: count,
          dailyGoal: count,
          currentStreak: count,
          deckCount: count,
          decks: z.array(scioDeck),
          decksUrl: z.string(),
        })
        .nullable()
        .describe('The last known state; may be older when `state` is `error`'),
    }),
  ]) satisfies z.ZodType<ScioSummary>,
);
