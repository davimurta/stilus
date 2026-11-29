import Link from "next/link";
import { messages } from "@/lib/messages";

export function AdminTabs({ current }: { current: "sites" | "users" }) {
  return (
    <nav aria-label={messages.nav.admin} className="tabs">
      <Link href="/admin/sites" aria-current={current === "sites" ? "page" : undefined}>
        {messages.admin.tabs.sites}
      </Link>
      <Link href="/admin/usuarios" aria-current={current === "users" ? "page" : undefined}>
        {messages.admin.tabs.users}
      </Link>
    </nav>
  );
}
