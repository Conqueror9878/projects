// Turn on push notifications for this device (price alerts arrive even when ChartDesk is closed).
import { $, toast } from "./util.js";

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches;
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function deviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const br = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return `${os}${br ? ` · ${br}` : ""}${standalone() ? " (app)" : ""}`;
}

const keyBytes = (b64u) => {
  const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function initPush() {
  const status = $("#push-status"), btn = $("#push-enable"), test = $("#push-test"), hint = $("#push-hint");
  const show = (text, { button = null, testable = false, note = "" } = {}) => {
    status.textContent = text;
    btn.hidden = !button; if (button) btn.textContent = button;
    test.hidden = !testable;
    hint.hidden = !note; hint.textContent = note;
  };

  if (!supported()) {
    if (isIOS && !standalone()) {
      show("Off · needs the Home Screen app", { note: "On iPhone: tap Share → Add to Home Screen, open ChartDesk from the new icon, then come back here and tap Enable." });
    } else show("Not supported in this browser");
    return;
  }

  let reg;
  try {
    reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  } catch (e) { show(`Unavailable: ${e.message}`); return; }

  let current = null; // this device's subscription, kept up to date by render()
  async function render() {
    const sub = current = await reg.pushManager.getSubscription();
    if (Notification.permission === "denied") show("Blocked", { note: "Notifications are blocked for this site. Allow them in your browser or phone settings, then reload." });
    else if (sub && Notification.permission === "granted") show("On for this device ✓", { button: "Turn off", testable: true });
    else show("Off on this device", { button: "Enable notifications" });
    return sub;
  }

  btn.addEventListener("click", async () => {
    let sub = current;
    if (sub && Notification.permission === "granted") {
      await fetch("/api/push/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
      toast("Notifications turned off for this device");
      return render();
    }
    const permission = await Notification.requestPermission(); // must be the first await in the click (iPhone rule)
    if (permission !== "granted") return render();
    try {
      const { publicKey } = await (await fetch("/api/push/key")).json();
      sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const res = await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON(), device: deviceName() }) });
      if (!res.ok) throw new Error((await res.json()).error);
      toast("Notifications are on. Sending a test…");
      await fetch("/api/push/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    } catch (e) { toast(`Couldn't turn on notifications: ${e.message}`); }
    render();
  });

  test.addEventListener("click", async () => {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return render();
    const r = await (await fetch("/api/push/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) })).json();
    toast(r.sent ? "Test notification sent" : "The push service didn't accept the test. Try Turn off, then Enable again.");
  });

  render();
}
