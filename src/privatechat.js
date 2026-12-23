// Chats whose words and titles must not show up outside themselves: on the home screen, in a recap, in a notification.
/**
 * Is this chat private (decision 616)? A temporary chat, and a locked one. This is the ONE place that decides it for the
 * recap, the home-screen widget and the read-aloud notification: a new kind of private chat is added here.
 */
export const isPrivateChat = (conv) => !conv || !!conv.temp || !!conv.locked;
