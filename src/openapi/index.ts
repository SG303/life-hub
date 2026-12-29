import { z } from 'zod';
import type { Router } from '../core/http.js';
import * as s from './schemas.js';

interface Description {
  summary: string;
  description?: string;
  query?: Record<string, z.ZodType>;
  body?: z.ZodType;
  /** Default 200. */
  status?: number;
  /** Left out: an answer without content. */
  response?: z.ZodType | 'image';
}

const flag = (text: string) => z.literal('1').optional().describe(text);
const limit = (fallback: number, max: number) => z.int().min(1).max(max).default(fallback).optional();

/** What the routes do that other programs can use. Their access level comes from the route itself. */
export const DESCRIPTIONS: Record<string, Description> = {
  'GET /api/v1/health': { summary: 'Whether Life Hub is running, and its version', response: s.health },
  'GET /api/v1/openapi.json': { summary: 'This description', response: z.looseObject({}) },
  'GET /api/v1/cockpit': { summary: 'The summary behind «Heute»', response: s.cockpit },

  'GET /api/v1/tasks': {
    summary: 'Tasks, open ones first, by due date',
    query: {
      status: z.enum(['open', 'done', 'all']).default('all').optional(),
      category: z.string().optional().describe('Only this list'),
      q: z.string().max(200).optional().describe('Text in title or note'),
      limit: limit(500, 500),
    },
    response: s.taskList,
  },
  'GET /api/v1/tasks/categories': { summary: 'Names of the lists', response: s.categories },
  'POST /api/v1/tasks': { summary: 'Create a task', body: s.newTask, status: 201, response: s.task },
  'GET /api/v1/tasks/:id': { summary: 'One task', response: s.task },
  'PATCH /api/v1/tasks/:id': { summary: 'Change a task, or tick it off with `done`', body: s.taskPatch, response: s.task },
  'DELETE /api/v1/tasks/:id': { summary: 'Delete a task', status: 204 },

  'GET /api/v1/agent-items': { summary: "The AI agent's follow-up list", response: s.agentItemList },
  'DELETE /api/v1/agent-items/:id': { summary: 'Strike an entry', status: 204 },
  'POST /api/v1/agent-items/:id/convert': {
    summary: 'Turn an open entry into a task',
    body: s.newTask,
    status: 201,
    response: s.convertedItem,
  },

  'GET /api/v1/feeds/settings': { summary: 'Settings for bookmarks', response: s.feedSettings },
  'GET /api/v1/feeds/sources': { summary: 'Subscribed feeds and channels', response: s.feedSourceList },
  'POST /api/v1/feeds/sources': {
    summary: 'Subscribe to a feed or channel',
    description: 'Fetches the feed before answering.',
    body: s.newFeedSource,
    status: 201,
    response: s.feedSource,
  },
  'PATCH /api/v1/feeds/sources/:id': { summary: 'Change a source', body: s.feedSourcePatch, response: s.feedSource },
  'DELETE /api/v1/feeds/sources/:id': { summary: 'Remove a source with its entries', status: 204 },
  'POST /api/v1/feeds/opml': { summary: 'Subscribe to all feeds of an OPML file', body: s.opml, response: s.opmlResult },
  'POST /api/v1/feeds/refresh': { summary: 'Fetch the feeds now', body: s.refresh, response: s.refreshResult },
  'GET /api/v1/feeds/items': {
    summary: 'Entries, newest first',
    query: {
      type: s.feedType.optional(),
      unread: flag('Only unread entries'),
      bookmarked: flag('Only bookmarked entries'),
      expired: flag('Only bookmarks that ask for a review'),
      source: z.int().positive().optional().describe('Only this source'),
      q: z.string().max(200).optional(),
      limit: limit(50, 200),
      offset: z.int().min(0).default(0).optional(),
    },
    response: s.feedItemList,
  },
  'POST /api/v1/feeds/items/mark-read': { summary: 'Mark all entries as read', body: s.markRead, response: s.markReadResult },
  'GET /api/v1/feeds/items/:id': { summary: 'One entry', response: s.feedItem },
  'GET /api/v1/feeds/items/:id/image': { summary: 'Picture of an entry', response: 'image' },
  'PATCH /api/v1/feeds/items/:id': { summary: 'Mark an entry as read or bookmark it', body: s.feedItemPatch, response: s.feedItem },

  'GET /api/v1/chat/status': { summary: 'Whether the AI agent can be reached', response: s.agentStatus },
  'GET /api/v1/chat/threads': { summary: 'Titles and states of the chats', response: s.chatThreadList },
  'GET /api/v1/chat/unread': { summary: 'Number of chats with a new message from the agent', response: s.unread },

  'GET /api/v1/integrations/scio': { summary: 'Due flashcards from Scio', response: s.scio },
};

type Json = Record<string, unknown>;

/**
 * Unknown fields are allowed on both sides: answers may gain fields within v1. The long patterns
 * for dates say nothing that `format` does not.
 */
function plain({ jsonSchema }: { jsonSchema: Json }): void {
  delete jsonSchema.additionalProperties;
  if (jsonSchema.format) delete jsonSchema.pattern;
  if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
}

function inline(schema: z.ZodType): Json {
  const json = z.toJSONSchema(schema, { io: 'input', override: plain }) as Json;
  delete json.$schema;
  return json;
}

const refTo = (id: string) => `#/components/schemas/${id}`;

function content(schema: z.ZodType): Json {
  const id = s.registry.get(schema)?.id;
  return { 'application/json': { schema: id ? { $ref: refTo(id) } : inline(schema) } };
}

/** OpenAPI 3.1 description of every route that a key (or nobody in particular) may use. */
export function describeApi(router: Router): Json {
  const components = z.toJSONSchema(s.registry, { uri: refTo, override: plain }).schemas as Record<string, Json>;
  for (const schema of Object.values(components)) {
    delete schema.$id;
    delete schema.$schema;
  }

  const paths: Record<string, Json> = {};
  for (const { route, access } of router.list()) {
    // Without a level only the web app itself may use a route: not part of the API for others.
    if (!access || access === 'sign-in') continue;
    const doc = DESCRIPTIONS[route];
    if (!doc) throw new Error(`No description for ${route} in src/openapi`);
    const [method, pattern] = route.split(' ') as [string, string];
    const path = pattern.replace(/:(\w+)/g, '{$1}');
    const names = [...pattern.matchAll(/:(\w+)/g)].map((match) => match[1]!);
    const parameters = [
      ...names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'integer', minimum: 1 } })),
      ...Object.entries(doc.query ?? {}).map(([name, schema]) => ({ name, in: 'query', schema: inline(schema) })),
    ];
    const answer =
      doc.response === 'image'
        ? { description: 'The picture', content: { 'image/*': {} } }
        : { description: doc.response ? 'Done' : 'Done, no content', ...(doc.response && { content: content(doc.response) }) };
    paths[path] = {
      ...paths[path],
      [method.toLowerCase()]: {
        tags: [path.split('/')[3]],
        summary: doc.summary,
        ...(doc.description && { description: doc.description }),
        'x-access': access,
        ...(access === 'public' && { security: [] }),
        ...(parameters.length && { parameters }),
        ...(doc.body && { requestBody: { required: true, content: content(doc.body) } }),
        responses: {
          [doc.status ?? 200]: answer,
          ...(access !== 'public' && {
            401: { $ref: '#/components/responses/InvalidKey' },
            ...(access === 'write' && { 403: { $ref: '#/components/responses/KeyReadOnly' } }),
          }),
          default: { $ref: '#/components/responses/Error' },
        },
      },
    };
  }

  const failure = (description: string) => ({ description, content: content(s.error) });
  return {
    openapi: '3.1.0',
    info: {
      title: 'Life Hub',
      version: 'v1',
      description: [
        'The part of the API that other programs can use with an API key («Mehr → API-Schlüssel»).',
        '`x-access` says what a route needs: `read` works with every key, `write` needs a key that may write, `public` needs none.',
        'Everything else (account, keys, settings, chat messages) is reserved for the web app.',
        'Within v1 fields are only added, never removed or renamed: ignore fields you do not know.',
      ].join('\n\n'),
    },
    servers: [{ url: '/', description: 'The address of your Life Hub' }],
    security: [{ apiKey: [] }],
    paths,
    components: {
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'API key, starts with `lifehub_`' } },
      responses: {
        Error: failure('The request failed'),
        InvalidKey: failure('`invalid_key`: the key is wrong or revoked; `not_signed_in`: there is none'),
        KeyReadOnly: failure('`key_read_only`: the key may only read'),
      },
      schemas: components,
    },
  };
}
