import { api } from './api';

/** Agent-started chats marked «Neu», shown as a count on the Chat button in the dock. */
export const unreadChats = $state({ count: 0 });

export async function refreshUnreadChats(): Promise<void> {
  try {
    unreadChats.count = (await api.unread()).count;
  } catch {
    // Offline or server restarting: keep the last known count.
  }
}
