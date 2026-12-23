// Pure helpers of the editor menu (kept apart from the DOM code, so they are unit-tested).

export type MenuText = {
  key: string;
  page: string | null;
  description: string | null;
  defaultValue: string;
  value: string;
  edited: boolean;
  multiline: boolean;
  maxLength: number | null;
  updatedAt: string;
};

export type MenuActivity = {
  id: string;
  action: string;
  email: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
};

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Texts matching every word of the query (key, description or value; accents ignored). */
export function filterTexts(texts: MenuText[], query: string): MenuText[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return texts;
  return texts.filter((text) => {
    const haystack = fold(`${text.key} ${text.description ?? ""} ${text.value}`);
    return words.every((word) => haystack.includes(word));
  });
}

/** Texts grouped by page, in the order they came (already sorted by the server). */
export function groupByPage(texts: MenuText[]): { page: string; texts: MenuText[] }[] {
  const groups = new Map<string, MenuText[]>();
  for (const text of texts) {
    const page = text.page ?? text.key.split(".")[0] ?? "";
    groups.set(page, [...(groups.get(page) ?? []), text]);
  }
  return [...groups].map(([page, items]) => ({ page, texts: items }));
}

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

const detailText = (detail: Record<string, unknown>, name: string) => {
  const value = detail[name];
  return typeof value === "string" ? value : "";
};

/** One line, in Portuguese, for each audit entry. Unknown actions show their code. */
export function describeActivity(entry: MenuActivity): string {
  const key = detailText(entry.detail, "key");
  const email = detailText(entry.detail, "email");
  switch (entry.action) {
    case "login.succeeded":
      return detailText(entry.detail, "method") === "recovery"
        ? "Entrou com um código de recuperação"
        : "Entrou";
    case "login.password_ok":
      return "Senha correta, aguardando o código";
    case "login.failed":
      return detailText(entry.detail, "step") === "password"
        ? `Senha errada${email ? ` para ${email}` : ""}`
        : `Código errado${email ? ` para ${email}` : ""}`;
    case "login.blocked":
      return `Tentativa bloqueada${email ? ` para ${email}` : ""}`;
    case "logout":
      return "Saiu";
    case "text.updated":
      return `Editou ${key}`;
    case "text.undone":
      return `Desfez ${key}`;
    case "text.restored_default":
      return `Voltou ${key} ao texto do código`;
    case "texts.imported": {
      const count = Number(detail(entry, "count") ?? 0);
      return count === 1 ? "Importou 1 texto do painel" : `Importou ${count} textos do painel`;
    }
    case "texts.synced":
      return "Textos sincronizados com o código";
    case "password.changed":
      return "Trocou a senha";
    case "password.confirm_failed":
      return "Errou a senha ao confirmar uma ação";
    case "two_factor.changed":
      return "Trocou o app autenticador";
    case "two_factor.confirm_failed":
      return "Errou o código ao trocar o app autenticador";
    case "recovery_codes.regenerated":
      return "Gerou novos códigos de recuperação";
    case "editor.created":
      return "Conta de editor criada";
    case "editor.invited":
      return `Convidou ${email}`;
    case "editor.reset":
      return detail(entry, "twoFactor")
        ? `Redefiniu senha e 2FA de ${email}`
        : `Redefiniu a senha de ${email}`;
    case "editor.disabled":
      return `Desativou ${email}`;
    case "editor.enabled":
      return `Reativou ${email}`;
    case "editor.unlocked":
      return `Desbloqueou ${email}`;
    default:
      return entry.action;
  }
}

function detail(entry: MenuActivity, name: string): unknown {
  return entry.detail[name];
}

/** "12 / 160" style counter, or the plain length when there is no limit. */
export function lengthLabel(
  value: string,
  maxLength: number | null,
): { label: string; over: boolean } {
  const length = [...value].length;
  if (maxLength === null) return { label: `${length} caracteres`, over: false };
  return { label: `${length} / ${maxLength}`, over: length > maxLength };
}
