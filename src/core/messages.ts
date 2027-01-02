/**
 * Every message the server gives to people, in German. Next to the German text the API sends the
 * code and the values, from which the web app makes the text in another language
 * (`web/src/lib/i18n/messages.ts` has every code in English). Texts with values are functions.
 * Codes that were sent or stored once keep their meaning.
 */

/** Names of the fields in a request, as the forms show them. */
const FIELDS = {
  title: 'Titel',
  note: 'Notiz',
  dueDate: 'Fällig',
  category: 'Liste',
  done: 'Erledigt',
  url: 'Adresse',
  opml: 'OPML',
  read: 'Gelesen',
  bookmarked: 'Gemerkt',
  bookmarkExpiry: 'Ablaufdatum',
  maxAge: 'Höchstalter',
  setupCode: 'Einrichtungscode',
  username: 'Benutzername',
  password: 'Passwort',
  currentPassword: 'Bisheriges Passwort',
  newPassword: 'Neues Passwort',
  name: 'Name',
  access: 'Zugriff',
  device: 'Gerät',
  enabled: 'Aktiv',
  apiKey: 'API-Schlüssel',
  pinned: 'Angeheftet',
  settled: 'Erledigt',
  autoSettle: 'Automatisch erledigen',
  snoozedUntil: 'Schlummern bis',
  search: 'Suche',
  message: 'Nachricht',
  async: 'Asynchron',
};
export type Field = keyof typeof FIELDS;

/** What the agent reads as a list. */
const LISTS = {
  tasks_open: 'Offene Aufgaben',
  tasks_done: 'Erledigte Aufgaben',
  tasks_all: 'Aufgaben',
  bookmarks_expired: 'Abgelaufene Lesezeichen',
  agent_items: 'Agent-Liste',
  agent_items_open: 'Offene Agent-Einträge',
  agent_items_closed: 'Abgeschlossene Agent-Einträge',
  chats: 'Chats',
  chats_pinned: 'Angeheftete Chats',
  chats_active: 'Aktive Chats',
  chats_snoozed: 'Schlummernde Chats',
  chats_settled: 'Erledigte Chats',
};
const FEEDS = { all: 'Feeds', news: 'News', video: 'Videos', podcast: 'Podcasts' };
/** `list` is a name the user gave: one of the lists of tasks. */
export type Listing = { what: keyof typeof LISTS; list?: string } | { what: 'feeds'; type: keyof typeof FEEDS; only?: 'unread' | 'bookmarked' };

function listing(value: Listing): string {
  if (value.what !== 'feeds') return value.list ? `${LISTS[value.what]} («${value.list}»)` : LISTS[value.what];
  const only = value.only === 'bookmarked' ? 'Gemerkte ' : value.only === 'unread' ? 'Ungelesene ' : '';
  return only + FEEDS[value.type];
}

const ITEMS = { task: 'Aufgabe', feed_item: 'Feed-Eintrag', chat: 'Chat' };
export type Item = keyof typeof ITEMS;

/** Why an entry of the agent's list or a task was refused. */
const REFUSALS = {
  not_found: 'nicht gefunden',
  closed: 'bereits abgeschlossen',
  open_limit: 'Liste voll',
  daily_limit: 'Tageslimit erreicht',
  task_daily_limit: 'Tageslimit erreicht',
  invalid_date: 'ungültiges Datum',
};
export type Refusal = keyof typeof REFUSALS;

/** Life Hub's own tools, as the agent announces them before they run. */
const TOOLS = {
  list_tasks: 'Aufgaben abfragen',
  get_task: 'Aufgabe lesen',
  list_feed_items: 'Feeds abfragen',
  get_feed_item: 'Feed-Eintrag lesen',
  search: 'In Life Hub suchen',
  list_chats: 'Chats abfragen',
  get_chat: 'Chat lesen',
  search_chats: 'In Chats suchen',
  list_agent_items: 'Agent-Liste abfragen',
  add_agent_item: 'Eintrag merken',
  update_agent_item: 'Eintrag ändern',
  close_agent_item: 'Eintrag abschliessen',
  create_task: 'Aufgabe anlegen',
};
export type Tool = keyof typeof TOOLS;
export const KNOWN_TOOLS = Object.keys(TOOLS) as Tool[];

const APPROVALS = {
  once: 'Freigabe erteilt (einmal)',
  session: 'Freigabe erteilt (Sitzung)',
  deny: 'Freigabe abgelehnt',
  expired: 'Freigabe abgelaufen',
  unanswered: 'Freigabe unbeantwortet',
  overflow: 'Freigabe automatisch abgelehnt (zu viele offen)',
  off: 'Freigabe nötig, in Life Hub ausgeschaltet',
};
export type Approval = keyof typeof APPROVALS;

/** «2 Minuten», «90 Sekunden», «1 Stunde» */
function duration(seconds: number): string {
  if (seconds % 3600 === 0) return seconds === 3600 ? '1 Stunde' : `${seconds / 3600} Stunden`;
  if (seconds % 60 === 0) return seconds === 60 ? '1 Minute' : `${seconds / 60} Minuten`;
  return seconds === 1 ? '1 Sekunde' : `${seconds} Sekunden`;
}

const german = {
  // Requests
  internal: 'Interner Fehler.',
  bad_request: 'Ungültige Anfrage.',
  not_found: 'Not found',
  method_not_allowed: 'Method not allowed',
  payload_too_large: 'Request body too large',
  upload_too_large: 'Datei zu gross.',
  invalid_json: 'Request body is not valid JSON',
  json_required: 'Nur JSON-Anfragen werden akzeptiert.',
  cross_origin: 'Anfrage von fremder Herkunft abgelehnt.',
  invalid_body: 'Ungültige Anfrage.',
  invalid_id: 'Ungültige ID.',
  invalid_limit: 'Ungültiger Parameter «limit».',
  field_missing: ({ field }: { field: Field }) => `Feld «${FIELDS[field]}» fehlt.`,
  field_invalid: ({ field }: { field: Field }) => `Feld «${FIELDS[field]}» ist ungültig.`,
  field_not_valid: ({ field }: { field: Field }) => `Ungültiges Feld «${FIELDS[field]}».`,
  field_too_long: ({ field, max }: { field: Field; max?: number }) => `Feld «${FIELDS[field]}» ist zu lang${max ? ` (max. ${max} Zeichen)` : ''}.`,

  // Account, sessions and keys
  not_signed_in: 'Du bist nicht angemeldet.',
  invalid_key: 'Der API-Schlüssel ist ungültig oder widerrufen.',
  session_required: 'Das geht nur angemeldet, nicht mit einem API-Schlüssel.',
  key_read_only: 'Dieser API-Schlüssel darf nur lesen.',
  password_too_short: ({ min }: { min: number }) => `Das Passwort braucht mindestens ${min} Zeichen.`,
  password_too_long: ({ max }: { max: number }) => `Das Passwort darf höchstens ${max} Zeichen lang sein.`,
  account_exists: 'Es gibt schon ein Konto. Melde dich damit an.',
  invalid_username: 'Der Benutzername braucht 2 bis 32 Zeichen: Buchstaben a–z, Ziffern, Punkt, Binde- oder Unterstrich.',
  invalid_code: 'Der Einrichtungscode stimmt nicht.',
  invalid_credentials: 'Benutzername oder Passwort ist falsch.',
  wrong_password: 'Das bisherige Passwort ist falsch.',
  too_many_attempts: ({ seconds }: { seconds: number }) => `Zu viele Fehlversuche. Versuche es in ${seconds} Sekunden wieder.`,
  too_many_keys: ({ count }: { count: number }) => `Es gibt schon ${count} Schlüssel. Widerrufe zuerst einen, den du nicht mehr brauchst.`,
  oidc_unreachable: 'Der zentrale Login antwortet nicht. Das Passwort funktioniert weiter.',
  oidc_already_linked: 'Es ist schon ein zentraler Login verbunden. Trenne ihn zuerst.',
  key_not_found: 'Diesen Schlüssel gibt es nicht mehr.',

  // Tasks and the agent's list
  task_not_found: 'Aufgabe nicht gefunden.',
  title_missing: 'Titel fehlt.',
  invalid_due_date: 'Fälligkeitsdatum muss im Format JJJJ-MM-TT sein.',
  invalid_status_filter: 'Ungültiger Status-Filter.',
  agent_item_not_found: 'Eintrag nicht gefunden.',
  agent_item_closed: 'Der Eintrag ist bereits abgeschlossen.',
  agent_item_invalid: 'Ungültiger Eintrag.',

  // Feeds
  invalid_type: 'Ungültiger Typ.',
  invalid_expiry_days: 'Ablauf-Frist muss 7, 14, 30 Tage oder «Aus» sein.',
  expiry_needs_bookmark: 'Ablaufdatum kann nur für gemerkte Einträge gesetzt werden.',
  invalid_expiry_date: 'Ungültiges Ablaufdatum.',
  source_not_found: 'Quelle nicht gefunden.',
  item_not_found: 'Eintrag nicht gefunden.',
  image_unavailable: 'Bild nicht verfügbar.',
  duplicate_source: 'Diese Quelle ist bereits abonniert.',
  invalid_url: 'Bitte eine gültige http- oder https-Adresse eingeben.',
  url_credentials: 'Zugangsdaten in Adressen sind nicht erlaubt.',
  invalid_opml: 'Ungültige oder zu grosse OPML-Datei (max. 1 MB, 500 Einträge).',
  youtube_unresolved:
    'YouTube-Kanal konnte nicht automatisch aufgelöst werden. Bitte die RSS-Adresse direkt eintragen: ' +
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC… (Kanal-ID aus der Kanal-Seite unter «Teilen» → «Kanal-ID kopieren»).',
  feed_not_a_feed: 'Kein gültiger RSS- oder Atom-Feed.',
  feed_blocked: 'Adresse nicht erlaubt (privates oder reserviertes Netz).',
  feed_timeout: 'Zeitüberschreitung beim Abrufen.',
  feed_too_large: 'Antwort ist zu gross.',
  feed_redirects: 'Zu viele Weiterleitungen.',
  feed_scheme: 'Nur http- und https-Adressen sind erlaubt.',
  feed_status: ({ status }: { status: number | string }) => `Server antwortete mit Status ${status}.`,
  feed_network: 'Abruf fehlgeschlagen (Netzwerkfehler).',
  feed_failed: 'Abruf fehlgeschlagen.',

  // Connected apps
  app_url_missing: ({ app }: { app: string }) => `Bitte die Adresse von ${app} eintragen.`,
  app_url_first: ({ app }: { app: string }) => `Bitte zuerst die Adresse von ${app} eintragen.`,
  app_url_too_long: ({ max }: { max: number }) => `Die Adresse ist zu lang (max. ${max} Zeichen).`,
  app_url_scheme: 'Die Adresse muss mit http:// oder https:// beginnen.',
  app_url_credentials: 'Zugangsdaten in der Adresse sind nicht erlaubt.',
  app_url_base: ({ app }: { app: string }) => `Bitte nur die Grundadresse von ${app} eintragen.`,
  app_key_invalid: ({ app }: { app: string }) => `Das ist kein gültiger API-Schlüssel. Kopiere ihn in ${app} noch einmal.`,
  app_key_rejected: ({ app }: { app: string }) => `${app} nimmt den Schlüssel nicht mehr an.`,
  app_key_refused: ({ app }: { app: string }) => `${app} nimmt diesen Schlüssel nicht an.`,
  app_key_required: ({ app }: { app: string }) => `${app} verlangt einen API-Schlüssel.`,
  app_timeout: ({ app }: { app: string }) => `${app} antwortet nicht (Zeitüberschreitung).`,
  app_blocked: 'Diese Adresse ist nicht erlaubt.',
  app_too_large: ({ app }: { app: string }) => `Die Antwort von ${app} ist zu gross.`,
  app_unreachable: ({ app }: { app: string }) => `${app} ist nicht erreichbar.`,
  app_not_this: ({ app }: { app: string }) => `Unter dieser Adresse antwortet kein ${app}.`,
  app_status: ({ app, status }: { app: string; status: number }) => `${app} antwortet mit Fehler ${status}.`,

  // Chats
  thread_not_found: 'Chat nicht gefunden.',
  message_not_found: 'Nachricht nicht gefunden.',
  invalid_context: 'Ungültiger Kontext.',
  invalid_snooze: 'Ungültige Schlummerzeit.',
  turn_in_progress: 'Der Agent antwortet noch.',
  no_turn_in_progress: 'Der Agent antwortet gerade nicht.',
  nothing_to_retry: 'Keine Nachricht zum Wiederholen.',
  approval_not_open: 'Diese Freigabe ist nicht mehr offen.',
  approval_answering: 'Die Antwort ist schon unterwegs.',
  invalid_choice: 'Diese Antwort ist hier nicht möglich.',
  empty_file: 'Die Datei ist leer.',
  image_too_large: 'Bild zu gross (max. 5 MB).',
  pdf_too_large: 'PDF zu gross (max. 20 MB).',
  text_too_large: 'Textdatei zu gross (max. 200 KB).',
  text_not_utf8: 'Die Textdatei ist kein gültiger UTF-8-Text.',
  unsupported_file: 'Dateityp nicht unterstützt. Erlaubt sind Bilder (JPEG, PNG, WebP), PDF und Textdateien (txt, md, csv, json).',
  attachment_write_failed: 'Die Datei konnte nicht gespeichert werden.',
  attachment_not_found: 'Anhang nicht gefunden.',
  attachment_gone: 'Ein Anhang ist nicht mehr vorhanden. Bitte erneut anhängen.',
  attachment_sent: 'Der Anhang wurde bereits gesendet.',
  attachment_twice: 'Ein Anhang ist doppelt.',
  too_many_attachments: ({ max }: { max: number }) => `Höchstens ${max} Anhänge pro Nachricht.`,
  attachments_too_large: ({ max }: { max: number }) => `Anhänge zusammen zu gross (max. ${max} MB pro Nachricht).`,

  // Why the agent did not answer; stored with the chat
  agent_not_configured: 'Kein Agent konfiguriert. Bitte AGENT_BASE_URL und AGENT_MODEL setzen.',
  agent_silent: ({ seconds }: { seconds: number }) => `Der Agent hat seit ${duration(seconds)} nichts mehr gesendet.`,
  agent_timeout: 'Der Agent hat nicht rechtzeitig geantwortet.',
  agent_max_duration: ({ seconds }: { seconds: number }) => `Der Agent hat die maximale Dauer von ${duration(seconds)} überschritten.`,
  agent_cancelled: 'Abgebrochen.',
  agent_unreachable: 'Der Agent ist nicht erreichbar.',
  agent_http: ({ status }: { status: number | string }) => `Der Agent hat einen Fehler gemeldet (HTTP ${status}).`,
  agent_invalid: 'Die Antwort des Agenten war ungültig.',
  agent_refused_attachments: ({ status }: { status: number }) =>
    `Der Agent konnte die Anhänge nicht verarbeiten. Vielleicht unterstützt das Modell oder der Agent keine Bilder. (HTTP ${status})`,

  // What the agent did while answering; stored with the reply
  list_reading: (list: Listing) => `${listing(list)} lesen …`,
  list_read: (list: Listing & { count: number }) => `${listing(list)} gelesen (${list.count})`,
  item_reading: ({ item, id }: { item: Item; id: number }) => `${ITEMS[item]} #${id} lesen …`,
  item_read: ({ item, title }: { item: Item; title: string }) => `${ITEMS[item]} «${title}» gelesen`,
  item_missing: ({ item, id }: { item: Item; id: number }) => `${ITEMS[item]} #${id} nicht gefunden`,
  searching: ({ query }: { query: string }) => `Suche nach «${query}» …`,
  searched: ({ query, hits }: { query: string; hits: number }) => `Suche nach «${query}» (${hits} Treffer)`,
  searching_chats: ({ query }: { query: string }) => `Suche in Chats nach «${query}» …`,
  searched_chats: ({ query, hits }: { query: string; hits: number }) => `Suche in Chats nach «${query}» (${hits} Treffer)`,
  noting: ({ title }: { title: string }) => `Merkt sich «${title}» …`,
  noted: ({ title }: { title: string }) => `Merkt sich «${title}»`,
  not_noted: ({ title, reason }: { title: string; reason: Refusal }) => `«${title}» nicht gemerkt (${REFUSALS[reason]})`,
  note_changing: ({ id }: { id: number }) => `Eintrag #${id} ändern …`,
  note_changed: ({ title }: { title: string }) => `Eintrag «${title}» geändert`,
  note_not_changed: ({ id, reason }: { id: number; reason: Refusal }) => `Eintrag #${id} nicht geändert (${REFUSALS[reason]})`,
  note_closing: ({ id }: { id: number }) => `Eintrag #${id} abschliessen …`,
  note_closed: ({ title, status }: { title: string; status: 'done' | 'dropped' }) =>
    `Eintrag «${title}» ${status === 'done' ? 'erledigt' : 'verworfen'}`,
  note_not_closed: ({ id, reason }: { id: number; reason: Refusal }) => `Eintrag #${id} nicht abgeschlossen (${REFUSALS[reason]})`,
  task_creating: ({ title }: { title: string }) => `Aufgabe «${title}» anlegen …`,
  task_created: ({ title }: { title: string }) => `Aufgabe «${title}» angelegt`,
  task_not_created: ({ title, reason }: { title: string; reason: Refusal }) => `Aufgabe «${title}» nicht angelegt (${REFUSALS[reason]})`,
  step_failed: ({ step }: { step: Message }): string => `${germanText(step).replace(/\s*…$/, '')} fehlgeschlagen`,
  tool: ({ tool }: { tool: Tool }) => TOOLS[tool],
  tool_other: ({ tool }: { tool: string }) => `Werkzeug: ${tool}`,
  approval: ({ outcome, subject }: { outcome: Approval; subject?: string }) => `${APPROVALS[outcome]}: ${subject || 'Befehl'}`,
};

type German = typeof german;
export type MessageCode = keyof German;
/** The same codes with the same values in another language. */
export type Messages = { [Code in MessageCode]: German[Code] extends (values: infer Values) => string ? (values: Values) => string : string };
/** Messages without values. */
export type PlainCode = { [Code in MessageCode]: German[Code] extends string ? Code : never }[MessageCode];
type ValueCode = Exclude<MessageCode, PlainCode>;
type Values<Code extends ValueCode> = Parameters<German[Code]>[0];

/** What the API sends next to the German text, and what is stored of it. */
export interface Message {
  code: MessageCode;
  values?: object;
}

export function say(code: PlainCode): Message;
export function say<Code extends ValueCode>(code: Code, values: Values<Code>): Message;
export function say(code: MessageCode, values?: unknown): Message {
  return values ? { code, values } : { code };
}

export function germanText({ code, values }: Message): string {
  const text = german[code] as string | ((values: unknown) => string);
  return typeof text === 'string' ? text : text(values);
}

/** Reads a stored message; undefined for anything else, for example text stored before there were codes. */
export function parseMessage(value: unknown): Message | undefined {
  const { code, values } = (typeof value === 'object' && value !== null ? value : {}) as Partial<Message>;
  if (typeof code !== 'string' || !Object.hasOwn(german, code)) return undefined;
  return typeof values === 'object' && values !== null ? { code, values } : { code };
}
