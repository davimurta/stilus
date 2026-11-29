import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/reset-password-form";
import { messages } from "@/lib/messages";

export const metadata: Metadata = {
  title: messages.reset.title,
  // The token is in the URL: never send it to another site.
  referrer: "no-referrer",
};

export default async function ResetPasswordPage({ searchParams }: PageProps<"/redefinir-senha">) {
  const { token } = await searchParams;
  return (
    <main className="auth">
      <ResetPasswordForm token={typeof token === "string" && token !== "" ? token : null} />
    </main>
  );
}
