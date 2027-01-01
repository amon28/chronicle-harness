// Where a point of the page is on the view that Android sends a touch to (decision 772). Points are counted from the page's
// window (clientX, innerWidth). What shows of that window (the visual viewport) can be smaller and moved: zoomed in, a page
// wider than its window, the keyboard over a page on your screen. The view begins where that part begins, not where the window does.

/**
 * In the page, right before the touch: is the point in the part that shows? If not, that part is moved there; the page's
 * own scroll stays. touch: what the touch reaches is looked at from now on (aim, in pagescript.js).
 * → [left, top]: where the part that shows begins. null: this is not the page that was looked at (another has loaded): no touch then
 */
export const SPOT = (x, y, touch) => `(function(x,y,touch){var v=window.visualViewport,A=window.__ocmAim;if(touch&&!(A&&A.live))return null;if(v&&(x<v.offsetLeft||y<v.offsetTop||x>v.offsetLeft+v.width-1||y>v.offsetTop+v.height-1)){var d=document.createElement('div');
d.style.cssText='all:initial;position:fixed;width:1px;height:1px;pointer-events:none;visibility:hidden;left:'+x+'px;top:'+y+'px';document.documentElement.appendChild(d);
try{d.scrollIntoView({block:'center',inline:'center',behavior:'instant'})}finally{d.remove()}}
if(touch)A.start();return v?[v.offsetLeft,v.offsetTop]:[0,0]})(${Number(x) || 0},${Number(y) || 0},${!!touch})`;

/** In the page, when your own finger is on it before the touch: it is not held back. */
export const REST = 'window.__ocmAim&&window.__ocmAim.live?(window.__ocmAim.rest(),1):0';

/** In the page, for a picture of it. → [left, top] of the part that shows, and the window's [width, height] */
export const WINDOW = '(function(){var v=window.visualViewport;return [v?v.offsetLeft:0,v?v.offsetTop:0,innerWidth,innerHeight]})()';
