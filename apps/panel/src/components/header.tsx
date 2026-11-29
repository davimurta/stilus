import Link from "next/link";
import { logout } from "@/app/actions";
import type { PanelUser } from "@/lib/panel-access";
import { messages } from "@/lib/messages";

export function PanelHeader({ user }: { user: PanelUser }) {
  return (
    <header className="panel-header">
      <Link href="/sites" className="brand">
        {messages.appTitle}
      </Link>
      <nav aria-label="Painel" className="nav">
        <Link href="/sites">{messages.nav.sites}</Link>
        {user.isPlatformAdmin ? <Link href="/admin/sites">{messages.nav.admin}</Link> : null}
        <Link href="/conta">{messages.nav.account}</Link>
      </nav>
      <form action={logout} className="user">
        <span>{user.name}</span>
        <button type="submit" className="link">
          {messages.nav.logout}
        </button>
      </form>
    </header>
  );
}
