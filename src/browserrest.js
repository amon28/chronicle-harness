// The assistant's hidden browser pages rest (WebView.onPause) half a minute after they were last used, instead of running
// at full speed until the browser is closed after 10 idle minutes. The rules are in BrowserRest.java; here is the switch.
// Off at first: a script the assistant leaves running in a page goes on at about one timer a second once it rests, and
// a site can see that its page is hidden – neither was tried on a phone.
import { nativeBrowser } from './browsercontrol.js';
import { speedSwitch } from './speedswitch.js';

const tell = (on) => nativeBrowser()?.rest?.({ on })?.catch?.(() => {}); // (an app from before does not know it)

export const browserRests = speedSwitch({ id: 'browser-rest', group: 'agents', name: "Let the assistant's hidden browser pages rest when they are not used", on: false, change: tell });

if (browserRests()) tell(true); // Android starts with it off
