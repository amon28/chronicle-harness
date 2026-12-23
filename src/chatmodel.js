/**
 * The model a chat's reply uses, from what is set where ('' or missing: not set, or no longer in the list). In this order:
 * - override: asked for this one reply (retry with another model);
 * - speaker: in a group, the speaker's own;
 * - pin: picked by hand in this chat, over its preset or its character's own (decision 303);
 * - preset: the roleplay preset's; own: the character's own;
 * - last: the chat's, while it is not on screen (decision 603). The model selected in the app is the one of the chat on
 *   screen: a scheduled task, a queued message or a resumed reply in another chat went out on it, and that chat kept it;
 * - app: the one selected in the app.
 */
export const chatModelId = ({ override, speaker, pin, preset, own, last, app, onScreen = true }) => override || speaker || pin || preset || own || (!onScreen && last) || app;
