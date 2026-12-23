// Editor menu (site database mode): texts with history, own account, editors and activity.
// Loaded on demand from the overlay. Rendered in a shadow root, so the site's CSS cannot reach it,
// and built with textContent only: no value from the server is ever parsed as HTML.
import {
  describeActivity,
  filterTexts,
  formatDate,
  groupByPage,
  lengthLabel,
  type MenuActivity,
  type MenuText,
} from "./menu-format.js";
import { menuMessages as m } from "./messages.js";
import { groupKey, qrPath, recoveryFile } from "./two-factor.js";

type Account = {
  email: string;
  role: "owner" | "editor";
  recoveryCodesLeft: number;
  previousLogin: { at: string; ip: string | null } | null;
};

type Editor = {
  id: string;
  email: string;
  role: "owner" | "editor";
  twoFactor: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  disabledAt: string | null;
};

type Overview = {
  account: Account;
  texts: MenuText[];
  editors?: Editor[];
  activity?: MenuActivity[];
  selfId?: string;
};

type Version = {
  id: string;
  value: string;
  isDefault: boolean;
  imported?: boolean;
  email: string | null;
  createdAt: string;
};

type Answer<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

export type MenuOptions = {
  apiBase: string;
  /** Called after closing; `changed` is true when a text was saved, so the page can reload. */
  onClose: (changed: boolean) => void;
};

const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; }
.backdrop { position: fixed; inset: 0; z-index: 2147483646; background: rgba(15, 15, 17, .35); }
.panel {
  position: fixed; top: 0; right: 0; bottom: 0; z-index: 2147483647;
  width: min(460px, 100vw); display: flex; flex-direction: column;
  background: #fbfbf8; color: #1d1d1f; box-shadow: -12px 0 40px rgba(0,0,0,.18);
  font: 400 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
header { display: flex; align-items: center; gap: 10px; padding: 16px 18px; border-bottom: 1px solid #e6e4dc; }
.mark { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; background: #2f5d50; color: #fff; font-weight: 700; }
.who { flex: 1; min-width: 0; }
.who strong { display: block; font-size: 15px; }
.who span { display: block; color: #5f6368; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { font: inherit; cursor: pointer; }
.icon { width: 34px; height: 34px; border: 0; border-radius: 8px; background: transparent; color: #1d1d1f; font-size: 20px; line-height: 1; }
.icon:hover { background: #eeede6; }
[role="tablist"] { display: flex; gap: 4px; padding: 8px 12px 0; border-bottom: 1px solid #e6e4dc; overflow-x: auto; }
[role="tab"] { padding: 8px 10px; border: 0; border-bottom: 2px solid transparent; background: none; color: #5f6368; font-weight: 600; white-space: nowrap; }
[role="tab"][aria-selected="true"] { color: #2f5d50; border-bottom-color: #2f5d50; }
.body { flex: 1; overflow-y: auto; padding: 16px 18px 32px; display: grid; align-content: start; gap: 14px; }
h3 { margin: 6px 0 0; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: #8a8d91; }
h4 { margin: 0; font-size: 15px; }
p { margin: 0; }
.muted { color: #5f6368; font-size: 13px; }
.warn { color: #8c4a00; }
input, textarea, select {
  width: 100%; font: inherit; color: inherit; background: #fff; border: 1px solid #d6d4cb; border-radius: 8px; padding: 8px 10px;
}
textarea { min-height: 96px; resize: vertical; }
input:focus, textarea:focus, select:focus { outline: none; border-color: #2f5d50; box-shadow: 0 0 0 3px rgba(47,93,80,.18); }
label { display: grid; gap: 4px; font-weight: 600; font-size: 13px; }
.list { display: grid; gap: 6px; }
.item { border: 1px solid #e6e4dc; border-radius: 10px; background: #fff; }
.item > button.row { width: 100%; display: grid; gap: 2px; padding: 10px 12px; text-align: left; border: 0; background: none; color: inherit; border-radius: 10px; }
.item > button.row:hover { background: #f6f5f0; }
.row .title { display: flex; gap: 8px; align-items: center; font-weight: 600; }
.row .preview { color: #5f6368; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: pre-line; }
.badge { padding: 1px 7px; border-radius: 99px; background: #e5efe9; color: #2f5d50; font-size: 11px; font-weight: 700; }
.badge.alert { background: #fdecea; color: #8c1d18; }
.badge.gray { background: #eeede6; color: #5f6368; }
.detail { display: grid; gap: 10px; padding: 0 12px 12px; }
code { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: #5f6368; word-break: break-all; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.primary, .secondary { height: 36px; padding: 0 14px; border-radius: 8px; font-weight: 600; }
.primary { border: 0; background: #2f5d50; color: #fff; }
.primary:hover { background: #264c41; }
.secondary { border: 1px solid #c9d6d1; background: #fff; color: #2f5d50; }
.danger { border-color: #f0c2bd; color: #8c1d18; }
button:disabled { opacity: .55; cursor: default; }
.counter { font-variant-numeric: tabular-nums; color: #5f6368; font-size: 12px; }
.counter.over { color: #8c1d18; font-weight: 700; }
.message { padding: 8px 10px; border-radius: 8px; background: #e5efe9; color: #1f4a3d; }
.message.error { background: #fdecea; color: #8c1d18; }
.secret { display: grid; gap: 8px; padding: 12px; border-radius: 10px; background: #f4f3ee; }
.secret code { font-size: 14px; color: #1d1d1f; }
.qr { width: 184px; height: 184px; justify-self: center; border-radius: 8px; }
.versions { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.versions li { display: grid; gap: 4px; padding: 8px 10px; border-radius: 8px; background: #f6f5f0; }
.versions .value { white-space: pre-line; }
.card { display: grid; gap: 10px; padding: 14px; border: 1px solid #e6e4dc; border-radius: 12px; background: #fff; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; }
dt { color: #5f6368; }
dd { margin: 0; }
.detail.top { padding-top: 12px; }
.editor-head { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-weight: 600; }
.activity { display: grid; gap: 2px; padding: 8px 0; border-bottom: 1px solid #eeede6; }
`;

/** Creates an element with attributes and children; text children become text nodes. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | ((event: Event) => void)> = {},
  ...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value === "function") element.addEventListener(name.slice(2), value);
    else if (value === true) element.setAttribute(name, "");
    else if (value !== false) element.setAttribute(name, value);
  }
  for (const child of children) {
    if (child === null || child === false) continue;
    element.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return element;
}

export function openMenu({ apiBase, onClose }: MenuOptions): void {
  const host = h("div", { "data-stilus-overlay": "menu" });
  const shadow = host.attachShadow({ mode: "open" });
  const style = h("style");
  style.textContent = STYLES;
  const previousFocus = document.activeElement as HTMLElement | null;
  let changed = false;
  let overview: Overview | null = null;
  let tab: "texts" | "account" | "editors" | "activity" = "texts";
  let query = "";
  let openKey: string | null = null;

  const who = h("div", { class: "who" }, h("strong", {}, "Stilus"), h("span", {}, m.loading));
  const tabs = h("div", { role: "tablist", "aria-label": m.sections });
  const body = h("div", { class: "body" });
  const panel = h(
    "aside",
    { class: "panel", role: "dialog", "aria-modal": "true", "aria-label": m.title },
    h(
      "header",
      {},
      h("span", { class: "mark", "aria-hidden": "true" }, "S"),
      who,
      h("button", { class: "icon", type: "button", "aria-label": m.close, onclick: close }, "×"),
    ),
    tabs,
    body,
  );
  shadow.append(style, h("div", { class: "backdrop", onclick: close }), panel);
  document.body.append(host);

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") close();
  }
  document.addEventListener("keydown", onKey, true);

  function close() {
    document.removeEventListener("keydown", onKey, true);
    host.remove();
    previousFocus?.focus();
    onClose(changed);
  }

  async function call<T>(path: string, payload: unknown = {}): Promise<Answer<T>> {
    try {
      const response = await fetch(`${apiBase}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "same-origin",
      });
      const data = (await response.json().catch(() => ({}))) as T & {
        error?: { message?: string };
      };
      if (response.status === 401 || response.status === 429) {
        // Session gone (or ended for safety): back to the login.
        window.setTimeout(() => window.location.reload(), 1500);
      }
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          message: data.error?.message ?? m.genericError,
        };
      }
      return { ok: true, data };
    } catch {
      return { ok: false, status: 0, message: m.genericError };
    }
  }

  const message = (text: string, error = false) =>
    h("p", { class: error ? "message error" : "message", role: error ? "alert" : "status" }, text);

  async function load() {
    const answer = await call<Overview>("menu/overview");
    if (!answer.ok) {
      body.replaceChildren(message(answer.message, true));
      return;
    }
    overview = answer.data;
    const roleLabel = overview.account.role === "owner" ? m.owner : m.editor;
    who.replaceChildren(
      h("strong", {}, "Stilus"),
      h("span", {}, `${overview.account.email} · ${roleLabel}`),
    );
    renderTabs();
    render();
  }

  function renderTabs() {
    const items: [typeof tab, string][] = [
      ["texts", m.texts],
      ["account", m.account],
    ];
    if (overview?.editors) items.push(["editors", m.editors], ["activity", m.activity]);
    tabs.replaceChildren(
      ...items.map(([id, label]) =>
        h(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-selected": String(tab === id),
            onclick: () => {
              tab = id;
              renderTabs();
              render();
            },
          },
          label,
        ),
      ),
    );
  }

  function render() {
    if (!overview) return;
    if (tab === "texts") renderTexts(overview);
    else if (tab === "account") renderAccount(overview.account);
    else if (tab === "editors") renderEditors(overview);
    else renderActivity(overview.activity ?? []);
  }

  // Texts ---------------------------------------------------------------------------------------

  function renderTexts(data: Overview) {
    const search = h("input", {
      type: "search",
      placeholder: m.search,
      "aria-label": m.search,
      value: query,
      oninput: (event) => {
        query = (event.target as HTMLInputElement).value;
        list.replaceChildren(...textGroups(data.texts));
      },
    });
    const list = h("div", { class: "list" }, ...textGroups(data.texts));
    body.replaceChildren(h("p", { class: "muted" }, m.textsHint), search, list);
  }

  function textGroups(texts: MenuText[]): Node[] {
    const groups = groupByPage(filterTexts(texts, query));
    if (groups.length === 0) return [h("p", { class: "muted" }, m.noTexts)];
    return groups.flatMap(({ page, texts: items }) => [
      h("h3", {}, page),
      ...items.map((text) => textItem(text)),
    ]);
  }

  function textItem(text: MenuText): HTMLElement {
    const item = h("div", { class: "item", "data-key": text.key });
    const row = h("button", {
      type: "button",
      class: "row",
      "aria-expanded": String(openKey === text.key),
      onclick: () => {
        openKey = openKey === text.key ? null : text.key;
        item.replaceWith(textItem(text));
      },
    });
    /** Title, badge and preview; refreshed after a save without closing the editor. */
    const fillRow = () =>
      row.replaceChildren(
        h(
          "span",
          { class: "title" },
          text.description ?? text.key,
          text.edited ? h("span", { class: "badge" }, m.edited) : null,
        ),
        h("span", { class: "preview" }, text.value || m.empty),
      );
    fillRow();
    item.append(row);
    if (openKey === text.key) item.append(textDetail(text, fillRow));
    return item;
  }

  function textDetail(text: MenuText, onChange: () => void): HTMLElement {
    const field = h("textarea", {
      "aria-label": text.description ?? text.key,
      rows: text.multiline ? "5" : "2",
    });
    field.value = text.value;
    const counter = h("span", { class: "counter", "aria-live": "polite" });
    const status = h("div");
    const updateCounter = () => {
      const { label, over } = lengthLabel(field.value, text.maxLength);
      counter.textContent = label;
      counter.className = over ? "counter over" : "counter";
    };
    field.addEventListener("input", updateCounter);
    updateCounter();

    const saveButton = h("button", { type: "button", class: "primary" }, m.save);
    saveButton.addEventListener("click", async () => {
      const value = text.multiline ? field.value : field.value.replace(/\s*\n\s*/g, " ");
      saveButton.disabled = true;
      const answer = await call<{ value: string; changed: boolean }>("save", {
        key: text.key,
        value,
      });
      saveButton.disabled = false;
      if (!answer.ok) {
        status.replaceChildren(message(answer.message, true));
        return;
      }
      if (answer.data.changed) {
        changed = true;
        Object.assign(text, { value: answer.data.value, edited: true });
        onChange();
      }
      status.replaceChildren(message(answer.data.changed ? m.saved : m.unchanged));
    });

    const history = h("div");
    const historyButton = h("button", { type: "button", class: "secondary" }, m.history);
    historyButton.addEventListener("click", () => void showHistory(text, history));

    return h(
      "div",
      { class: "detail" },
      h("code", {}, text.key),
      field,
      h("div", { class: "actions" }, saveButton, historyButton, counter),
      status,
      history,
    );
  }

  async function showHistory(text: MenuText, target: HTMLElement) {
    target.replaceChildren(h("p", { class: "muted" }, m.loading));
    const answer = await call<{ versions: Version[] }>("menu/history", { key: text.key });
    if (!answer.ok) {
      target.replaceChildren(message(answer.message, true));
      return;
    }
    const { versions } = answer.data;
    if (versions.length === 0) {
      target.replaceChildren(h("p", { class: "muted" }, m.noHistory));
      return;
    }
    target.replaceChildren(
      h(
        "ul",
        { class: "versions", "aria-label": m.history },
        ...versions.map((version, index) => {
          const restore =
            index === 0
              ? h("span", { class: "badge gray" }, m.current)
              : h("button", { type: "button", class: "secondary" }, m.restore);
          if (index > 0) {
            restore.addEventListener("click", async () => {
              (restore as HTMLButtonElement).disabled = true;
              const result = await call<{ value: string; changed: boolean }>("menu/restore", {
                key: text.key,
                versionId: version.id,
              });
              if (!result.ok) {
                target.prepend(message(result.message, true));
                return;
              }
              changed = changed || result.data.changed;
              Object.assign(text, { value: result.data.value, edited: !version.isDefault });
              const item = body.querySelector(`[data-key="${CSS.escape(text.key)}"]`);
              item?.replaceWith(textItem(text));
            });
          }
          const author = version.isDefault
            ? m.fromCode
            : version.imported
              ? m.fromPanel
              : (version.email ?? m.unknownAuthor);
          return h(
            "li",
            {},
            h("span", { class: "value" }, version.value || m.empty),
            h("span", { class: "muted" }, `${author} · ${formatDate(version.createdAt)}`),
            h("div", { class: "actions" }, restore),
          );
        }),
      ),
    );
  }

  // Account -------------------------------------------------------------------------------------

  function renderAccount(account: Account) {
    const previous = account.previousLogin
      ? `${formatDate(account.previousLogin.at)}${account.previousLogin.ip ? ` · IP ${account.previousLogin.ip}` : ""}`
      : m.firstLogin;
    const codes = h(
      "dd",
      account.recoveryCodesLeft <= 3 ? { class: "warn" } : {},
      m.codesLeft(account.recoveryCodesLeft),
    );
    body.replaceChildren(
      h(
        "section",
        { class: "card" },
        h("h4", {}, m.account),
        h(
          "dl",
          {},
          h("dt", {}, m.email),
          h("dd", {}, account.email),
          h("dt", {}, m.role),
          h("dd", {}, account.role === "owner" ? m.owner : m.editor),
          h("dt", {}, m.previousLogin),
          h("dd", {}, previous),
          h("dt", {}, m.recoveryCodes),
          codes,
        ),
        account.recoveryCodesLeft <= 3 ? h("p", { class: "warn" }, m.lowCodes) : null,
        h("p", { class: "muted" }, m.previousLoginHint),
      ),
      passwordForm(),
      recoveryForm(),
      authenticatorForm(),
    );
  }

  function passwordForm(): HTMLElement {
    const current = h("input", {
      type: "password",
      autocomplete: "current-password",
      required: true,
    });
    const next = h("input", {
      type: "password",
      autocomplete: "new-password",
      minlength: "12",
      required: true,
    });
    const repeat = h("input", {
      type: "password",
      autocomplete: "new-password",
      minlength: "12",
      required: true,
    });
    const status = h("div");
    const form = h(
      "form",
      { class: "card", "aria-label": m.changePassword },
      h("h4", {}, m.changePassword),
      h("label", {}, m.currentPassword, current),
      h("label", {}, m.newPassword, next),
      h("label", {}, m.repeatPassword, repeat),
      h("p", { class: "muted" }, m.changePasswordHint),
      status,
      h(
        "div",
        { class: "actions" },
        h("button", { type: "submit", class: "primary" }, m.changePassword),
      ),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (next.value !== repeat.value) {
        status.replaceChildren(message(m.passwordsDiffer, true));
        return;
      }
      const answer = await call<{ ok: true }>("menu/password", {
        currentPassword: current.value,
        newPassword: next.value,
      });
      status.replaceChildren(
        answer.ok ? message(m.passwordChanged) : message(answer.message, true),
      );
      if (answer.ok) form.reset();
    });
    return form;
  }

  function recoveryForm(): HTMLElement {
    const password = h("input", {
      type: "password",
      autocomplete: "current-password",
      required: true,
    });
    const status = h("div");
    const form = h(
      "form",
      { class: "card", "aria-label": m.newCodes },
      h("h4", {}, m.newCodes),
      h("p", { class: "muted" }, m.newCodesHint),
      h("label", {}, m.currentPassword, password),
      status,
      h(
        "div",
        { class: "actions" },
        h("button", { type: "submit", class: "secondary" }, m.newCodes),
      ),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const answer = await call<{ recoveryCodes: string[] }>("menu/recovery-codes", {
        password: password.value,
      });
      if (!answer.ok) {
        status.replaceChildren(message(answer.message, true));
        return;
      }
      form.reset();
      if (overview) overview.account.recoveryCodesLeft = answer.data.recoveryCodes.length;
      status.replaceChildren(codesBox(answer.data.recoveryCodes));
    });
    return form;
  }

  function qrImage(rows: string[]): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const { d, viewBox } = qrPath(rows);
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", m.qrLabel);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("class", "qr");
    const background = document.createElementNS(ns, "rect");
    background.setAttribute("width", "100%");
    background.setAttribute("height", "100%");
    background.setAttribute("fill", "#fff");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#000");
    svg.append(background, path);
    return svg;
  }

  /** Lost or new phone: password, then a code from the new app. The old app works until then. */
  function authenticatorForm(): HTMLElement {
    const password = h("input", {
      type: "password",
      autocomplete: "current-password",
      required: true,
    });
    const status = h("div");
    const step = h(
      "div",
      { class: "detail" },
      h("label", {}, m.currentPassword, password),
      status,
      h(
        "div",
        { class: "actions" },
        h("button", { type: "submit", class: "secondary" }, m.continue),
      ),
    );
    const form = h(
      "form",
      { class: "card", "aria-label": m.changeAuthenticator },
      h("h4", {}, m.changeAuthenticator),
      h("p", { class: "muted" }, m.changeAuthenticatorHint),
      step,
    );
    let started = false;
    const code = h("input", {
      type: "text",
      inputmode: "numeric",
      autocomplete: "one-time-code",
      pattern: "[0-9 ]{6,7}",
      maxlength: "7",
      required: true,
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!started) {
        const answer = await call<{ secret: string; qr: string[] }>("menu/two-factor/start", {
          password: password.value,
        });
        if (!answer.ok) {
          status.replaceChildren(message(answer.message, true));
          return;
        }
        started = true;
        status.replaceChildren();
        step.replaceChildren(
          h("p", {}, m.scanNew),
          h(
            "div",
            { class: "secret" },
            qrImage(answer.data.qr),
            h("p", { class: "muted" }, m.manualKey),
            h("code", { "data-authenticator-key": true }, groupKey(answer.data.secret)),
          ),
          h("label", {}, m.newAppCode, code),
          status,
          h(
            "div",
            { class: "actions" },
            h("button", { type: "submit", class: "primary" }, m.confirmApp),
          ),
        );
        code.focus();
        return;
      }
      const answer = await call<{ recoveryCodes: string[] }>("menu/two-factor/confirm", {
        code: code.value.replace(/\s/g, ""),
      });
      if (!answer.ok) {
        status.replaceChildren(message(answer.message, true));
        return;
      }
      if (overview) overview.account.recoveryCodesLeft = answer.data.recoveryCodes.length;
      step.replaceChildren(message(m.authenticatorChanged), codesBox(answer.data.recoveryCodes));
    });
    return form;
  }

  function codesBox(codes: string[]): HTMLElement {
    const copy = h("button", { type: "button", class: "secondary" }, m.copy);
    copy.addEventListener("click", () => {
      void navigator.clipboard
        ?.writeText(codes.join("\n"))
        .then(() => (copy.textContent = m.copied));
    });
    const download = h("button", { type: "button", class: "secondary" }, m.download);
    download.addEventListener("click", () => {
      const url = URL.createObjectURL(
        new Blob([recoveryFile(codes, window.location.host)], { type: "text/plain" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `stilus-recuperacao-${window.location.host}.txt`;
      link.click();
      URL.revokeObjectURL(url);
    });
    return h(
      "div",
      { class: "secret" },
      h("p", { class: "warn" }, m.codesOnce),
      h(
        "ol",
        { "aria-label": m.recoveryCodes },
        ...codes.map((code) => h("li", {}, h("code", {}, code))),
      ),
      h("div", { class: "actions" }, copy, download),
    );
  }

  // Editors (owner) -----------------------------------------------------------------------------

  function renderEditors(data: Overview) {
    body.replaceChildren(
      h("p", { class: "muted" }, m.editorsHint),
      h(
        "div",
        { class: "list" },
        ...(data.editors ?? []).map((editor) => editorItem(editor, data.selfId)),
      ),
      inviteForm(),
    );
  }

  function editorItem(editor: Editor, selfId: string | undefined): HTMLElement {
    const badges = [
      h(
        "span",
        { class: editor.role === "owner" ? "badge" : "badge gray" },
        editor.role === "owner" ? m.owner : m.editor,
      ),
      editor.disabledAt ? h("span", { class: "badge alert" }, m.disabled) : null,
      editor.locked ? h("span", { class: "badge alert" }, m.locked) : null,
      editor.twoFactor ? null : h("span", { class: "badge gray" }, m.twoFactorPending),
    ];
    const last = editor.lastLoginAt ? m.lastLogin(formatDate(editor.lastLoginAt)) : m.neverLoggedIn;
    const confirmArea = h("div");
    const item = h(
      "div",
      { class: "item" },
      h(
        "div",
        { class: "detail top" },
        h("span", { class: "editor-head" }, h("span", {}, editor.email), ...badges),
        h("span", { class: "muted" }, last),
      ),
    );
    if (editor.id === selfId) return item;

    const action = (
      label: string,
      path: string,
      payload: Record<string, unknown>,
      danger = false,
    ) => {
      const button = h(
        "button",
        { type: "button", class: danger ? "secondary danger" : "secondary" },
        label,
      );
      button.addEventListener("click", () =>
        confirmArea.replaceChildren(
          confirmForm(label, path, { editorId: editor.id, ...payload }, confirmArea),
        ),
      );
      return button;
    };
    const actions = h(
      "div",
      { class: "actions" },
      action(m.resetPassword, "menu/editors/reset", { twoFactor: false }),
      action(m.resetTwoFactor, "menu/editors/reset", { twoFactor: true }),
      editor.locked ? action(m.unlock, "menu/editors/unlock", {}) : null,
      editor.disabledAt
        ? action(m.enable, "menu/editors/disable", { disabled: false })
        : action(m.disable, "menu/editors/disable", { disabled: true }, true),
    );
    item.querySelector(".detail")?.append(actions, confirmArea);
    return item;
  }

  /** Asks for the owner's password, runs the action and shows a temporary password if any. */
  function confirmForm(
    label: string,
    path: string,
    payload: Record<string, unknown>,
    area: HTMLElement,
  ): HTMLElement {
    const password = h("input", {
      type: "password",
      autocomplete: "current-password",
      required: true,
    });
    const status = h("div");
    const form = h(
      "form",
      { class: "card", "aria-label": label },
      h("label", {}, m.confirmWithPassword, password),
      status,
      h(
        "div",
        { class: "actions" },
        h("button", { type: "submit", class: "primary" }, label),
        h(
          "button",
          { type: "button", class: "secondary", onclick: () => area.replaceChildren() },
          m.cancel,
        ),
      ),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const answer = await call<{ email?: string; temporaryPassword?: string }>(path, {
        ...payload,
        password: password.value,
      });
      if (!answer.ok) {
        status.replaceChildren(message(answer.message, true));
        return;
      }
      await refresh();
      if (answer.data.temporaryPassword) {
        body.prepend(temporaryBox(answer.data.email ?? "", answer.data.temporaryPassword));
      } else {
        body.prepend(message(m.done));
      }
    });
    setTimeout(() => password.focus(), 0);
    return form;
  }

  function temporaryBox(email: string, temporaryPassword: string): HTMLElement {
    const copy = h("button", { type: "button", class: "secondary" }, m.copy);
    copy.addEventListener("click", () => {
      void navigator.clipboard
        ?.writeText(temporaryPassword)
        .then(() => (copy.textContent = m.copied));
    });
    return h(
      "div",
      { class: "secret", role: "status" },
      h("h4", {}, m.temporaryFor(email)),
      h("code", { "data-temporary-password": "" }, temporaryPassword),
      h("p", { class: "muted" }, m.temporaryHint),
      h("div", { class: "actions" }, copy),
    );
  }

  function inviteForm(): HTMLElement {
    const email = h("input", { type: "email", autocomplete: "off", required: true });
    const role = h(
      "select",
      {},
      h("option", { value: "editor" }, m.editor),
      h("option", { value: "owner" }, m.owner),
    );
    const password = h("input", {
      type: "password",
      autocomplete: "current-password",
      required: true,
    });
    const status = h("div");
    const form = h(
      "form",
      { class: "card", "aria-label": m.invite },
      h("h4", {}, m.invite),
      h("label", {}, m.email, email),
      h("label", {}, m.role, role),
      h("p", { class: "muted" }, m.roleHint),
      h("label", {}, m.confirmWithPassword, password),
      status,
      h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, m.invite)),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const answer = await call<{ email: string; temporaryPassword: string }>(
        "menu/editors/invite",
        {
          email: email.value,
          role: role.value,
          password: password.value,
        },
      );
      if (!answer.ok) {
        status.replaceChildren(message(answer.message, true));
        return;
      }
      await refresh();
      body.prepend(temporaryBox(answer.data.email, answer.data.temporaryPassword));
    });
    return form;
  }

  async function refresh() {
    const answer = await call<Overview>("menu/overview");
    if (answer.ok) {
      overview = answer.data;
      render();
    }
  }

  // Activity (owner) ----------------------------------------------------------------------------

  function renderActivity(entries: MenuActivity[]) {
    body.replaceChildren(
      h("p", { class: "muted" }, m.activityHint),
      ...entries.map((entry) =>
        h(
          "div",
          { class: "activity" },
          h("span", {}, describeActivity(entry)),
          h(
            "span",
            { class: "muted" },
            [entry.email, formatDate(entry.createdAt), entry.ip ? `IP ${entry.ip}` : null]
              .filter(Boolean)
              .join(" · "),
          ),
        ),
      ),
    );
  }

  body.append(h("p", { class: "muted" }, m.loading));
  (panel.querySelector("button.icon") as HTMLButtonElement | null)?.focus();
  void load();
}
