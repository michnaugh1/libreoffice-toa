// Open extension dialogs and pass them input via sessionStorage (same origin).
const KEY = 'toa-dialog-input';

export function openDialog(name, input, { title, width, height } = {}) {
  sessionStorage.setItem(KEY, JSON.stringify(input ?? {}));
  return window.cool.dialog.open({ url: `dialogs/${name}.html`, title, width, height });
}

export function takeDialogInput() {
  let v = {};
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    v = raw ? JSON.parse(raw) : {};
  } catch (e) { v = {}; }
  return v;
}
