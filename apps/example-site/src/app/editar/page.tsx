import { LoginForm } from "@davimurta/stilus-next/client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Entrar para editar",
  robots: { index: false, follow: false },
};

// "Esqueci minha senha" opens the panel's recovery page (STILUS_API_URL, read on the server).
const panelUrl = process.env.STILUS_API_URL?.replace(/\/$/, "");

export default function EditLoginPage() {
  return <LoginForm forgotPasswordHref={panelUrl ? `${panelUrl}/recuperar-senha` : undefined} />;
}
