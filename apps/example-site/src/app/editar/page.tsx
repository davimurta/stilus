import { LoginForm } from "@davimurta/stilus-next/client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Entrar para editar",
  robots: { index: false, follow: false },
};

// Two-factor login against the site's own database. "Esqueci minha senha" explains that the
// site's owner resets the access in the editor menu.
export default function EditLoginPage() {
  return <LoginForm />;
}
