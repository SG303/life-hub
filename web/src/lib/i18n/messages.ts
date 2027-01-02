import type { Approval, Field, Item, Listing, Message, Messages, Refusal, Tool } from '../../../../src/core/messages';

/**
 * The messages of the server in English, by their codes. The German texts come from the server
 * itself (`src/core/messages.ts`), so only their type is needed here.
 */

const fields: Record<Field, string> = {
  title: 'Title',
  note: 'Note',
  dueDate: 'Due',
  category: 'List',
  done: 'Done',
  url: 'Address',
  opml: 'OPML',
  read: 'Read',
  bookmarked: 'Bookmarked',
  bookmarkExpiry: 'Expiry date',
  maxAge: 'Maximum age',
  setupCode: 'Setup code',
  username: 'User name',
  password: 'Password',
  currentPassword: 'Current password',
  newPassword: 'New password',
  name: 'Name',
  access: 'Access',
  device: 'Device',
  enabled: 'On',
  apiKey: 'API key',
  pinned: 'Pinned',
  settled: 'Done',
  autoSettle: 'Done automatically',
  snoozedUntil: 'Snoozed until',
  search: 'Search',
  message: 'Message',
  async: 'Asynchronous',
};

const lists: Record<Exclude<Listing['what'], 'feeds'>, string> = {
  tasks_open: 'open tasks',
  tasks_done: 'done tasks',
  tasks_all: 'tasks',
  bookmarks_expired: 'expired bookmarks',
  agent_items: 'the agent’s list',
  agent_items_open: 'open entries of the agent’s list',
  agent_items_closed: 'closed entries of the agent’s list',
  chats: 'chats',
  chats_pinned: 'pinned chats',
  chats_active: 'active chats',
  chats_snoozed: 'snoozed chats',
  chats_settled: 'done chats',
};
const feeds = { all: 'feeds', news: 'news', video: 'videos', podcast: 'podcasts' };

/** «open tasks (“Home”)», «unread news» */
function listing(value: Listing): string {
  if (value.what !== 'feeds') return value.list ? `${lists[value.what]} (“${value.list}”)` : lists[value.what];
  return (value.only ? `${value.only} ` : '') + feeds[value.type];
}

const items: Record<Item, string> = { task: 'task', feed_item: 'feed entry', chat: 'chat' };
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const refusals: Record<Refusal, string> = {
  not_found: 'not found',
  closed: 'already closed',
  open_limit: 'list is full',
  daily_limit: 'daily limit reached',
  task_daily_limit: 'daily limit reached',
  invalid_date: 'invalid date',
};

const tools: Record<Tool, string> = {
  list_tasks: 'Look up tasks',
  get_task: 'Read a task',
  list_feed_items: 'Look up feeds',
  get_feed_item: 'Read a feed entry',
  search: 'Search in Life Hub',
  list_chats: 'Look up chats',
  get_chat: 'Read a chat',
  search_chats: 'Search in chats',
  list_agent_items: 'Look up the agent’s list',
  add_agent_item: 'Note an entry',
  update_agent_item: 'Change an entry',
  close_agent_item: 'Close an entry',
  create_task: 'Create a task',
};

const approvals: Record<Approval, string> = {
  once: 'Approved (once)',
  session: 'Approved (session)',
  deny: 'Denied',
  expired: 'Approval expired',
  unanswered: 'Approval not answered',
  overflow: 'Denied automatically (too many open)',
  off: 'Approval needed, turned off in Life Hub',
};

function duration(seconds: number): string {
  const [n, unit] = seconds % 3600 === 0 ? [seconds / 3600, 'hour'] : seconds % 60 === 0 ? [seconds / 60, 'minute'] : [seconds, 'second'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
const hits = (n: number) => `${n} ${n === 1 ? 'result' : 'results'}`;

const english: Messages = {
  internal: 'Internal error.',
  bad_request: 'Invalid request.',
  not_found: 'Not found',
  method_not_allowed: 'Method not allowed',
  payload_too_large: 'Request body too large',
  upload_too_large: 'File too large.',
  invalid_json: 'Request body is not valid JSON',
  json_required: 'Only JSON requests are accepted.',
  cross_origin: 'Request from another origin refused.',
  invalid_body: 'Invalid request.',
  invalid_id: 'Invalid ID.',
  invalid_limit: 'Invalid parameter “limit”.',
  field_missing: ({ field }) => `“${fields[field]}” is missing.`,
  field_invalid: ({ field }) => `“${fields[field]}” is not valid.`,
  field_not_valid: ({ field }) => `“${fields[field]}” is not valid.`,
  field_too_long: ({ field, max }) => `“${fields[field]}” is too long${max ? ` (max. ${max} characters)` : ''}.`,

  not_signed_in: 'You are not signed in.',
  invalid_key: 'The API key is wrong or revoked.',
  session_required: 'This only works when signed in, not with an API key.',
  key_read_only: 'This API key may only read.',
  password_too_short: ({ min }) => `The password needs at least ${min} characters.`,
  password_too_long: ({ max }) => `The password can have at most ${max} characters.`,
  account_exists: 'There is already an account. Sign in with it.',
  invalid_username: 'The user name needs 2 to 32 characters: letters a–z, digits, dot, hyphen or underscore.',
  invalid_code: 'The setup code is wrong.',
  invalid_credentials: 'Wrong user name or password.',
  wrong_password: 'The current password is wrong.',
  too_many_attempts: ({ seconds }) => `Too many failed attempts. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
  too_many_keys: ({ count }) => `There are already ${count} keys. First revoke one you no longer need.`,
  oidc_unreachable: 'The central sign-in does not answer. Your password still works.',
  oidc_already_linked: 'A central sign-in is already connected. Disconnect it first.',
  key_not_found: 'This key no longer exists.',

  task_not_found: 'Task not found.',
  title_missing: 'The title is missing.',
  invalid_due_date: 'The due date must have the format YYYY-MM-DD.',
  invalid_status_filter: 'Invalid status filter.',
  agent_item_not_found: 'Entry not found.',
  agent_item_closed: 'The entry is already closed.',
  agent_item_invalid: 'Invalid entry.',

  invalid_type: 'Invalid type.',
  invalid_expiry_days: 'The expiry must be 7, 14 or 30 days or “Off”.',
  expiry_needs_bookmark: 'Only bookmarked entries can have an expiry date.',
  invalid_expiry_date: 'Invalid expiry date.',
  source_not_found: 'Source not found.',
  item_not_found: 'Entry not found.',
  image_unavailable: 'Picture not available.',
  duplicate_source: 'You already subscribe to this source.',
  invalid_url: 'Please enter a valid http or https address.',
  url_credentials: 'Addresses must not contain a user name or password.',
  invalid_opml: 'The OPML file is invalid or too large (max. 1 MB, 500 entries).',
  youtube_unresolved:
    'The YouTube channel could not be found automatically. Please enter the RSS address yourself: ' +
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC… (the channel ID is on the channel page under “Share” → “Copy channel ID”).',
  feed_not_a_feed: 'Not a valid RSS or Atom feed.',
  feed_blocked: 'Address not allowed (private or reserved network).',
  feed_timeout: 'Fetching took too long.',
  feed_too_large: 'The answer is too large.',
  feed_redirects: 'Too many redirects.',
  feed_scheme: 'Only http and https addresses are allowed.',
  feed_status: ({ status }) => `The server answered with status ${status}.`,
  feed_network: 'Fetching failed (network error).',
  feed_failed: 'Fetching failed.',

  app_url_missing: ({ app }) => `Please enter the address of ${app}.`,
  app_url_first: ({ app }) => `Please enter the address of ${app} first.`,
  app_url_too_long: ({ max }) => `The address is too long (max. ${max} characters).`,
  app_url_scheme: 'The address must start with http:// or https://.',
  app_url_credentials: 'The address must not contain a user name or password.',
  app_url_base: ({ app }) => `Please enter only the base address of ${app}.`,
  app_key_invalid: ({ app }) => `This is not a valid API key. Copy it again in ${app}.`,
  app_key_rejected: ({ app }) => `${app} no longer accepts the key.`,
  app_key_refused: ({ app }) => `${app} does not accept this key.`,
  app_key_required: ({ app }) => `${app} asks for an API key.`,
  app_timeout: ({ app }) => `${app} does not answer (timeout).`,
  app_blocked: 'This address is not allowed.',
  app_too_large: ({ app }) => `The answer from ${app} is too large.`,
  app_unreachable: ({ app }) => `${app} cannot be reached.`,
  app_not_this: ({ app }) => `There is no ${app} at this address.`,
  app_status: ({ app, status }) => `${app} answered with error ${status}.`,

  thread_not_found: 'Chat not found.',
  message_not_found: 'Message not found.',
  invalid_context: 'Invalid context.',
  invalid_snooze: 'Invalid snooze time.',
  turn_in_progress: 'The agent is still replying.',
  no_turn_in_progress: 'The agent is not replying right now.',
  nothing_to_retry: 'There is no message to try again.',
  approval_not_open: 'This approval is no longer open.',
  approval_answering: 'The answer is already on its way.',
  invalid_choice: 'This answer is not possible here.',
  empty_file: 'The file is empty.',
  image_too_large: 'Picture too large (max. 5 MB).',
  pdf_too_large: 'PDF too large (max. 20 MB).',
  text_too_large: 'Text file too large (max. 200 KB).',
  text_not_utf8: 'The text file is not valid UTF-8 text.',
  unsupported_file: 'File type not supported. Allowed are pictures (JPEG, PNG, WebP), PDF and text files (txt, md, csv, json).',
  attachment_write_failed: 'The file could not be saved.',
  attachment_not_found: 'Attachment not found.',
  attachment_gone: 'An attachment is no longer there. Please attach it again.',
  attachment_sent: 'The attachment has already been sent.',
  attachment_twice: 'An attachment is there twice.',
  too_many_attachments: ({ max }) => `At most ${max} attachments per message.`,
  attachments_too_large: ({ max }) => `Attachments too large together (max. ${max} MB per message).`,

  agent_not_configured: 'No agent configured. Please set AGENT_BASE_URL and AGENT_MODEL.',
  agent_silent: ({ seconds }) => `The agent has sent nothing for ${duration(seconds)}.`,
  agent_timeout: 'The agent did not reply in time.',
  agent_max_duration: ({ seconds }) => `The agent took longer than the maximum of ${duration(seconds)}.`,
  agent_cancelled: 'Stopped.',
  agent_unreachable: 'The agent cannot be reached.',
  agent_http: ({ status }) => `The agent reported an error (HTTP ${status}).`,
  agent_invalid: 'The reply of the agent was not valid.',
  agent_refused_attachments: ({ status }) =>
    `The agent could not process the attachments. The model or the agent may not support pictures. (HTTP ${status})`,

  list_reading: (list) => `Reading ${listing(list)} …`,
  list_read: (list) => `Read ${listing(list)} (${list.count})`,
  item_reading: ({ item, id }) => `Reading ${items[item]} #${id} …`,
  item_read: ({ item, title }) => `Read ${items[item]} “${title}”`,
  item_missing: ({ item, id }) => `${upper(items[item])} #${id} not found`,
  searching: ({ query }) => `Searching for “${query}” …`,
  searched: ({ query, hits: n }) => `Searched for “${query}” (${hits(n)})`,
  searching_chats: ({ query }) => `Searching chats for “${query}” …`,
  searched_chats: ({ query, hits: n }) => `Searched chats for “${query}” (${hits(n)})`,
  noting: ({ title }) => `Noting “${title}” …`,
  noted: ({ title }) => `Noted “${title}”`,
  not_noted: ({ title, reason }) => `“${title}” not noted (${refusals[reason]})`,
  note_changing: ({ id }) => `Changing entry #${id} …`,
  note_changed: ({ title }) => `Changed entry “${title}”`,
  note_not_changed: ({ id, reason }) => `Entry #${id} not changed (${refusals[reason]})`,
  note_closing: ({ id }) => `Closing entry #${id} …`,
  note_closed: ({ title, status }) => `Entry “${title}” ${status === 'done' ? 'done' : 'dropped'}`,
  note_not_closed: ({ id, reason }) => `Entry #${id} not closed (${refusals[reason]})`,
  task_creating: ({ title }) => `Creating task “${title}” …`,
  task_created: ({ title }) => `Created task “${title}”`,
  task_not_created: ({ title, reason }) => `Task “${title}” not created (${refusals[reason]})`,
  step_failed: ({ step }) => `${englishText(step)?.replace(/\s*…$/, '')} failed`,
  tool: ({ tool }) => tools[tool],
  tool_other: ({ tool }) => `Tool: ${tool}`,
  approval: ({ outcome, subject }) => `${approvals[outcome]}: ${subject || 'command'}`,
};

/** Undefined for a code this page does not know yet, because the server is newer. */
export function englishText({ code, values }: Message): string | undefined {
  if (!Object.hasOwn(english, code)) return undefined;
  const text = english[code] as string | ((values: unknown) => string);
  return typeof text === 'string' ? text : text(values);
}
