<script lang="ts">
  import { untrack } from 'svelte';
  import { fromAction } from 'svelte/attachments';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';
  import SwipeRow from '../components/SwipeRow.svelte';
  import ThreadMenu from '../components/ThreadMenu.svelte';
  import UndoToast from '../components/UndoToast.svelte';
  import { api, ApiError, type ApprovalChoice, type ChatApproval, type ChatAttachment, type ChatContext, type ChatMessage, type ChatSearchHit, type ChatThread, type ToolTraceStep } from '../lib/api';
  import {
    ACCEPT,
    MAX_ATTACHMENTS,
    attachmentKind,
    formatSize,
    jpegName,
    prepareImage,
    sizeError,
    type AttachmentKind,
  } from '../lib/attachments';
  import { readDraft, writeDraft } from '../lib/chatDrafts';
  import { session } from '../lib/session.svelte';
  import type { RequestKind } from '../lib/sessionGate';
  import { copyText } from '../lib/clipboard';
  import { ago } from '../lib/format';
  import { charts } from '../lib/charts';
  import { serverText, tr } from '../lib/i18n/index.svelte';
  import { renderMarkdown } from '../lib/markdown';
  import { lastSeen } from '../lib/lastSeen';
  import { isHeadline, splitQuestion } from '../lib/question';
  import { streamMarkdown } from '../lib/streamWords';
  import { router } from '../lib/router.svelte';
  import { splitExcerpt } from '../lib/searchExcerpt';
  import { wakeLabel } from '../lib/snooze';
  import { threadUndoPatch } from '../lib/swipe';
  import { refreshUnreadChats } from '../lib/unreadChats.svelte';

  const SETTLED_PAGE = 20;
  const MIN_SEARCH = 2;

  let threads = $state<ChatThread[]>(lastSeen.threads ?? []);
  let thread = $state<ChatThread | undefined>();
  let messages = $state<ChatMessage[]>([]);
  let status = $state<{ configured: boolean; model: string | null; reachable: boolean | null } | undefined>(lastSeen.agentStatus);
  let context = $state<(ChatContext & { title: string; text: string }) | undefined>();
  /** Files in the composer: uploading, or uploaded and waiting to be sent with the next message. */
  interface DraftFile {
    key: number;
    name: string;
    kind: AttachmentKind;
    file?: ChatAttachment;
  }
  let draftFiles = $state<DraftFile[]>([]);
  let draftFileSeq = 0;
  let filePicker = $state<HTMLInputElement>();
  let dragging = $state(false);
  /** Threads with a turn in flight from this view, and whether a new thread is being created. */
  let sendingIds = $state<number[]>([]);
  let creating = $state(false);
  let error = $state('');
  let composer = $state<HTMLTextAreaElement>();
  let log = $state<HTMLElement>();
  let menuThread = $state<ChatThread | undefined>();
  let menuInitialView = $state<'main' | 'snooze'>('main');
  let menuOpen = $state(false);
  let openSwipeId = $state<number | null>(null);
  let undo = $state<{ id: number; message: string; onundo: () => Promise<void> } | undefined>();
  let undoSeq = 0;
  let showSnoozed = $state(false);
  let showSettled = $state(false);
  let settledShown = $state(SETTLED_PAGE);
  /** The sent message being edited in the composer; the unsent draft waits in storage meanwhile. */
  let editing = $state<ChatMessage | undefined>();
  /** What was copied last («antwort» id or a code button), to confirm it for a moment. */
  let copiedId = $state<number | undefined>();
  let copyNotice = $state('');
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let search = $state('');
  let hits = $state<{ query: string; items: ChatSearchHit[]; total: number } | undefined>();
  let liveText = $state('');
  let liveSteps = $state<ToolTraceStep[]>([]);
  /** Hermes approval requests of the running turn, oldest first; the first one is shown. */
  let approvals = $state<ChatApproval[]>([]);
  /** Error of the shown approval, tied to its id so it never shows on the next card. */
  let approvalError = $state<{ id: string; message: string } | undefined>();
  /** Bumped to subscribe again to a still pending turn (lost stream, app back in the foreground). */
  let streamEpoch = $state(0);
  /** The thread the live text, steps and approvals belong to. */
  let liveFor: number | undefined;
  let liveTurn = $state<HTMLElement | null>(null);
  /**
   * Scrolling while a reply streams. «anchor» follows the reply only until its start
   * reaches the top and then stands still, so it can be read from the start; «end»
   * follows the end (after «Neuster Text» or scrolling down by hand); «free» means the
   * reader scrolled up and nothing moves until the next turn.
   */
  let follow = $state<'anchor' | 'end' | 'free'>('anchor');
  /** A live turn was anchored since the last send or chat switch: keep the place when it ends. */
  let anchored = false;
  let lastScrollTop = -1;
  let atEnd = $state(true);

  const threadId = $derived(Number(router.params.get('thread')) || undefined);
  /** A message to show, when the chat was opened from a search hit. */
  const targetMessage = $derived(Number(router.params.get('nachricht')) || undefined);
  const contextParam = $derived(router.params.get('kontext'));
  /** On phones the conversation replaces the list (full screen, no dock); wide screens show both. */
  const conversationOpen = $derived(Boolean(threadId || contextParam || router.params.has('neu')));

  /** Unsent text is kept per chat, and separately for a new one. */
  const draftKey = $derived(String(threadId ?? contextParam ?? 'neu'));

  let draft = $derived(readDraft(draftKey));

  // A fresh input replaces a pending draft even if the user types the same text again.
  const pendingDrafts = new SvelteSet<string>();

  function rememberDraft() {
    if (editing) return;
    pendingDrafts.delete(draftKey);
    writeDraft(draftKey, draft);
  }

  const byNewest = (a: string | null, b: string | null) => (b ?? '').localeCompare(a ?? '');
  const pinned = $derived(threads.filter((t) => t.state === 'pinned'));
  const active = $derived(threads.filter((t) => t.state === 'active'));
  const snoozed = $derived(
    threads.filter((t) => t.state === 'snoozed').sort((a, b) => (a.snoozedUntil ?? '').localeCompare(b.snoozedUntil ?? '')),
  );
  const settled = $derived(threads.filter((t) => t.state === 'settled').sort((a, b) => byNewest(a.settledAt, b.settledAt)));
  const sending = $derived(creating || (thread !== undefined && sendingIds.includes(thread.id)));
  const pending = $derived(sending || Boolean(thread?.pending));
  const streamingId = $derived(thread?.pending ? thread.id : undefined);
  const turnFailed = $derived(!pending && messages.at(-1)?.role === 'error');
  const uploading = $derived(draftFiles.some((entry) => !entry.file));
  const canSend = $derived(!pending && !uploading && (Boolean(draft.trim()) || (editing ? editing.attachments.length > 0 : draftFiles.length > 0)));
  const searching = $derived(search.trim().length >= MIN_SEARCH);
  /** Messages below the edited one, beyond its own answer: they are deleted when it is sent. */
  const editDrops = $derived(editing ? messages.filter((message) => message.id > editing!.id && message.role !== 'error').length : 0);

  /** In the background an expired sign-in is no error here: the bar says so. */
  const silent = (e: unknown, kind?: RequestKind) => kind === 'background' && notSignedIn(e);
  const notSignedIn = (e: unknown) => e instanceof ApiError && e.code === 'not_signed_in';

  async function loadThreads(kind?: RequestKind) {
    try {
      threads = (await api.threads(kind)).items;
    } catch (e) {
      if (!silent(e, kind)) error = (e as Error).message;
    }
  }

  // The route is the authority for which thread is shown: results for a thread
  // the user has left in the meantime are dropped.
  async function loadThread(id: number, kind?: RequestKind) {
    try {
      const state = await api.thread(id, kind);
      if (threadId !== id) return;
      thread = state.thread;
      messages = state.messages;
      error = '';
      // Opening a chat that woke from its snooze or that the agent marked «Neu» acknowledges it.
      if (state.thread.woke || state.thread.unread) {
        thread = await api.updateThread(id, {
          ...(state.thread.woke && { snoozedUntil: null }),
          ...(state.thread.unread && { read: true }),
        });
        void loadThreads();
        void refreshUnreadChats();
      }
    } catch (e) {
      if (threadId === id && !silent(e, kind)) error = (e as Error).message;
    }
  }

  /**
   * Subscribes again to a turn that is still running, by itself: after a lost stream or when the app
   * comes back. Without a sign-in it stops here instead of trying for ever, and goes on after the next one.
   */
  function reconnect(id: number) {
    void loadThread(id, 'background').then(() => {
      if (threadId === id && thread?.pending && !session.expired) streamEpoch++;
    });
  }

  $effect(() => {
    if (session.resumed === 0) return;
    untrack(() => {
      void loadThreads('background');
      if (threadId && thread?.pending) reconnect(threadId);
    });
  });

  $effect(() => {
    api.agentStatus().then((s) => (status = lastSeen.agentStatus = s), () => (status = undefined));
  });

  $effect(() => {
    lastSeen.threads = threads;
  });

  $effect(() => {
    const id = threadId;
    resetFollow();
    editing = undefined;
    if (id) {
      // A thread just created by send() is already shown; its reply arrives with the send result.
      if (untrack(() => sendingIds.includes(id) && thread?.id === id)) return;
      void loadThread(id);
    } else {
      thread = undefined;
      messages = [];
    }
  });

  $effect(() => {
    const param = contextParam;
    context = undefined;
    const match = param ? /^(task|feed_item):(\d+)$/.exec(param) : null;
    if (!match) return;
    const ctx: ChatContext = { type: match[1] as ChatContext['type'], id: Number(match[2]) };
    api.context(ctx).then(
      (snapshot) => {
        context = { ...ctx, ...snapshot };
        composer?.focus();
      },
      (e: Error) => (error = e.message),
    );
  });

  // A new chat starts with the cursor in the composer.
  $effect(() => {
    if (router.params.has('neu') && composer) untrack(() => composer!.focus());
  });

  // While a turn is pending on the server (fresh send, retry, reload or returning
  // from another chat), subscribe to its live SSE stream for tokens and tool steps.
  $effect(() => {
    const id = streamingId;
    void streamEpoch;
    // A fresh subscription to the same turn keeps what is shown until its snapshot replaces it.
    if (id === undefined || id !== liveFor) {
      liveText = '';
      liveSteps = [];
      approvals = [];
      approvalError = undefined;
    }
    liveFor = id;
    if (!id) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const stop = api.streamThread(id, {
      onSnapshot(text, steps, open) {
        if (threadId !== id) return;
        liveText = text;
        liveSteps = steps;
        approvals = open;
      },
      onApproval(approval) {
        if (threadId !== id) return;
        const idx = approvals.findIndex((existing) => existing.id === approval.id);
        approvals = idx >= 0 ? approvals.map((existing, i) => (i === idx ? approval : existing)) : [...approvals, approval];
      },
      onApprovalClosed(approvalId) {
        if (threadId !== id) return;
        approvals = approvals.filter((existing) => existing.id !== approvalId);
      },
      onDelta(chunk) {
        if (threadId !== id) return;
        liveText += chunk;
      },
      onTool(step) {
        if (threadId !== id) return;
        const idx = liveSteps.findIndex((existing) => existing.id === step.id);
        if (idx >= 0) liveSteps = liveSteps.map((existing, i) => (i === idx ? step : existing));
        else liveSteps = [...liveSteps, step];
      },
      onDone(state) {
        stop();
        if (threadId === id) {
          thread = state.thread;
          messages = state.messages;
          liveText = '';
          liveSteps = [];
          approvals = [];
        }
        void loadThreads();
      },
      onDisconnect() {
        stop();
        if (threadId !== id) return;
        // A turn that is still running gets a fresh stream (snapshot brings back text, steps and approvals).
        retry = setTimeout(() => {
          if (threadId !== id) return;
          reconnect(id);
        }, 1000);
      },
    });
    return () => {
      clearTimeout(retry);
      stop();
    };
  });

  // The search follows the typing with a short pause; a slow answer to an older text is dropped.
  $effect(() => {
    const query = search.trim();
    if (query.length < MIN_SEARCH) {
      hits = undefined;
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      api.searchChats(query).then(
        (result) => {
          if (!stale) hits = { query, ...result };
        },
        (e: Error) => {
          if (!stale) error = e.message;
        },
      );
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });

  // Opened from a search hit: show that message instead of the end of the chat.
  let shownTarget: string | undefined;
  $effect(() => {
    const id = targetMessage;
    if (!id) {
      shownTarget = undefined;
      return;
    }
    if (!log || thread?.id !== threadId || !messages.length || shownTarget === `${threadId}:${id}`) return;
    const element = log.querySelector<HTMLElement>(`[data-message="${id}"]`);
    if (!element) return;
    shownTarget = `${threadId}:${id}`;
    follow = 'free';
    setScroll(element.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - 10);
    atEnd = isAtEnd();
  });

  function confirmCopy(ok: boolean) {
    copyNotice = ok ? tr.common.copied : '';
    if (!ok) error = tr.chat.copyFailed;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyNotice = '';
      copiedId = undefined;
    }, 2000);
  }

  async function copyReply(message: ChatMessage) {
    const ok = await copyText(message.content);
    copiedId = ok ? message.id : undefined;
    confirmCopy(ok);
  }

  /** Code blocks come from rendered Markdown, so their copy buttons are handled here for the whole log. */
  function copyButtons(node: HTMLElement) {
    const onClick = async (event: MouseEvent) => {
      const button = (event.target as Element).closest('.copy-code');
      const code = button?.parentElement?.querySelector('code')?.textContent;
      if (!button || !code) return;
      const ok = await copyText(code.replace(/\n$/, ''));
      if (ok) {
        button.classList.add('copied');
        setTimeout(() => button.classList.remove('copied'), 2000);
      }
      confirmCopy(ok);
    };
    node.addEventListener('click', onClick);
    return { destroy: () => node.removeEventListener('click', onClick) };
  }

  function startEdit(message: ChatMessage) {
    editing = message;
    draft = splitQuestion(message.content).question;
    error = '';
    // After the text is in the field: cursor at its end, keyboard open.
    setTimeout(() => {
      composer?.focus();
      composer?.setSelectionRange(draft.length, draft.length);
    });
  }

  function stopEdit() {
    editing = undefined;
    draft = readDraft(draftKey);
  }

  async function sendEdit() {
    const target = editing;
    const id = thread?.id;
    if (!target || !id || !canSend) return;
    const content = draft.trim();
    const { context: sentContext } = splitQuestion(target.content);
    sendingIds = [...sendingIds, id];
    resetFollow();
    error = '';
    const before = messages;
    messages = messages
      .filter((message) => message.id <= target.id)
      .map((message) => (message.id === target.id ? { ...message, content: sentContext ? `${content}\n\n---\n${sentContext}` : content } : message));
    stopEdit();
    let failure: Error | undefined;
    try {
      const state = await api.editMessage(id, target.id, content);
      if (threadId === id) {
        thread = state.thread;
        messages = state.messages;
      }
    } catch (e) {
      failure = e as Error;
    } finally {
      sendingIds = sendingIds.filter((other) => other !== id);
      void loadThreads();
    }
    if (failure && threadId === id) {
      // Without a sign-in nothing can be loaded, and nothing has changed either.
      if (notSignedIn(failure)) messages = before;
      else await loadThread(id);
      if (threadId !== id) return;
      // Nothing was changed on the server: back to editing with the new text.
      error = failure.message;
      const still = messages.find((message) => message.id === target.id);
      if (still) {
        startEdit(still);
        draft = content;
      }
    }
  }

  function resetFollow() {
    follow = 'anchor';
    anchored = false;
  }

  function isAtEnd(): boolean {
    return !log || log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  }

  function setScroll(top: number) {
    if (!log) return;
    if (Math.abs(log.scrollTop - top) > 1) log.scrollTop = top;
    lastScrollTop = log.scrollTop;
  }

  function onLogScroll() {
    if (!log) return;
    atEnd = isAtEnd();
    if (Math.abs(log.scrollTop - lastScrollTop) <= 2) return; // our own scroll
    const up = log.scrollTop < lastScrollTop;
    lastScrollTop = log.scrollTop;
    if (!pending) return;
    if (atEnd) follow = 'end';
    else if (up) follow = 'free';
  }

  function jumpToEnd() {
    if (!log) return;
    if (pending) follow = 'end';
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    log.scrollTo({ top: log.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }

  $effect(() => {
    void messages.length;
    void liveText;
    void liveSteps.length;
    void pending;
    if (!log) return;
    const bottom = log.scrollHeight - log.clientHeight;
    if (follow === 'end') setScroll(bottom);
    else if (follow === 'anchor') {
      if (liveTurn) {
        anchored = true;
        const start = liveTurn.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - 10;
        setScroll(Math.max(log.scrollTop, Math.min(bottom, start)));
      } else if (!anchored || turnFailed) setScroll(bottom);
    }
    atEnd = isAtEnd();
  });

  async function addFiles(files: Iterable<File>) {
    error = '';
    for (const picked of files) {
      if (draftFiles.length >= MAX_ATTACHMENTS) {
        error = tr.files.max(MAX_ATTACHMENTS);
        return;
      }
      const kind = attachmentKind(picked);
      if (!kind) {
        error = tr.files.unsupported;
        continue;
      }
      const key = ++draftFileSeq;
      const name = kind === 'image' ? jpegName(picked.name) : picked.name;
      draftFiles = [...draftFiles, { key, name, kind }];
      void uploadDraftFile(key, picked, kind, name);
    }
  }

  async function uploadDraftFile(key: number, picked: File, kind: AttachmentKind, name: string) {
    try {
      const blob = kind === 'image' ? await prepareImage(picked) : picked;
      const tooLarge = sizeError(kind, blob.size);
      if (tooLarge) throw new Error(tooLarge);
      const file = await api.uploadAttachment(blob, name);
      // Removed while it was uploading: drop it on the server too.
      if (!draftFiles.some((entry) => entry.key === key)) {
        void api.discardAttachment(file.id).catch(() => {});
        return;
      }
      draftFiles = draftFiles.map((entry) => (entry.key === key ? { ...entry, file } : entry));
    } catch (e) {
      draftFiles = draftFiles.filter((entry) => entry.key !== key);
      error = tr.files.failed(name, (e as Error).message);
    }
  }

  function removeDraftFile(entry: DraftFile) {
    draftFiles = draftFiles.filter((other) => other.key !== entry.key);
    if (entry.file) void api.discardAttachment(entry.file.id).catch(() => {});
    composer?.focus();
  }

  function pickFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    void addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  function paste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    void addFiles(files);
  }

  function dragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragging = true;
  }

  function drop(event: DragEvent) {
    dragging = false;
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    void addFiles(Array.from(event.dataTransfer.files));
  }

  async function send(event?: SubmitEvent) {
    event?.preventDefault();
    if (editing) return sendEdit();
    const content = draft.trim();
    if (!canSend) return;
    const sentFiles = draftFiles;
    const attachments = sentFiles.map((entry) => entry.file!);
    creating = true;
    resetFollow();
    error = '';
    const ctx = context ? { type: context.type, id: context.id } : undefined;
    let targetId: number | undefined;
    let failure: Error | undefined;
    // Kept until the server has the message: signing in again may come first, and Android may end the app meanwhile.
    const sentDraft = draftKey;
    const sentText = draft;
    pendingDrafts.add(sentDraft);
    try {
      let target = thread;
      if (!target || ctx) {
        target = await api.createThread(ctx);
        sendingIds = [...sendingIds, target.id];
        thread = target;
        messages = [];
        router.go(`/chat?thread=${target.id}`, { replace: true });
      }
      targetId = target.id;
      if (!sendingIds.includes(target.id)) sendingIds = [...sendingIds, target.id];
      creating = false;
      const preview = context ? `${content}\n\n---\n${context.text}` : content;
      messages = [
        ...messages,
        {
          id: -1,
          threadId: target.id,
          role: 'user',
          content: preview,
          detail: null,
          toolTrace: [],
          incomplete: false,
          attachments,
          createdAt: new Date().toISOString(),
        },
      ];
      draft = '';
      draftFiles = [];
      context = undefined;
      const state = await api.startSend(
        target.id,
        content,
        ctx,
        attachments.map((file) => file.id),
      );
      // Storage can also change in another tab or after leaving the view.
      if (pendingDrafts.has(sentDraft) && readDraft(sentDraft) === sentText) writeDraft(sentDraft, '');
      if (threadId === target.id) {
        thread = state.thread;
        messages = state.messages;
      }
    } catch (e) {
      failure = e as Error;
    } finally {
      pendingDrafts.delete(sentDraft);
      creating = false;
      sendingIds = sendingIds.filter((id) => id !== targetId);
      void loadThreads();
    }
    if (failure && (targetId === undefined || targetId === threadId)) {
      error = notSignedIn(failure) ? tr.errors.notSent : failure.message;
      // The message was not taken: give text and files back so they can be sent again.
      messages = messages.filter((message) => message.id !== -1);
      if (!draftFiles.length) draftFiles = sentFiles;
      if (!draft) {
        draft = content;
        rememberDraft();
      }
      if (targetId !== undefined) await loadThread(targetId);
    }
  }

  async function retry() {
    if (!thread) return;
    const id = thread.id;
    sendingIds = [...sendingIds, id];
    resetFollow();
    error = '';
    messages = messages.filter((message) => message.role !== 'error');
    let failure: Error | undefined;
    try {
      const state = await api.startRetry(id);
      if (threadId === id) {
        thread = state.thread;
        messages = state.messages;
      }
    } catch (e) {
      failure = e as Error;
    } finally {
      sendingIds = sendingIds.filter((other) => other !== id);
    }
    if (failure && threadId === id) {
      error = failure.message;
      await loadThread(id);
    }
  }

  async function answerApproval(approval: ChatApproval, choice: ApprovalChoice) {
    const id = thread?.id;
    if (!id || approval.answering) return;
    approvalError = undefined;
    approvals = approvals.map((existing) => (existing.id === approval.id ? { ...existing, answering: true } : existing));
    try {
      await api.answerApproval(id, approval.id, choice);
      if (threadId === id) approvals = approvals.filter((existing) => existing.id !== approval.id);
    } catch (e) {
      if (threadId !== id) return;
      // Expired or already closed: the card goes away (the trace says why). Anything else keeps it for another try.
      const gone = e instanceof ApiError && (e.code === 'approval_expired' || e.code === 'approval_not_found');
      if (gone) {
        approvals = approvals.filter((existing) => existing.id !== approval.id);
        return;
      }
      approvalError = { id: approval.id, message: (e as Error).message };
      // «approval_answering»: another device is answering; the server's events settle the card.
      if (!(e instanceof ApiError && e.code === 'approval_answering')) {
        approvals = approvals.map((existing) => (existing.id === approval.id ? { ...existing, answering: false } : existing));
      }
    }
  }

  // Stops the running turn; the server keeps the partial reply and stores «Abgebrochen.».
  async function cancel() {
    if (!thread?.pending) return;
    const id = thread.id;
    try {
      const state = await api.cancelTurn(id);
      if (threadId === id) {
        thread = state.thread;
        messages = state.messages;
      }
    } catch (e) {
      // The turn may have finished on its own in the meantime; reload either way.
      if (threadId === id) {
        error = (e as Error).message;
        await loadThread(id);
      }
    }
    void loadThreads();
  }

  /** The server names a chat like this until its first message arrives. */
  const UNTITLED = 'Neuer Chat'; // stays German
  const titleOf = (item: ChatThread) => (item.title === UNTITLED ? tr.chat.new : item.title);

  function openMenu(target: ChatThread, view: 'main' | 'snooze' = 'main') {
    openSwipeId = null;
    menuThread = target;
    menuInitialView = view;
    menuOpen = true;
  }

  function applyThreadUpdate(updated: ChatThread) {
    threads = threads.map((t) => (t.id === updated.id ? updated : t));
    if (thread?.id === updated.id) thread = updated;
  }

  function menuChanged(updated: ChatThread) {
    menuOpen = false;
    applyThreadUpdate(updated);
  }

  async function swipeSettle(item: ChatThread) {
    openSwipeId = null;
    error = '';
    const previous = { state: item.state, snoozedUntil: item.snoozedUntil };
    const reactivate = item.state === 'settled';
    try {
      const updated = await api.updateThread(item.id, { settled: !reactivate });
      applyThreadUpdate(updated);
      const token = ++undoSeq;
      undo = {
        id: token,
        message: reactivate ? tr.chat.reactivated : tr.chat.settledNow,
        onundo: async () => {
          try {
            applyThreadUpdate(await api.updateThread(item.id, threadUndoPatch(previous)));
          } catch (e) {
            error = (e as Error).message;
          }
        },
      };
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function swipePatch(item: ChatThread, patch: Parameters<typeof api.updateThread>[1]) {
    openSwipeId = null;
    error = '';
    try {
      applyThreadUpdate(await api.updateThread(item.id, patch));
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function menuDeleted(deleted: ChatThread) {
    menuOpen = false;
    threads = threads.filter((t) => t.id !== deleted.id);
    if (thread?.id === deleted.id) router.go('/chat', { replace: true });
  }

  function rowMeta(item: ChatThread): string {
    if (item.pending) return tr.chat.answering;
    if (item.state === 'snoozed') return tr.chat.until(wakeLabel(item.snoozedUntil!));
    if (item.state === 'settled') return tr.chat.settledAgo(ago(item.settledAt));
    return ago(item.updatedAt);
  }

  function open(event: MouseEvent, path: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    router.go(path);
  }

  // The list stays current when coming back from a conversation.
  $effect(() => {
    openSwipeId = null;
    if (conversationOpen) undo = undefined;
    void loadThreads();
  });

  // Chats the agent started while the app was in the background show up on return.
  $effect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void loadThreads('background');
      // The WebView may have dropped the live stream in the background; a pending turn reconnects.
      const id = threadId;
      if (id && thread?.pending) reconnect(id);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send();
    if (event.key === 'Escape' && editing) stopEdit();
  }
</script>

{#snippet row(item: ChatThread)}
  <SwipeRow
    testid="thread"
    open={openSwipeId === item.id}
    onopen={(isOpen) => (openSwipeId = isOpen ? item.id : openSwipeId === item.id ? null : openSwipeId)}
    right={{
      label: item.state === 'settled' ? tr.chat.activate : tr.chat.settle,
      icon: item.state === 'settled' ? 'undo' : 'check',
      onclick: () => void swipeSettle(item),
    }}
    left={[
      item.state === 'snoozed'
        ? {
            label: tr.chat.wake,
            icon: 'clock',
            tone: 'accent',
            onclick: () => void swipePatch(item, { snoozedUntil: null }),
          }
        : {
            label: tr.chat.snooze,
            icon: 'clock',
            tone: 'accent',
            onclick: () => openMenu(item, 'snooze'),
          },
      {
        label: item.state === 'pinned' ? tr.chat.unpin : tr.chat.pin,
        icon: 'pin',
        tone: 'neutral',
        pressed: item.state === 'pinned',
        filled: item.state === 'pinned',
        onclick: () => void swipePatch(item, { pinned: item.state !== 'pinned' }),
      },
    ]}
  >
    <div class={['row', { current: item.id === thread?.id }]}>
      <a href="/chat?thread={item.id}" onclick={(e) => open(e, `/chat?thread=${item.id}`)}>
        <span class="row-title">{titleOf(item)}</span>
        <span class="meta">
          {#if item.unread}<span class="signal">{tr.chat.unread}</span>{/if}{item.unread ? ', ' : ''}{#if item.woke}<span class="signal">{tr.chat.woke}</span>{/if}{item.woke ? ', ' : ''}{item.startedByAgent ? `${tr.common.byAgent}, ` : ''}<span
            class={{ shimmer: item.pending }}>{rowMeta(item)}</span
          >
        </span>
      </a>
      <button class="icon-button" type="button" onclick={() => openMenu(item)} aria-label={tr.common.actionsFor(titleOf(item))}>
        <Icon name="more" size={20} />
      </button>
    </div>
  </SwipeRow>
{/snippet}

{#snippet excerpt(text: string, query: string)}
  {const part = $derived(splitExcerpt(text, query))}{part.before}{#if part.match}<mark>{part.match}</mark>{/if}{part.after}
{/snippet}

<!-- A sent file opens in a new tab: pictures as a preview, PDFs and text files as a tile with name and size. -->
{#snippet attachmentLink(file: ChatAttachment)}
  <a class="file-link {file.kind}" href={file.url} target="_blank" rel="noopener" title={file.name}>
    {#if file.kind === 'image'}
      <img src={file.url} alt={file.name} loading="lazy" />
    {:else}
      {@render fileTile(file.kind, file.name, formatSize(file.size))}
    {/if}
  </a>
{/snippet}

{#snippet fileTile(kind: AttachmentKind, name: string, meta: string)}
  <span class="file-tile">
    <span class="file-type" aria-hidden="true">{kind === 'pdf' ? 'PDF' : (name.split('.').at(-1) ?? 'TXT').toUpperCase().slice(0, 4)}</span>
    <span class="file-text">
      <span class="file-name">{name}</span>
      <span class="file-meta">{meta}</span>
    </span>
  </span>
{/snippet}

<!-- In the conversation header (`live`), the dot also shows the current turn. -->
{#snippet agentBadge(live: boolean)}
  {#if status}
    <span class="agent-status" data-testid="agent-status">
      <span
        class={[
          'dot',
          {
            up: status.configured && status.reachable,
            off: !status.configured,
            thinking: live && pending && !liveText,
            writing: live && pending && Boolean(liveText),
            failed: live && turnFailed,
          },
        ]}
        aria-hidden="true"
      >
        {#if live}
          <!-- One ripple per tool call; each runs its animation once when it appears. -->
          {#each liveSteps as step (step.id)}<span class="dot-pulse"></span>{/each}
          {#if turnFailed}<span class="dot-pulse warn"></span>{/if}
        {/if}
      </span>
      {status.configured ? status.model : tr.chat.noAgent}
      <span class="visually-hidden">{!status.configured ? '' : `, ${status.reachable ? tr.agent.reachable : tr.agent.unreachable}`}</span>
    </span>
  {/if}
{/snippet}

<div class={['chat', { open: conversationOpen }]}>
  <section class="list-pane" aria-labelledby="h-chat">
    <header class="page-head">
      <h1 id="h-chat">{tr.nav.chat}</h1>
      {@render agentBadge(false)}
    </header>
    <a class="create" href="/chat?neu" onclick={(e) => open(e, '/chat?neu')}><Icon name="plus" size={21} />{tr.chat.new}</a>

    <div class="search" role="search">
      <Icon name="search" size={19} />
      <input
        type="search"
        aria-label={tr.chat.search}
        placeholder={tr.chat.search}
        maxlength="200"
        enterkeyhint="search"
        autocomplete="off"
        bind:value={search}
        onkeydown={(event) => {
          // «Suchen» on the phone keyboard only puts the keyboard away: results are already there.
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') search = '';
        }}
      />
      {#if search}
        <button class="icon-button" type="button" aria-label={tr.chat.clearSearch} onclick={() => (search = '')}><Icon name="close" size={18} /></button>
      {/if}
    </div>

    {#if searching}
      {#if hits}
        <p class="search-count" role="status">
          {hits.total === 0 ? tr.chat.nothingFound(hits.query) : tr.chat.found(hits.total)}
        </p>
        <ul class="list" data-testid="chat-search">
          {#each hits.items as hit (hit.thread.id)}
            {const path = $derived(`/chat?thread=${hit.thread.id}`)}
            <li class="hit">
              <a class="hit-title" href={path} onclick={(e) => open(e, path)}>
                <span class="row-title">{@render excerpt(titleOf(hit.thread), hits.query)}</span>
                <span class="meta">{rowMeta(hit.thread)}</span>
              </a>
              {#each hit.snippets as snippet, index (index)}
                {const target = $derived(`${path}&nachricht=${snippet.messageId}`)}
                <a class="hit-text" href={target} onclick={(e) => open(e, target)}>
                  {#if snippet.role === 'user'}<span class="hit-you">{tr.chat.you}</span>{/if}
                  {@render excerpt(snippet.attachment ? tr.files.match(snippet.attachment.name, snippet.attachment.kind) : snippet.text, hits.query)}
                </a>
              {/each}
            </li>
          {/each}
        </ul>
        {#if hits.total > hits.items.length}
          <p class="search-count">{tr.chat.onlyNewest(hits.items.length)}</p>
        {/if}
      {/if}
    {:else}
      {#if pinned.length}
        <h2 class="group">{tr.chat.pinned}</h2>
        <ul class="list bleed">{#each pinned as item (item.id)}{@render row(item)}{/each}</ul>
      {/if}

      <h2 class="group">{tr.chat.active}</h2>
      {#if active.length}
        <ul class="list bleed">{#each active as item (item.id)}{@render row(item)}{/each}</ul>
      {:else}
        <p class="empty">{tr.chat.noActive}</p>
      {/if}

      {#if snoozed.length}
        <button class="shelf" type="button" aria-expanded={showSnoozed} onclick={() => (showSnoozed = !showSnoozed)}>
          <span class="chevron" aria-hidden="true"><Icon name="next" size={17} /></span>{tr.chat.snoozed} <span class="count">{snoozed.length}</span>
        </button>
        {#if showSnoozed}
          <ul class="list bleed">{#each snoozed as item (item.id)}{@render row(item)}{/each}</ul>
        {/if}
      {/if}

      {#if settled.length}
        <button class="shelf" type="button" aria-expanded={showSettled} onclick={() => (showSettled = !showSettled)}>
          <span class="chevron" aria-hidden="true"><Icon name="next" size={17} /></span>{tr.chat.settled} <span class="count">{settled.length}</span>
        </button>
        {#if showSettled}
          <ul class="list bleed">{#each settled.slice(0, settledShown) as item (item.id)}{@render row(item)}{/each}</ul>
          {#if settled.length > settledShown}
            <button class="button quiet" type="button" onclick={() => (settledShown += SETTLED_PAGE)}>
              {tr.chat.showMore(settled.length - settledShown)}
            </button>
          {/if}
        {/if}
      {/if}
    {/if}
  </section>

  <section class="conversation" aria-label={tr.chat.conversation}>
    <header class="conv-head">
      <a class="icon-button back" href="/chat" onclick={(e) => open(e, '/chat')} aria-label={tr.chat.backToList}>
        <Icon name="back" size={22} />
      </a>
      <div class="conv-title">
        <p class="title">{thread ? titleOf(thread) : tr.chat.new}</p>
        {@render agentBadge(true)}
      </div>
      {#if thread}
        <button class="icon-button" type="button" onclick={() => openMenu(thread!)} aria-label={tr.common.actionsFor(titleOf(thread))}>
          <Icon name="more" size={20} />
        </button>
      {/if}
    </header>

    <div class="log-wrap">
      <div class="log" bind:this={log} onscroll={onLogScroll} {@attach fromAction(copyButtons)} data-testid="chat-log">
        {#each messages as message (message.id)}
          {#if message.role === 'user'}
            {const { question, context: sentContext } = $derived(splitQuestion(message.content))}
            <!-- Your message reads as the headline of the answer below it. -->
            <div class={['turn', { editing: editing?.id === message.id }]} data-message={message.id}>
              {#if question}
                <div class="question">
                  <div class={['message', 'user', { headline: isHeadline(question) }]} data-testid="message-user"><p>{question}</p></div>
                  <button class="icon-button" type="button" disabled={pending} aria-label={tr.chat.editMessage} onclick={() => startEdit(message)}>
                    <Icon name="edit" size={18} />
                  </button>
                </div>
              {/if}
              {#if sentContext}
                <details class="sent-context">
                  <summary><span class="chevron" aria-hidden="true"><Icon name="next" size={15} /></span>{tr.chat.sentContext}</summary>
                  <pre>{sentContext}</pre>
                </details>
              {/if}
              {#if message.attachments.length}
                <ul class={['sent-files', { single: message.attachments.length === 1 }]} aria-label={tr.files.sent} data-testid="message-attachments">
                  {#each message.attachments as file (file.id)}
                    <li>{@render attachmentLink(file)}</li>
                  {/each}
                </ul>
              {/if}
            </div>
          {:else if message.role === 'assistant'}
            <div class="message assistant" data-testid="message-assistant" data-message={message.id} {@attach fromAction(charts, () => message.content)}>
              {#if message.toolTrace.length}
                <details class="tool-trace" data-testid="tool-trace">
                  <summary>
                    <span class="chevron" aria-hidden="true"><Icon name="next" size={15} /></span>
                    {tr.chat.steps(message.toolTrace.length)}
                  </summary>
                  <ul class="tool-list">
                    {#each message.toolTrace as step (step.id)}
                      <li class={['tool-step', { error: step.status === 'error' }]} data-testid="tool-step">
                        <span class="step-dot" aria-hidden="true"></span>
                        <span>{serverText(step.label, step.message)}</span>
                      </li>
                    {/each}
                  </ul>
                </details>
              {/if}
              <!-- Assistant replies go only through the sanitizing renderer (no raw HTML, no images, http(s) links only). -->
              <!-- eslint-disable-next-line svelte/no-at-html-tags -->
              {@html renderMarkdown(message.content)}
              {#if message.incomplete}<p class="incomplete" data-testid="message-incomplete">{tr.chat.incomplete}</p>{/if}
              <button class={['icon-button', 'copy-reply', { done: copiedId === message.id }]} type="button" aria-label={tr.chat.copyReply} onclick={() => copyReply(message)}>
                <Icon name={copiedId === message.id ? 'check' : 'copy'} size={18} />
              </button>
            </div>
          {:else}
            <div class="notice error message-error" role="alert" data-testid="message-error">
              <p>{serverText(message.content, message.detail)}</p>
              {#if message === messages.at(-1)}
                <button class="button" type="button" onclick={retry} disabled={pending}>{tr.common.retry}</button>
              {/if}
            </div>
          {/if}
        {/each}
        {#if pending}
          <div class="live-turn" data-testid="live-turn" bind:this={liveTurn}>
            {#if liveSteps.length}
              <ul class="tool-list live" aria-label={tr.chat.liveSteps} data-testid="live-tool-trace">
                {#each liveSteps as step (step.id)}
                  <li class={['tool-step', { running: step.status === 'running', error: step.status === 'error' }]} data-testid="tool-step">
                    <span class="step-dot" aria-hidden="true"></span>
                    <span>{serverText(step.label, step.message)}</span>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if liveText}
              <!-- streamMarkdown renders through the sanitizing renderer and appends new words so they can fade in. -->
              <div class="message assistant streaming" data-testid="message-assistant-streaming" {@attach fromAction(streamMarkdown, () => liveText)}></div>
            {:else}
              <p class="thinking shimmer" role="status">{approvals.length ? tr.chat.waiting : tr.chat.answering}</p>
            {/if}
          </div>
        {/if}
      </div>
      {#if !atEnd}
        <button class="jump" type="button" onclick={jumpToEnd}><Icon name="down" size={16} />{tr.chat.newest}</button>
      {/if}
    </div>

    <p class="visually-hidden" role="status">{copyNotice}</p>
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}

    <!-- Keyed by id: a new request never reuses the buttons of the previous one. -->
    {#each pending ? approvals.slice(0, 1) : [] as approval (approval.id)}
      <section class="gate" aria-labelledby="gate-title" data-testid="approval">
        <div class="gate-head">
          <h2 id="gate-title">{tr.chat.approval}</h2>
          {#if approvals.length > 1}<span class="gate-count">{tr.chat.approvalCount(approvals.length)}</span>{/if}
        </div>
        {#if approval.description}<p class="gate-why">{approval.description}</p>{/if}
        {#if approval.command}
          <!-- Untrusted text from the agent: plain text only, isolated left-to-right, never Markdown. -->
          <pre class="gate-command" dir="ltr" data-testid="approval-command">{approval.command}</pre>
        {/if}
        {#if !approval.complete}
          <p class="gate-note">{tr.chat.tooLong}</p>
        {/if}
        <div class="gate-actions">
          {#if approval.choices.includes('deny')}
            <button class="button" type="button" disabled={approval.answering} onclick={() => answerApproval(approval, 'deny')}>{tr.chat.deny}</button>
          {/if}
          {#if approval.choices.includes('once')}
            <button class="button" type="button" disabled={approval.answering} onclick={() => answerApproval(approval, 'once')}>{tr.chat.allowOnce}</button>
          {/if}
        </div>
        {#if approval.choices.includes('session')}
          <div class="gate-session">
            <button class="text-action" type="button" disabled={approval.answering} onclick={() => answerApproval(approval, 'session')}>
              {tr.chat.allowSession}
            </button>
            <span>{tr.chat.allowSessionHint}</span>
          </div>
        {/if}
        {#if approval.answering}<p class="gate-status" role="status">{tr.chat.sendingAnswer}</p>{/if}
        {#if approvalError?.id === approval.id}<p class="gate-status error" role="alert">{approvalError.message}</p>{/if}
      </section>
    {/each}

    <form
      class={['composer', { dragging }]}
      onsubmit={send}
      ondragover={dragOver}
      ondragleave={() => (dragging = false)}
      ondrop={drop}
    >
      {#if context}
        <div class="context" data-testid="chat-context">
          <div class="context-head">
            <span>{tr.chat.sending(context.type, context.title)}</span>
            <button
              class="icon-button"
              type="button"
              aria-label={tr.chat.removeContext}
              onclick={() => router.go(thread ? `/chat?thread=${thread.id}` : '/chat?neu', { replace: true })}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          <pre>{context.text}</pre>
        </div>
      {/if}
      {#if editing}
        <div class="context edit-bar" data-testid="edit-bar">
          <div class="context-head">
            <span>{tr.chat.editMessage}</span>
            <button class="icon-button" type="button" aria-label={tr.chat.stopEditing} onclick={stopEdit}><Icon name="close" size={18} /></button>
          </div>
          <p>
            {editDrops > 1 ? tr.chat.editDrops(editDrops) : tr.chat.editAnswers}
          </p>
        </div>
      {:else if draftFiles.length}
        <ul class="draft-files" aria-label={tr.files.chosen} data-testid="draft-attachments">
          {#each draftFiles as entry (entry.key)}
            <li class={['draft-file', entry.kind, { loading: !entry.file }]} data-testid="draft-attachment">
              {#if entry.kind === 'image' && entry.file}
                <img src={entry.file.url} alt={entry.name} />
              {:else}
                {@render fileTile(entry.kind, entry.name, entry.file ? formatSize(entry.file.size) : tr.files.loading)}
              {/if}
              {#if entry.kind === 'image' && !entry.file}<span class="image-loading" role="status">{tr.files.loading}</span>{/if}
              <button class="remove" type="button" aria-label={tr.files.remove(entry.name)} onclick={() => removeDraftFile(entry)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="input-row">
        <input
          class="visually-hidden"
          type="file"
          multiple
          accept={ACCEPT}
          bind:this={filePicker}
          onchange={pickFiles}
          tabindex="-1"
          aria-hidden="true"
          data-testid="file-input"
        />
        <button
          class="icon-button"
          type="button"
          aria-label={tr.files.attach}
          disabled={Boolean(editing) || draftFiles.length >= MAX_ATTACHMENTS}
          onclick={() => filePicker?.click()}
        >
          <Icon name="attach" size={21} />
        </button>
        <label class="visually-hidden" for="chat-input">{tr.chat.message}</label>
        <textarea
          id="chat-input"
          class="input"
          bind:this={composer}
          bind:value={draft}
          onkeydown={keydown}
          oninput={rememberDraft}
          onpaste={paste}
          maxlength="8000"
          rows="1"
          placeholder={context ? tr.chat.ask : tr.chat.message}
        ></textarea>
        {#if pending}
          <button class="send" type="button" onclick={cancel} disabled={!thread?.pending} aria-label={tr.chat.stop}>
            <Icon name="stop" size={20} />
          </button>
        {:else}
          <button class="send" type="submit" disabled={!canSend} aria-label={tr.chat.send}>
            <Icon name="send" size={20} />
          </button>
        {/if}
      </div>
    </form>
  </section>
</div>

<Sheet bind:open={menuOpen} title={menuThread ? titleOf(menuThread) : tr.nav.chat}>
  {#if menuThread}
    <ThreadMenu thread={menuThread} initialView={menuInitialView} onchanged={menuChanged} ondeleted={menuDeleted} />
  {/if}
</Sheet>

{#if undo}
  <UndoToast id={undo.id} message={undo.message} onundo={undo.onundo} ondismiss={() => (undo = undefined)} />
{/if}

<style>
  .agent-status {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--soft);
    font-size: var(--text-s);
  }

  /*
   * Filled olive = reachable, ochre ring = down, grey ring = not configured (as on Heute).
   * In the conversation header the dot also shows the turn («Atem»): it breathes with a
   * soft halo while the agent thinks, sends a thin ring outwards per tool call, turns
   * hollow while the reply streams and fills again when it is done. Filled is an inset
   * shadow as wide as the radius, so filled and hollow blend into each other.
   */
  .dot {
    position: relative;
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    box-shadow: inset 0 0 0 2px var(--warn);
    transition: box-shadow 0.45s ease;
  }

  .dot.up {
    box-shadow: inset 0 0 0 0.3rem var(--accent);
  }

  .dot.off {
    box-shadow: inset 0 0 0 2px var(--soft);
  }

  .dot::before {
    content: '';
    position: absolute;
    inset: -0.32rem;
    border-radius: 50%;
    background: var(--accent);
    opacity: 0;
    scale: 0.5;
    pointer-events: none;
  }

  .dot.thinking {
    animation: dot-breathe 2.6s ease-in-out infinite;
  }

  .dot.thinking::before {
    animation: dot-halo 2.6s ease-in-out infinite;
  }

  .dot.writing {
    box-shadow: inset 0 0 0 1.6px var(--accent);
  }

  .dot.writing::before {
    animation: dot-halo-out 0.5s ease-out;
  }

  .dot.failed {
    box-shadow: inset 0 0 0 2px var(--warn);
  }

  .dot-pulse {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    opacity: 0;
    pointer-events: none;
    box-shadow: 0 0 0 1.5px var(--accent);
    animation: dot-ripple 0.95s ease-out;
  }

  .dot-pulse.warn {
    box-shadow: 0 0 0 1.5px var(--warn);
    animation-duration: 1.2s;
  }

  @keyframes dot-breathe {
    0%,
    100% {
      scale: 1;
    }
    50% {
      scale: 1.2;
    }
  }

  @keyframes dot-halo {
    0%,
    100% {
      opacity: 0;
      scale: 0.5;
    }
    50% {
      opacity: 0.24;
      scale: 1;
    }
  }

  @keyframes dot-halo-out {
    from {
      opacity: 0.2;
    }
    to {
      opacity: 0;
    }
  }

  @keyframes dot-ripple {
    from {
      opacity: 0.85;
      scale: 1;
    }
    to {
      opacity: 0;
      scale: 3.4;
    }
  }

  .group {
    margin: 1.4rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
    font-weight: 400;
    letter-spacing: 0;
  }

  .page-head + .create + .group {
    margin-top: 0;
  }

  .row {
    display: flex;
    align-items: center;
    margin-inline: var(--gutter);
    border-bottom: 1px solid var(--line);
  }

  .row > .icon-button {
    margin-right: -0.7rem;
  }

  .row a {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 0.1rem;
    padding: 0.85rem 0;
    text-decoration: none;
  }

  .row-title {
    font-weight: 500;
    line-height: 1.36;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .row.current .row-title,
  .signal {
    color: var(--accent);
    font-weight: 600;
  }

  /* The search reads as the first line of the list, not as a box above it. */
  .search {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 3.25rem;
    border-bottom: 1px solid var(--line);
    color: var(--soft);
  }

  .search:focus-within {
    border-bottom-color: var(--accent);
  }

  .search input {
    flex: 1;
    min-width: 0;
    min-height: 3rem;
    padding: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--ink);
    font-size: max(0.9375rem, 16px);
    appearance: none;
  }

  .search input::placeholder {
    color: var(--soft);
    opacity: 1;
  }

  .search input::-webkit-search-cancel-button {
    display: none;
  }

  .search .icon-button {
    margin-right: -0.7rem;
  }

  .search-count {
    margin: 0.9rem 0 0.2rem;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .hit {
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--line);
  }

  .hit a {
    display: block;
    text-decoration: none;
  }

  .hit .hit-title {
    display: grid;
    gap: 0.1rem;
    padding: 0.2rem 0;
  }

  .hit-text {
    padding: 0.55rem 0 0.55rem 0.85rem;
    border-left: 2px solid var(--line);
    color: var(--soft);
    font-size: var(--text-s);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .hit-text + .hit-text {
    margin-top: 0.4rem;
  }

  .hit-you {
    font-weight: 600;
  }

  mark {
    border-radius: 3px;
    background: var(--accent-wash);
    color: var(--ink);
    font-weight: 600;
  }

  .shelf {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    min-height: 3.25rem;
    padding: 0;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: none;
    color: var(--soft);
    font-size: 0.875rem;
    cursor: pointer;
  }

  .list + .shelf,
  .empty + .shelf {
    margin-top: 1.25rem;
  }

  .chevron {
    display: inline-flex;
    transition: transform 120ms ease-out;
  }

  .shelf[aria-expanded='true'] .chevron,
  details[open] > summary .chevron {
    transform: rotate(90deg);
  }

  .conversation {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .conv-head {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 3.75rem;
    padding: 0.3rem 0.5rem;
    border-bottom: 1px solid var(--line);
  }

  .conv-title {
    flex: 1;
    min-width: 0;
  }

  .conv-title .title {
    margin: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .log-wrap {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .log {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.75rem;
    align-content: start;
    min-height: 0;
    overflow-y: auto;
    padding: 1.5rem var(--gutter) 2rem;
  }

  /* «Neuster Text»: shown while part of the conversation lies below the visible area. */
  .jump {
    position: absolute;
    left: 50%;
    bottom: 0.6rem;
    translate: -50% 0;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.75rem;
    padding: 0.3rem 1rem 0.3rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
    font-size: var(--text-s);
    font-weight: 600;
    cursor: pointer;
  }

  .jump :global(svg) {
    color: var(--accent);
  }

  .message {
    max-width: 46rem;
    overflow-wrap: anywhere;
  }

  /* No bubbles: a question opens a section, the reply is its article. */
  .turn {
    display: grid;
    gap: 0.5rem;
    max-width: 46rem;
  }

  .turn:not(:first-child) {
    margin-top: 1.35rem;
    padding-top: 1.6rem;
    border-top: 1px solid var(--line);
  }

  .question {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.25rem;
  }

  /* The pencil sits on the first line of the question, its hit area reaches into the gutter. */
  .question .icon-button {
    margin: -0.6rem -0.7rem -0.6rem 0;
  }

  .turn.editing .message.user {
    color: var(--accent);
  }

  .message.user p {
    margin: 0;
    font-weight: 600;
    white-space: pre-wrap;
  }

  .message.user.headline p {
    font-size: 1.3125rem;
    letter-spacing: -0.04em;
    line-height: 1.24;
  }

  .sent-context summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
    color: var(--soft);
    font-size: var(--text-s);
    cursor: pointer;
    list-style: none;
  }

  .sent-context summary::-webkit-details-marker {
    display: none;
  }

  .sent-context pre {
    margin: 0;
    padding: 0.75rem 0.85rem;
    max-height: 14rem;
    overflow: auto;
    border-radius: var(--radius-s);
    background: var(--surface);
    color: var(--soft);
    font-family: var(--font);
    font-size: var(--text-s);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .message.assistant {
    font-size: 0.9375rem;
    line-height: 1.62;
  }

  .message.assistant .incomplete {
    margin: 0.4rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .copy-reply {
    margin: 0.2rem 0 0 -0.75rem;
  }

  .copy-reply.done,
  .message.assistant :global(.copy-code.copied) {
    color: var(--accent);
  }

  .message.assistant :global(.code-block) {
    position: relative;
    margin: 0.85rem 0;
  }

  .message.assistant :global(.code-block pre) {
    margin: 0;
    padding-right: 3rem;
  }

  .message.assistant :global(.copy-code) {
    position: absolute;
    top: 0;
    right: 0;
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-s);
    background: var(--surface);
    color: var(--soft);
    cursor: pointer;
  }

  .message.assistant :global(.copy-code:hover) {
    color: var(--ink);
  }

  .message.assistant :global(.copy-code:not(.copied) .copy-done),
  .message.assistant :global(.copy-code.copied .copy-idle) {
    display: none;
  }

  /* Soft streaming («Wortweise»): new words fade in (lib/streamWords.ts) and a thin olive line marks where the agent writes. */
  .streaming :global(.w.fresh) {
    animation: word-in 0.55s ease-out both;
  }

  .streaming > :global(:is(p, pre, blockquote, h1, h2, h3, h4, h5, h6):last-child)::after,
  .streaming > :global(:is(ul, ol):last-child) > :global(li:last-child)::after {
    content: '';
    display: inline-block;
    width: 2px;
    height: 1.1em;
    margin-left: 2px;
    vertical-align: -0.18em;
    border-radius: 1px;
    background: var(--accent);
  }

  @keyframes word-in {
    from {
      opacity: 0;
    }
  }

  /* Without motion: the dot stays still but every state reads as a still image; words appear at once. */
  @media (prefers-reduced-motion: reduce) {
    .dot,
    .dot::before,
    .streaming :global(.w.fresh) {
      animation: none;
      transition: none;
    }

    .shimmer {
      animation: none;
      background: none;
      color: var(--soft);
    }

    .dot.thinking::before {
      opacity: 0.22;
      scale: 0.85;
    }

    .dot-pulse {
      display: none;
    }
  }

  .live-turn {
    display: grid;
    gap: 0.45rem;
    justify-items: start;
  }

  .tool-trace {
    color: var(--soft);
    font-size: var(--text-s);
  }

  .tool-trace summary {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
    cursor: pointer;
    list-style: none;
  }

  .tool-trace summary::-webkit-details-marker {
    display: none;
  }

  .tool-list {
    display: grid;
    gap: 0.35rem;
    margin: 0 0 0.75rem;
    padding: 0;
    list-style: none;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .tool-list.live {
    margin: 0;
    padding: 0;
  }

  .tool-step {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .step-dot {
    flex: none;
    width: 0.4rem;
    height: 0.4rem;
    border-radius: 50%;
    background: var(--accent);
  }

  .tool-step.running .step-dot {
    animation: step-pulse 1.1s ease-in-out infinite;
  }

  .tool-step.error {
    color: var(--warn);
  }

  .tool-step.error .step-dot {
    background: var(--warn);
  }

  @keyframes step-pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.3;
    }
  }

  .message.assistant :global(p) {
    margin: 0.85rem 0;
  }

  .message.assistant > :global(:first-child),
  .message.assistant > :global(details + *) {
    margin-top: 0;
  }

  .message.assistant :global(:is(h1, h2, h3, h4, h5, h6)) {
    margin: 1.6rem 0 0.5rem;
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }

  .message.assistant :global(:is(ul, ol)) {
    margin: 0.6rem 0;
    padding-left: 1.7rem;
  }

  .message.assistant :global(li) {
    padding: 0.15rem 0;
  }

  .message.assistant :global(li)::marker {
    color: var(--accent);
  }

  .message.assistant :global(ul > li)::marker {
    content: '–  ';
  }

  .message.assistant :global(a) {
    text-decoration-color: var(--accent);
    text-decoration-thickness: 2px;
    text-underline-offset: 4px;
  }

  .message.assistant :global(:is(code, pre)) {
    font-family: var(--font);
    font-size: 0.875rem;
  }

  .message.assistant :global(:not(pre) > code) {
    padding: 0.1rem 0.3rem;
    border-radius: 4px;
    background: var(--surface-2);
  }

  .message.assistant :global(hr) {
    margin: 1.4rem 0;
    border: 0;
    border-top: 1px solid var(--line);
  }

  .message.assistant :global(blockquote) {
    margin: 0.85rem 0;
    padding-left: 1.4rem;
    color: var(--soft);
  }

  .message.assistant :global(pre) {
    overflow-x: auto;
    padding: 0.75rem 0.85rem;
    border-radius: var(--radius-s);
    background: var(--surface);
    line-height: 1.5;
  }

  .message.assistant :global(.table-wrap) {
    overflow-x: auto;
    margin: 0.6rem 0;
    padding: 0.35rem 0.6rem;
    border-radius: var(--radius-s);
    background: var(--surface);
  }

  .message.assistant :global(.chart-card .table-wrap) {
    padding: 0;
    background: none;
  }

  .message.assistant :global(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-s);
  }

  .message.assistant :global(:is(th, td)) {
    padding: 0.35rem 0.5rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    white-space: nowrap;
  }

  .message.assistant :global(th) {
    color: var(--soft);
    font-size: 0.8rem;
    font-weight: 600;
  }

  .message.assistant :global(tr:last-child td) {
    border-bottom: 0;
  }

  .message.assistant :global(:is(th, td):is(.n, .align-right)) {
    text-align: right;
  }

  .message.assistant :global(:is(th, td).align-center) {
    text-align: center;
  }

  .message-error p {
    margin: 0 0 0.5rem;
  }

  .thinking {
    margin: 0;
    color: var(--soft);
  }

  /* «Agent antwortet …» stays the same text; a soft olive light runs through it while the agent works. */
  .shimmer {
    color: transparent;
    background: linear-gradient(100deg, var(--soft) 0 40%, var(--accent) 50%, var(--soft) 60% 100%);
    background-size: 250% 100%;
    background-clip: text;
    animation: shimmer 2.2s linear infinite;
  }

  @keyframes shimmer {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -150% 0;
    }
  }

  /* An open approval sits between the conversation and the composer, so a long reply never hides it. */
  .gate {
    display: grid;
    gap: 0.6rem;
    max-height: 70dvh;
    overflow-y: auto;
    padding: 1.1rem var(--gutter) 0.4rem;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  /* One panel with the composer below it. */
  .gate + .composer {
    border-top: 0;
  }

  .gate-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .gate h2 {
    margin: 0;
    font-size: var(--text-row);
    line-height: 1.3;
  }

  .gate-count {
    flex: none;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .gate-why,
  .gate-note,
  .gate-status {
    margin: 0;
    font-size: var(--text-s);
  }

  .gate-why {
    color: var(--soft);
  }

  .gate-note,
  .gate-status.error {
    color: var(--warn);
  }

  .gate-command {
    margin: 0;
    max-height: 9.5rem;
    overflow: auto;
    padding: 0.75rem 0.85rem;
    border-radius: var(--radius-s);
    background: var(--bg);
    font-family: var(--font);
    font-size: var(--text-s);
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    unicode-bidi: isolate;
  }

  .gate-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }

  .gate-actions .button {
    padding-inline: 0.5rem;
  }

  .gate-session {
    display: grid;
    justify-items: start;
    font-size: var(--text-s);
    color: var(--soft);
  }

  .gate-status {
    color: var(--soft);
  }

  .composer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.4rem;
    padding: 0.5rem 0.6rem calc(0.6rem + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  .input-row {
    display: flex;
    align-items: flex-end;
    gap: 0.25rem;
  }

  .input-row .icon-button {
    height: 3rem;
  }

  .input-row textarea {
    flex: 1;
    min-height: 3rem;
    max-height: 9rem;
    padding: 0.7rem 0.25rem;
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
    resize: none;
    field-sizing: content;
  }

  .input-row textarea::placeholder {
    color: var(--soft);
    opacity: 1;
  }

  .send {
    display: grid;
    flex: none;
    place-items: center;
    width: 3rem;
    height: 3rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--fill);
    color: var(--fill-on);
    cursor: pointer;
  }

  .send:disabled {
    background: var(--surface-2);
    color: var(--soft);
    cursor: default;
  }

  .composer.dragging {
    outline: 2px dashed var(--accent);
    outline-offset: -2px;
  }

  .sent-files {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .file-link {
    display: block;
    text-decoration: none;
  }

  .file-link img {
    display: block;
    width: 7.5rem;
    height: 7.5rem;
    border-radius: var(--radius-s);
    background: var(--surface-2);
    object-fit: cover;
  }

  .sent-files.single .file-link img {
    width: 14rem;
    height: auto;
    max-height: 18rem;
  }

  .file-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: var(--radius-m);
  }

  .file-tile {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    max-width: 17rem;
    padding: 0.5rem 0.85rem 0.5rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-s);
  }

  .file-type {
    flex: none;
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 5px;
    background: var(--surface-2);
    color: var(--soft);
    font-size: var(--text-xs);
    font-weight: 600;
  }

  .file-text {
    display: grid;
    min-width: 0;
    line-height: 1.25;
  }

  .file-name {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-meta {
    color: var(--soft);
    font-size: var(--text-s);
  }

  .draft-files {
    display: flex;
    gap: 0.6rem;
    margin: 0;
    padding: 0.4rem 0.4rem 0.1rem;
    overflow-x: auto;
    list-style: none;
  }

  .draft-file {
    position: relative;
    flex: none;
  }

  .draft-file img,
  .draft-file.image.loading {
    display: block;
    width: 4.5rem;
    height: 4.5rem;
    border-radius: var(--radius-s);
    background: var(--surface-2);
    object-fit: cover;
  }

  .draft-file .file-tile {
    height: 4.5rem;
    max-width: 13rem;
    border-radius: var(--radius-s);
    background: var(--surface-2);
  }

  .draft-file.loading {
    animation: step-pulse 1.4s ease-in-out infinite;
  }

  .image-loading {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--soft);
    font-size: 0.75rem;
  }

  .remove {
    position: absolute;
    top: -0.4rem;
    right: -0.4rem;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    padding: 0;
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--ink);
    color: var(--surface);
    cursor: pointer;
  }

  /* A larger invisible hit area for fingers. */
  .remove::before {
    content: '';
    position: absolute;
    inset: -0.5rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .draft-file.loading {
      animation: none;
      opacity: 0.6;
    }
  }

  .context {
    padding: 0 0.4rem 0.5rem 0.65rem;
    border-bottom: 1px solid var(--line);
  }

  .context-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: var(--text-s);
    font-weight: 600;
  }

  .context pre {
    margin: 0;
    max-height: 7rem;
    overflow: auto;
    font-family: var(--font);
    font-size: 0.75rem;
    color: var(--soft);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .edit-bar p {
    margin: 0;
    color: var(--soft);
    font-size: var(--text-s);
  }

  /* Phones: the list, or one conversation filling the screen with the composer at the bottom. */
  @media (max-width: 899px) {
    .chat:not(.open) .conversation,
    .chat.open .list-pane {
      display: none;
    }

    .chat.open .conversation {
      position: fixed;
      inset: 0;
      z-index: 6;
      padding-top: env(safe-area-inset-top, 0px);
      background: var(--bg);
    }

    .conversation > .notice {
      margin: 0.5rem var(--gutter);
    }

    :global(main):has(.chat:not(.open)) {
      padding-bottom: calc(var(--dock-space) + 4rem + env(safe-area-inset-bottom, 0px));
    }
  }

  /* Wide screens: list and conversation side by side; the dock stays. */
  @media (min-width: 900px) {
    .chat {
      display: grid;
      grid-template-columns: 21rem minmax(0, 1fr);
      gap: 2.5rem;
      align-items: start;
    }

    .list-pane {
      max-height: calc(100dvh - var(--dock-height) - 2.5rem);
      overflow-y: auto;
      padding-right: 1.25rem;
    }

    .create {
      margin-bottom: 1.25rem;
    }

    .conversation {
      position: sticky;
      top: 1.5rem;
      height: calc(100dvh - var(--dock-height) - 2.5rem);
      border: 1px solid var(--line);
      border-radius: var(--radius-m);
      overflow: hidden;
    }

    .conv-title {
      padding-left: 0.75rem;
    }

    .back {
      display: none;
    }
  }
</style>
