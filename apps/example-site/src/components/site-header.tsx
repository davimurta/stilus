import { Text } from "@davimurta/stilus-next";
import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="container">
        <Text as={Link} href="/" className="brand" k="layout.header.brand" maxLength={160}>
          Oficina Exemplo
        </Text>
        <nav aria-label="Principal">
          <Text as={Link} href="/" k="layout.nav.home" maxLength={160}>
            Início
          </Text>
          <Text as={Link} href="/sobre" k="layout.nav.about" maxLength={160}>
            Sobre
          </Text>
          <Text as={Link} href="/contato" k="layout.nav.contact" maxLength={160}>
            Contato
          </Text>
        </nav>
      </div>
    </header>
  );
}
